import type { Lit, Pile, Site } from './pile.ts'
import type { Head } from './table.ts'

/** 描く単位。描画の組・区画・細かさの段が同じ形で、GPU に置くときの形式（整数）に直してある。 */
export interface Patch {
  /** 描画の組|L か V|まとまりと段|区画の番号。 */
  name: string
  /** 頂点の数。 */
  count: number
  /** 位置。4 つずつ並び、はじめの 3 つを使う。scale / 32767 を掛けて at を足すと、メートルの座標（three.js の向き）になる。 */
  pos: Int16Array
  scale: number
  at: [number, number, number]
  /** 向き。4 つずつ並び、はじめの 3 つを使う。 */
  nor: Int8Array
  /** 色むら・陰・すり減り・色見本の番号。 */
  col: Uint8Array
  /** 模様の座標（m）。模様のない材質では null。 */
  uv: Float32Array | null
  /** 焼いた光の絵の座標。 */
  uv1: Uint16Array | null
  index: Uint16Array | Uint32Array
}

/** 描画の組とまとまりが同じ山を、1 つにつないだ物。 */
interface Group {
  name: string
  kind: Lit
  part: string
  list: { pile: Pile; id: number; skin: boolean; cell: Uint16Array }[]
}
/** 1 つの山の中の、いくつかの三角形。 */
interface Pick {
  from: Group['list'][number]
  faces: Uint32Array
}

/** 町の絵には描かない物。proxy は瓦の下の面、bike と none は動かせる自転車。 */
const UNSEEN = /^(proxy|bike|none)$/
/** 境目に乗った物を、計算の誤差によらず同じ側に入れるための幅。record.py と同じ値。 */
const EDGE = 1e-6

/** チャートを棚詰めして、左下の画素と 1 m あたりの画素数を決める。並べ方は kit.py の pack と同じ。 */
function shelve(charts: number[], [width, , pad]: Head['atlas'], resized: Head['resized']): Float64Array {
  const n = charts.length / 3,
    size = new Int32Array(n * 2),
    out = new Float64Array(n * 4)
  for (let i = 0; i < n; i++)
    for (const a of [0, 1]) size[i * 2 + a] = Math.max(Math.ceil(charts[i * 3 + a] * charts[i * 3 + 2] - EDGE), 2) + 2 * pad
  for (const [i, w, h] of resized) {
    size[i * 2] += w
    size[i * 2 + 1] += h
  }
  let x = 0,
    y = 0,
    row = 0
  for (const i of Uint32Array.from({ length: n }, (_, k) => k).sort(
    (a, b) => size[b * 2 + 1] - size[a * 2 + 1] || size[b * 2] - size[a * 2] || a - b,
  )) {
    const w = size[i * 2],
      h = size[i * 2 + 1]
    if (x + w > width) {
      x = 0
      y += row
      row = 0
    }
    out[i * 4] = x + pad
    out[i * 4 + 1] = y + pad
    out[i * 4 + 2] = (w - 2 * pad) / Math.max(charts[i * 3], 1e-6)
    out[i * 4 + 3] = (h - 2 * pad) / Math.max(charts[i * 3 + 1], 1e-6)
    x += w
    row = Math.max(row, h)
  }
  return out
}

/** 三角形ごとの、区画の番号。遊べる範囲は升目 × 上下 2 段、その外は大きな升目で 1 段。 */
function cellsOf(p: Pile, head: Head): Uint16Array {
  const { x0, y0, nx, ny, d, split } = head.cells,
    { pos, tri, corners } = p,
    out = new Uint16Array(corners / 3),
    near = p.part.startsWith('main'),
    wide = p.part === 'mid' ? 40 : 95,
    outer = near ? new Map() : new Map(head.outer.map(([part, at], i) => [part === p.part ? at : -1, nx * ny * 2 + i])),
    along = (v: number, n: number) => Math.min(Math.max(Math.floor(v / d), 0), n - 1)
  for (let i = 0; i < corners; i += 3) {
    const a = tri[i] * 3,
      b = tri[i + 1] * 3,
      c = tri[i + 2] * 3,
      x = (pos[a] + pos[b] + pos[c]) / 3 + EDGE,
      y = (pos[a + 1] + pos[b + 1] + pos[c + 1]) / 3 + EDGE,
      z = (pos[a + 2] + pos[b + 2] + pos[c + 2]) / 3 + EDGE
    out[i / 3] = near
      ? (along(x - x0, nx) + nx * along(y - y0, ny)) * 2 + (p.kind === 'V' && z >= split ? 1 : 0)
      : outer.get(Math.floor((x + 1000) / wide) * 1000 + Math.floor((y + 1000) / wide))
  }
  return out
}

/** 描く単位 1 つ分の、名前と、使う三角形。 */
interface Plan {
  name: string
  kind: Lit
  picks: Pick[]
}
const size = (picks: Pick[]) => picks.reduce((n, p) => n + p.faces.length, 0)

/** 組み立てた山を、描く単位に分ける。分け方は pipeline/export.py の world と同じ。 */
function divide(site: Site, head: Head): Plan[] {
  const groups = new Map<string, Group>(),
    { moved } = head
  let first = 0,
    next = 0
  for (const pile of site.piles) {
    if (UNSEEN.test(pile.part)) continue
    const [name, id, skin] = head.mats[pile.mat],
      key = `${name}|${pile.kind}|${pile.part}`,
      cell = cellsOf(pile, head)
    // 境目のすぐ近くで、丸めたために隣の区画へ移った三角形を戻す
    for (; next < moved.length && moved[next][0] < first + cell.length; next++) cell[moved[next][0] - first] = moved[next][1]
    first += cell.length
    let g = groups.get(key)
    if (!g) groups.set(key, (g = { name, kind: pile.kind, part: pile.part, list: [] }))
    g.list.push({ pile, id, skin: skin > 0, cell })
  }

  // 区画ごとに、段（なし・+1・+2）に分けて集める
  const cells = new Map<string, { name: string; part: string; kind: Lit; cell: number; steps: Map<string, Pick[]> }>()
  for (const g of groups.values()) {
    const part = g.part.split('+')[0],
      found = new Map<number, Pick[]>()
    for (const from of g.list) for (const [cell, faces] of split(from.cell)) found.set(cell, [...(found.get(cell) ?? []), { from, faces }])
    for (const [cell, picks] of [...found].sort(([a], [b]) => a - b)) {
      const key = `${g.name}|${g.kind}|${part}|${cell}`
      let c = cells.get(key)
      if (!c) cells.set(key, (c = { name: g.name, part, kind: g.kind, cell, steps: new Map() }))
      c.steps.set(g.part, picks)
    }
  }
  const plans: Plan[] = []
  for (const { name, part, kind, cell, steps } of cells.values()) {
    // 細かい部品が少しだけなら、上の段にまとめて描画の回数を減らす
    for (const [fine, rough] of [
      [`${part}+2`, `${part}+1`],
      [`${part}+1`, part],
    ]) {
      const a = steps.get(fine),
        b = steps.get(rough)
      if (!a || !(size(a) < 160 || (b && size(b) < 60))) continue
      steps.set(rough, b ? [...b, ...a] : a)
      steps.delete(fine)
    }
    for (const [step, picks] of steps) plans.push({ name: `${name}|${kind}|${step}|${cell}`, kind, picks })
  }
  return plans
}

/** 描く単位ごとに、使う頂点だけを集めて、初めて出てくる順に番号を付け直す。used は、山ごとの、使う頂点の番号。 */
function renumber(plans: Plan[], piles: Pile[]) {
  const maps = new Map<Pile, Int32Array>(),
    corners = plans.reduce((n, p) => n + size(p.picks) * 3, 0),
    shorts = new Uint16Array(corners + plans.length),
    scratch = new Uint32Array(piles.reduce((n, p) => Math.max(n, p.points), 0))
  let at = 0
  return plans.map((plan) => {
    const n = size(plan.picks) * 3,
      list = new Uint32Array(n),
      used: Uint32Array[] = []
    let k = 0,
      count = 0
    for (const { from, faces } of plan.picks) {
      const { tri, points } = from.pile
      let map = maps.get(from.pile),
        m = 0
      if (!map) maps.set(from.pile, (map = new Int32Array(points).fill(-1)))
      for (let f = 0; f < faces.length; f++)
        for (let i = faces[f] * 3, end = i + 3; i < end; i++) {
          const v = tri[i]
          let to = map[v]
          if (to < 0) {
            scratch[m++] = v
            map[v] = to = count++
          }
          list[k++] = to
        }
      for (let i = 0; i < m; i++) map[scratch[i]] = -1
      used.push(scratch.slice(0, m))
    }
    let index: Uint16Array | Uint32Array = list
    if (count <= 65536) {
      index = shorts.subarray(at, at + n)
      index.set(list)
      at += n + (n & 1) // GPU に渡すときの区切りにそろえる
    }
    return { ...plan, used, count, index }
  })
}

/** 組み立てた町を、描く単位に分けて、GPU に置く形式に直す。 */
export function sort(site: Site, head: Head): Patch[] {
  const ready = renumber(divide(site, head), site.piles),
    shelf = shelve(site.charts, head.atlas, head.resized),
    [width, height] = head.atlas,
    total = ready.reduce((n, p) => n + p.count, 0),
    pos = new Int16Array(total * 4),
    nor = new Int8Array(total * 4),
    col = new Uint8Array(total * 4),
    uv = new Float32Array(ready.reduce((n, p) => n + (p.picks[0].from.skin ? p.count * 2 : 0), 0)),
    uv1 = new Uint16Array(ready.reduce((n, p) => n + (p.kind === 'L' ? p.count * 2 : 0), 0)),
    unit = (v: number) => Math.round(Math.min(Math.max(v, 0), 1) * 65535)
  let v0 = 0,
    u0 = 0,
    l0 = 0
  return ready.map(({ name, kind, picks, used, count, index }) => {
    const skin = picks[0].from.skin
    let [x0, y0, z0, x1, y1, z1] = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]
    picks.forEach(({ from }, n) => {
      const { pos: p } = from.pile,
        list = used[n]
      for (let i = 0; i < list.length; i++) {
        const s = list[i] * 3,
          x = p[s],
          y = p[s + 1],
          z = p[s + 2]
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
        if (z < z0) z0 = z
        if (z > z1) z1 = z
      }
    })
    const x = (x0 + x1) / 2,
      y = (y0 + y1) / 2,
      z = (z0 + z1) / 2,
      scale = Math.max(x1 - x, y1 - y, z1 - z) || 1,
      k = 32767 / scale,
      out: Patch = {
        name,
        count,
        pos: pos.subarray(v0 * 4, (v0 + count) * 4),
        scale,
        at: [x, z, -y],
        nor: nor.subarray(v0 * 4, (v0 + count) * 4),
        col: col.subarray(v0 * 4, (v0 + count) * 4),
        uv: skin ? uv.subarray(u0, u0 + count * 2) : null,
        uv1: kind === 'L' ? uv1.subarray(l0, l0 + count * 2) : null,
        index,
      }
    picks.forEach(({ from: { pile: p, id } }, n) => {
      const list = used[n]
      for (let i = 0; i < list.length; i++) {
        const v = list[i],
          s = v * 3,
          q = v0++ * 4
        pos[q] = Math.round((p.pos[s] - x) * k)
        pos[q + 1] = Math.round((p.pos[s + 2] - z) * k)
        pos[q + 2] = Math.round((y - p.pos[s + 1]) * k)
        nor[q] = Math.round(p.nor[s] * 127)
        nor[q + 1] = Math.round(p.nor[s + 2] * 127)
        nor[q + 2] = Math.round(-p.nor[s + 1] * 127)
        col[q] = p.col[s]
        col[q + 1] = p.col[s + 1]
        col[q + 2] = p.col[s + 2]
        col[q + 3] = id
        if (skin) {
          uv[u0++] = p.uv[v * 2]
          uv[u0++] = -p.uv[v * 2 + 1]
        }
        if (kind === 'L') {
          const c = p.lit[s] * 4
          uv1[l0++] = unit((shelf[c] + p.lit[s + 1] * shelf[c + 2]) / width)
          uv1[l0++] = unit(1 - (shelf[c + 1] + p.lit[s + 2] * shelf[c + 3]) / height)
        }
      }
    })
    return out
  })
}

/** 三角形の番号を、区画ごとに分ける。 */
function split(cell: Uint16Array): Map<number, Uint32Array> {
  let last = 0
  for (let i = 0; i < cell.length; i++) if (cell[i] > last) last = cell[i]
  const many = new Uint32Array(last + 1),
    at = new Uint32Array(last + 1),
    out = new Map<number, Uint32Array>()
  for (let i = 0; i < cell.length; i++) many[cell[i]]++
  const lists = Array.from(many, (n) => new Uint32Array(n))
  for (let i = 0; i < cell.length; i++) lists[cell[i]][at[cell[i]]++] = i
  lists.forEach((l, c) => l.length && out.set(c, l))
  return out
}
