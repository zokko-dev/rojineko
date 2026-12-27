/**
 * 葉の型（数十枚の三角形）を、数枚の三角形に減らす。
 * 葉は絵の座標の上で平らに開いているので、開いた図の上で三角形を張り直し、曲がり具合は、元の面にいちばん近くなるように解く。
 * こうすると「同じ絵の点が、同じ場所に見えるか」を、そのままずれとして測れる。
 */

/** 開いた図の上の三角形の組。uv は点の座標、tris は点の番号。 */
interface Sheet {
  uv: Float64Array
  tris: Int32Array
}
/** 減らした葉。cost は、見える面積で平均したずれ（元の長さの単位）。 */
export interface Cut extends Sheet {
  pos: Float64Array
  nor: Float64Array
  cost: number
}
export interface Leaf {
  pos: number[]
  nor: number[]
  uv: number[]
  index: number[]
}
/** 絵の透け具合。1 辺 n の、見える所が 1 の表。 */
export interface Mask {
  n: number
  seen: Uint8Array
}

/** 調べる点の数。 */
const DOTS = 420
const random = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647
const cross = (ax: number, ay: number, bx: number, by: number) => ax * by - ay * bx

const pick = (leaf: Leaf, index: number[]): Leaf => {
  const used = [...new Set(index)],
    take = (a: number[], w: number) => used.flatMap((i) => a.slice(i * w, i * w + w))
  return { pos: take(leaf.pos, 3), nor: take(leaf.nor, 3), uv: take(leaf.uv, 2), index: index.map((i) => used.indexOf(i)) }
}
const areaOf = (pos: ArrayLike<number>, [a, b, c]: ArrayLike<number>): number => {
  const e = [0, 1, 2].map((z) => pos[b * 3 + z] - pos[a * 3 + z]),
    f = [0, 1, 2].map((z) => pos[c * 3 + z] - pos[a * 3 + z])
  return Math.hypot(e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]) / 2
}

/** 小葉と軸に分ける。片側だけで面積の 4% 以上あり、細い 1 本の辺だけでつながっている所を、細い順に切る。 */
export function split(leaf: Leaf): Leaf[] {
  const F = leaf.index.length / 3,
    faces = Array.from({ length: F }, (_, t) => leaf.index.slice(t * 3, t * 3 + 3)),
    area = faces.map((f) => areaOf(leaf.pos, f)),
    total = area.reduce((a, b) => a + b, 0),
    sides = new Map<string, number[]>()
  faces.forEach((f, t) => {
    for (let k = 0; k < 3; k++) {
      const key = [f[k], f[(k + 1) % 3]].sort((a, b) => a - b).join()
      sides.set(key, [...(sides.get(key) ?? []), t])
    }
  })
  const links = [...sides].filter(([, t]) => t.length === 2),
    next: [number, string][][] = faces.map(() => [])
  for (const [key, [a, b]] of links) {
    next[a].push([b, key])
    next[b].push([a, key])
  }
  const cut = new Set<string>(),
    /** 三角形 t から、切った辺と key を渡らずに行ける所。 */
    reach = (t: number, key = ''): number[] => {
      const got = new Set([t])
      for (const x of got) for (const [y, e] of next[x]) if (e !== key && !cut.has(e)) got.add(y)
      return [...got]
    },
    long = (key: string) => {
      const [a, b] = key.split(',').map(Number)
      return Math.hypot(...[0, 1, 2].map((z) => leaf.pos[a * 3 + z] - leaf.pos[b * 3 + z]))
    }
  for (;;) {
    let best = 0.3,
      at = ''
    for (const [key, [a, b]] of links) {
      if (cut.has(key)) continue
      const one = reach(a, key)
      if (one.includes(b)) continue
      const [p, q] = [one, reach(b, key)].map((l) => l.reduce((s, t) => s + area[t], 0)),
        thin = long(key) / Math.sqrt(Math.min(p, q))
      if (Math.min(p, q) > 0.04 * total && thin < best) [best, at] = [thin, key]
    }
    if (!at) break
    cut.add(at)
  }
  const left = new Set(faces.keys()),
    parts: Leaf[] = []
  while (left.size) {
    const own = reach([...left][0])
    own.forEach((t) => left.delete(t))
    parts.push(
      pick(
        leaf,
        own.sort((a, b) => a - b).flatMap((t) => faces[t]),
      ),
    )
  }
  return parts
}

/** 1 枚の葉を減らす道具。 */
export class Cutter {
  /** 調べる点。絵の座標・位置・向き・重さ。 */
  private readonly u = new Float64Array(DOTS * 2)
  private readonly x = new Float64Array(DOTS * 3)
  private readonly n = new Float64Array(DOTS * 3)
  private readonly w = new Float64Array(DOTS)
  /** 葉の外の、ほかの絵が見えてしまう点。 */
  private readonly alien: Float64Array
  /** 欠けた所・はみ出した所の、1 点あたりのずれ。 */
  private readonly hole: number
  private readonly start: Sheet
  private readonly first: Float64Array
  /** 絵の座標の広がり。 */
  private readonly span: number
  /** 見える所の面積。 */
  readonly area: number
  /** 細い管（葉の柄や軸）か。葉と違って、面がぐるりと一周し、向きを足すと打ち消し合う。 */
  readonly stalk: boolean
  /** 元の三角形の数。 */
  readonly faces: number
  private readonly slot = new Int32Array(DOTS)
  private readonly bary = new Float64Array(DOTS * 3)

  constructor(leaf: Leaf, mask: Mask | null) {
    const g = random(7),
      { pos, nor, uv, index } = leaf,
      F = index.length / 3,
      area = Array.from({ length: F }, (_, t) => areaOf(pos, index.slice(t * 3, t * 3 + 3))),
      whole = area.reduce((a, b) => a + b, 0),
      seen = (a: number, b: number) =>
        mask
          ? mask.seen[
              Math.min(mask.n - 1, Math.max(0, Math.floor(b * mask.n))) * mask.n + Math.min(mask.n - 1, Math.max(0, Math.floor(a * mask.n)))
            ]
          : 1
    let t = 0,
      sum = area[0],
      visible = 0
    for (let i = 0; i < DOTS; i++) {
      while (t < F - 1 && sum < ((i + 0.5) / DOTS) * whole) sum += area[++t]
      let p = g(),
        q = g()
      if (p + q > 1) [p, q] = [1 - p, 1 - q]
      const b = [1 - p - q, p, q],
        at = (a: number[], w: number, z: number) => b.reduce((s, v, k) => s + v * a[index[t * 3 + k] * w + z], 0)
      this.u.set([at(uv, 2, 0), at(uv, 2, 1)], i * 2)
      this.x.set([at(pos, 3, 0), at(pos, 3, 1), at(pos, 3, 2)], i * 3)
      this.n.set([at(nor, 3, 0), at(nor, 3, 1), at(nor, 3, 2)], i * 3)
      const s = seen(this.u[i * 2], this.u[i * 2 + 1])
      this.w[i] = s ? 1 : 0.02
      visible += s
    }
    this.area = (whole * visible) / DOTS
    this.faces = F
    this.stalk = Math.hypot(...[0, 1, 2].map((z) => this.n.reduce((s, v, i) => (i % 3 === z ? s + v : s), 0))) / DOTS < 0.5
    const mid = [0, 1, 2].map((z) => this.x.reduce((s, v, i) => (i % 3 === z ? s + v : s), 0) / DOTS)
    this.hole = 0.7 * Math.sqrt(this.x.reduce((s, v, i) => s + (v - mid[i % 3]) ** 2, 0) / DOTS)
    const lo = [0, 1].map((k) => Math.min(...uv.filter((_, i) => i % 2 === k))),
      hi = [0, 1].map((k) => Math.max(...uv.filter((_, i) => i % 2 === k)))
    this.span = Math.hypot(hi[0] - lo[0], hi[1] - lo[1])
    this.start = { uv: Float64Array.from(uv), tris: Int32Array.from(index) }
    this.first = Float64Array.from(pos)
    // 葉のまわりの、ほかの絵が見える所。調べる点と同じ混み具合で打つ
    const flat = area.map((_, k) => {
        const [a, b, c] = [0, 1, 2].map((z) => index[k * 3 + z])
        return (
          Math.abs(cross(uv[b * 2] - uv[a * 2], uv[b * 2 + 1] - uv[a * 2 + 1], uv[c * 2] - uv[a * 2], uv[c * 2 + 1] - uv[a * 2 + 1])) / 2
        )
      }),
      gap = Math.sqrt(flat.reduce((a, b) => a + b, 0) / DOTS),
      room = this.span * 0.35,
      alien: number[] = []
    if (mask)
      for (let v = lo[1] - room; v < hi[1] + room; v += gap)
        for (let h = lo[0] - room; h < hi[0] + room; h += gap) {
          if (h < 0 || h >= 1 || v < 0 || v >= 1 || !seen(h, v)) continue
          let mine = false
          for (let k = 0; k < F && !mine; k++) mine = inside(this.start, k, h, v, 0.02)
          if (!mine) alien.push(h, v)
        }
    this.alien = Float64Array.from(alien)
  }

  /** ずれ。locate で、どの三角形に載るかも調べ直す。pos は点の位置。 */
  private cost(s: Sheet, pos: Float64Array): number {
    let sum = 0,
      all = 0
    const { x, w, slot, bary } = this
    for (let i = 0; i < DOTS; i++) {
      all += w[i]
      const t = slot[i]
      if (t < 0) {
        sum += w[i] * this.hole
        continue
      }
      let d = 0
      for (let z = 0; z < 3; z++) {
        let v = -x[i * 3 + z]
        for (let k = 0; k < 3; k++) v += bary[i * 3 + k] * pos[s.tris[t * 3 + k] * 3 + z]
        d += v * v
      }
      sum += w[i] * Math.min(Math.sqrt(d), this.hole)
    }
    const F = s.tris.length / 3
    for (let i = 0; i < this.alien.length; i += 2)
      for (let t = 0; t < F; t++)
        if (inside(s, t, this.alien[i], this.alien[i + 1], 0)) {
          sum += this.hole
          break
        }
    return sum / all
  }
  /** 調べる点が、どの三角形のどこに載るか。 */
  private locate({ uv, tris }: Sheet): void {
    const F = tris.length / 3
    for (let i = 0; i < DOTS; i++) {
      const u = this.u[i * 2],
        v = this.u[i * 2 + 1]
      this.slot[i] = -1
      for (let t = 0; t < F; t++) {
        const a = tris[t * 3] * 2,
          b = tris[t * 3 + 1] * 2,
          c = tris[t * 3 + 2] * 2,
          full = cross(uv[b] - uv[a], uv[b + 1] - uv[a + 1], uv[c] - uv[a], uv[c + 1] - uv[a + 1])
        if (Math.abs(full) < 1e-12) continue
        const q = cross(u - uv[a], v - uv[a + 1], uv[c] - uv[a], uv[c + 1] - uv[a + 1]) / full,
          r = cross(uv[b] - uv[a], uv[b + 1] - uv[a + 1], u - uv[a], v - uv[a + 1]) / full
        if (q < -1e-9 || r < -1e-9 || q + r > 1 + 1e-9) continue
        this.slot[i] = t
        this.bary[i * 3] = 1 - q - r
        this.bary[i * 3 + 1] = q
        this.bary[i * 3 + 2] = r
        break
      }
    }
  }
  /** 値（位置か向き）を、点ごとに最小二乗で決める。 */
  private solve({ uv, tris }: Sheet, value: Float64Array): Float64Array {
    const V = uv.length / 2,
      A = new Float64Array(V * V),
      B = new Float64Array(V * 3),
      { w, slot, bary } = this
    for (let i = 0; i < DOTS; i++) {
      const t = slot[i]
      if (t < 0) continue
      for (let k = 0; k < 3; k++) {
        const p = tris[t * 3 + k],
          a = bary[i * 3 + k] * w[i]
        for (let q = 0; q < 3; q++) A[p * V + tris[t * 3 + q]] += a * bary[i * 3 + q]
        for (let z = 0; z < 3; z++) B[p * 3 + z] += a * value[i * 3 + z]
      }
    }
    // となりの点が少ない所で暴れないように、いちばん近い調べた点の値へ軽く引く
    for (let p = 0; p < V; p++) {
      let near = 0,
        best = Infinity
      for (let i = 0; i < DOTS; i++) {
        const d = (this.u[i * 2] - uv[p * 2]) ** 2 + (this.u[i * 2 + 1] - uv[p * 2 + 1]) ** 2
        if (d < best) [best, near] = [d, i]
      }
      A[p * V + p] += 0.15
      for (let z = 0; z < 3; z++) B[p * 3 + z] += 0.15 * value[near * 3 + z]
    }
    for (let i = 0; i < V; i++) {
      const d = A[i * V + i]
      for (let r = i + 1; r < V; r++) {
        const f = A[r * V + i] / d
        if (!f) continue
        for (let c = i; c < V; c++) A[r * V + c] -= f * A[i * V + c]
        for (let z = 0; z < 3; z++) B[r * 3 + z] -= f * B[i * 3 + z]
      }
    }
    for (let i = V - 1; i >= 0; i--)
      for (let z = 0; z < 3; z++) {
        let v = B[i * 3 + z]
        for (let c = i + 1; c < V; c++) v -= A[i * V + c] * B[c * 3 + z]
        B[i * 3 + z] = v / A[i * V + i]
      }
    return B
  }
  private judge(s: Sheet): [number, Float64Array] {
    this.locate(s)
    const pos = this.solve(s, this.x)
    return [this.cost(s, pos), pos]
  }

  /** 点を 1 つずつ隣の点へまとめて、三角形を減らしていき、途中の形を順に返す。いちばんずれの増えないまとめ方を選ぶが、noise で少し迷わせる。 */
  private *shrink(g: () => number, noise: number): Generator<Sheet> {
    let sheet = this.start,
      at = this.first
    for (;;) {
      this.locate(sheet)
      const { tris } = sheet,
        F = tris.length / 3,
        miss = Array.from({ length: DOTS }, (_, i) => this.off(sheet, at, i, this.slot[i])),
        load: number[][] = Array.from({ length: F }, () => [])
      this.slot.forEach((t, i) => t >= 0 && load[t].push(i))
      const near = new Map<number, Set<number>>()
      for (let i = 0; i < tris.length; i++) {
        const t = i - (i % 3),
          l = near.get(tris[i]) ?? new Set()
        near.set(tris[i], l.add(tris[t + ((i + 1) % 3)]).add(tris[t + ((i + 2) % 3)]))
      }
      let best = Infinity,
        found: Int32Array | null = null
      for (const [a, list] of near) {
        // 点 a のまわりの三角形に載る点だけ、測り直せばよい
        const dots = Array.from({ length: F }, (_, t) => t).flatMap((t) => (tris.subarray(t * 3, t * 3 + 3).includes(a) ? load[t] : []))
        for (const b of list) {
          const next = collapse(sheet, a, b)
          if (!next) continue
          let lost = 1e-9
          for (const i of dots) {
            let d = this.hole
            for (let t = 0; t < next.fresh.length / 3; t++) d = Math.min(d, this.off({ uv: sheet.uv, tris: next.fresh }, at, i, t))
            lost += this.w[i] * (d - miss[i])
          }
          lost *= 1 + noise * g()
          if (lost < best) [best, found] = [lost, next.tris]
        }
      }
      if (!found?.length) return
      // 使わなくなった点を詰める
      const used = [...new Set(found)].sort((p, q) => p - q),
        to = new Map(used.map((p, i) => [p, i]))
      at = Float64Array.from(used.flatMap((p) => [...at.subarray(p * 3, p * 3 + 3)]))
      sheet = { uv: Float64Array.from(used.flatMap((p) => [...sheet.uv.subarray(p * 2, p * 2 + 2)])), tris: found.map((p) => to.get(p)!) }
      yield sheet
    }
  }
  /** 調べる点 i が三角形 t に載るときの、位置のずれ。載らなければ hole。 */
  private off({ uv, tris }: Sheet, at: Float64Array, i: number, t: number): number {
    if (t < 0) return this.hole
    const p = [tris[t * 3], tris[t * 3 + 1], tris[t * 3 + 2]],
      [a, b, c] = p.map((v) => v * 2),
      full = cross(uv[b] - uv[a], uv[b + 1] - uv[a + 1], uv[c] - uv[a], uv[c + 1] - uv[a + 1]),
      x = this.u[i * 2] - uv[a],
      y = this.u[i * 2 + 1] - uv[a + 1],
      q = cross(x, y, uv[c] - uv[a], uv[c + 1] - uv[a + 1]) / full,
      r = cross(uv[b] - uv[a], uv[b + 1] - uv[a + 1], x, y) / full
    if (!(q >= -1e-9 && r >= -1e-9 && q + r <= 1 + 1e-9)) return this.hole
    const d = [0, 1, 2].map((z) => (1 - q - r) * at[p[0] * 3 + z] + q * at[p[1] * 3 + z] + r * at[p[2] * 3 + z] - this.x[i * 3 + z])
    return Math.min(this.hole, Math.hypot(...d))
  }

  /** 三角形 k 枚以下の、いちばん良い形。k ごとに 1 つ（limit 枚まで）。 */
  cuts(limit: number, tries: number, steps: number): Map<number, Cut> {
    const best = new Map<number, Cut>()
    for (let n = 0; n < tries; n++) {
      const g = random(11 + n * 97)
      for (const s of this.shrink(g, n ? 0.6 : 0)) {
        const k = s.tris.length / 3
        if (k > limit) continue
        const [cost, sheet, pos] = this.settle(s, g, steps)
        if (cost < (best.get(k)?.cost ?? Infinity)) {
          this.locate(sheet)
          best.set(k, { ...sheet, pos, nor: this.solve(sheet, this.n), cost })
        }
      }
    }
    return best
  }
  /** 点を少しずつ動かして、ずれが減れば残す。 */
  private settle(s: Sheet, g: () => number, steps: number): [number, Sheet, Float64Array] {
    let uv = Float64Array.from(s.uv),
      tris = s.tris,
      [cost, pos] = this.judge({ uv, tris }),
      size = this.span * 0.08
    const V = uv.length / 2
    for (let i = 0; i < steps; i++) {
      const next = Float64Array.from(uv),
        p = Math.floor(g() * V) * 2
      let faces = tris
      if (i % 8 === 7) faces = flip({ uv, tris }, Math.floor(g() * tris.length)) ?? tris
      else for (let z = 0; z < 2; z++) next[p + z] += (g() + g() + g() - 1.5) * size
      if (!upright({ uv: next, tris: faces }, this.start) || next.some((v) => v < 0 || v > 1)) continue
      const [c, q] = this.judge({ uv: next, tris: faces })
      if (c < cost) {
        ;[cost, pos, uv, tris] = [c, q, next, faces]
        size = Math.min(size * 1.25, this.span * 0.15)
      } else size = Math.max(size * 0.985, this.span * 0.004)
    }
    return [cost, { uv, tris }, pos]
  }
}

/** 点 (u, v) が三角形 t の中にあるか。slack は、外へのゆとり。 */
function inside({ uv, tris }: Sheet, t: number, u: number, v: number, slack: number): boolean {
  const [a, b, c] = [tris[t * 3] * 2, tris[t * 3 + 1] * 2, tris[t * 3 + 2] * 2],
    full = cross(uv[b] - uv[a], uv[b + 1] - uv[a + 1], uv[c] - uv[a], uv[c + 1] - uv[a + 1])
  if (Math.abs(full) < 1e-12) return false
  const q = cross(u - uv[a], v - uv[a + 1], uv[c] - uv[a], uv[c + 1] - uv[a + 1]) / full,
    r = cross(uv[b] - uv[a], uv[b + 1] - uv[a + 1], u - uv[a], v - uv[a + 1]) / full
  return q >= -slack && r >= -slack && q + r <= 1 + slack
}
const facing = ({ uv, tris }: Sheet, t: number) => {
  const [a, b, c] = [tris[t * 3] * 2, tris[t * 3 + 1] * 2, tris[t * 3 + 2] * 2]
  return cross(uv[b] - uv[a], uv[b + 1] - uv[a + 1], uv[c] - uv[a], uv[c + 1] - uv[a + 1])
}
/** どの三角形も、元と同じ側を向いているか。 */
function upright(s: Sheet, start: Sheet): boolean {
  let side = 0
  for (let t = 0; t < start.tris.length / 3; t++) side += facing(start, t)
  for (let t = 0; t < s.tris.length / 3; t++) if (facing(s, t) * side <= 0) return false
  return true
}
/** 点 a を点 b にまとめる。fresh は、形の変わった三角形。裏返る三角形ができるなら null。 */
function collapse({ uv, tris }: Sheet, a: number, b: number): { tris: Int32Array; fresh: Int32Array } | null {
  const kept: number[] = [],
    fresh: number[] = []
  for (let t = 0; t < tris.length; t += 3) {
    const f = [tris[t], tris[t + 1], tris[t + 2]]
    if (!f.includes(a)) kept.push(...f)
    else if (!f.includes(b)) {
      const g = f.map((p) => (p === a ? b : p))
      if (facing({ uv, tris: Int32Array.from(g) }, 0) * facing({ uv, tris }, t / 3) <= 0) return null
      fresh.push(...g)
    }
  }
  return { tris: Int32Array.from([...kept, ...fresh]), fresh: Int32Array.from(fresh) }
}
/** i 番めの角から出る辺を、向かいの三角形との四角の、もう 1 本の対角線に替える。 */
function flip({ tris }: Sheet, i: number): Int32Array | null {
  const t = i - (i % 3),
    a = tris[i],
    b = tris[t + ((i + 1) % 3)],
    c = tris[t + ((i + 2) % 3)]
  for (let j = 0; j < tris.length; j++) {
    const s = j - (j % 3)
    if (s === t || tris[j] !== b || tris[s + ((j + 1) % 3)] !== a) continue
    const d = tris[s + ((j + 2) % 3)],
      out = Int32Array.from(tris)
    out.set([a, d, c], t)
    out.set([d, b, c], s)
    return out
  }
  return null
}
