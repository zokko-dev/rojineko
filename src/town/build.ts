/** 町を、組み立ての手順（town.bin）から作る。描画にもブラウザーにも依存しないので、Worker でも試験でも、そのまま使える。 */
import { makers, solids } from './parts.ts'
import { Site } from './pile.ts'
import { sort, type Patch } from './sort.ts'
import { Table, type Head } from './table.ts'

export interface Built {
  patches: Patch[]
  spare: Spare
  /** 瓦 1 枚につき 3 つ: 屋根の面の上の位置 u・s と、その面の番号。 */
  tiles: Float32Array
  /** 当たり判定の三角形。positions は 1 枚につき 9 つ（3 点の x・y・z）、tags は素材の種類の番号。 */
  collider: { positions: Float32Array; tags: Uint8Array }
}
/** 動かせる自転車の形。置いた所と向きを引いた座標で、頂点の色は、色の平方根 3 つと粗さ。uv は、金属かどうかと、塗り替える所か。 */
export interface Spare {
  pos: Float32Array
  nor: Float32Array
  col: Uint8Array
  uv: Float32Array
  index: Uint32Array
}

export function build(buf: ArrayBuffer): Built {
  const t = new Table(buf),
    { head } = t,
    site = new Site(head, head.drawn),
    make = makers(t, site),
    kinds = head.kinds.map((k) => ({ make: make[k], skip: t.int(`${k}.skip`), part: t.name(`${k}.part`), lift: t.number(`${k}.dz`) }))
  for (const k of t.all('order')) {
    const c = kinds[k]
    site.turn += c.skip()
    site.part = c.part()!
    site.lift = c.lift()
    c.make()
  }
  site.lift = 0
  placeProps(t, site)
  const { count, positions, tags } = site.solids
  return {
    patches: sort(site, head),
    spare: bicycle(site, head),
    tiles: tiles(t),
    collider: { positions: positions.slice(0, count * 9), tags: tags.slice(0, count) },
  }
}

/** 小物の当たり判定。形を 1 つずつ持ち、置いた数だけ写す。町の三角形の後ろに、置いた順に並ぶ。 */
function placeProps(t: Table, site: Site): void {
  const next = solids(t, 'shape.tri', t.head.solid),
    shapes = Array.from(t.all('shape.tag'), (tag) => ({ tag: t.head.names[tag]!, tri: next() })),
    at = t.place('prop.p'),
    turn = t.metres('prop.r', t.head.fine),
    scale = t.metres('prop.s', t.head.fine)
  for (const k of t.all('prop.shape')) {
    const { tag, tri } = shapes[k],
      [x, y, z] = at(),
      r = turn(),
      s = scale(),
      [c, d] = [Math.cos(r) * s, Math.sin(r) * s],
      out = new Float64Array(tri.length)
    for (let i = 0; i < tri.length; i += 3) {
      out[i] = tri[i] * c - tri[i + 1] * d + x
      out[i + 1] = tri[i] * d + tri[i + 1] * c + y
      out[i + 2] = tri[i + 2] * s + z
    }
    site.collide(out, tag)
  }
}

/** 瓦の並び。面ごとに、横の列ごとの、はじめの段と枚数で書いてある。 */
function tiles(t: Table): Float32Array {
  const { du, dv } = t.head.tiles,
    from = t.all('tile.from'),
    count = t.all('tile.count'),
    out: number[] = []
  let k = 0
  t.all('tile.columns').forEach((n, slope) => {
    for (let i = 0; i < n; i++, k++) for (let j = from[k]; j < from[k] + count[k]; j++) out.push(i * du[slope], j * dv, slope)
  })
  return new Float32Array(out)
}

/** 触ると動く自転車の形を 1 台分、町とは別に書き出す。最初に置いた 1 台を、置いた所と向きが 0 になるように戻す。 */
function bicycle(site: Site, { spare: { p, d, mats } }: Head): Spare {
  const piles = site.piles.filter((q) => q.part === 'bike'),
    sum = (f: (q: (typeof piles)[number]) => number) => piles.reduce((n, q) => n + f(q), 0),
    n = sum((q) => q.points),
    out: Spare = {
      pos: new Float32Array(n * 3),
      nor: new Float32Array(n * 3),
      col: new Uint8Array(n * 4),
      uv: new Float32Array(n * 2),
      index: new Uint32Array(sum((q) => q.corners)),
    },
    turned = (a: Float32Array, i: number, x: number, y: number, z: number) => a.set([x * d[0] + y * d[1], z, x * d[1] - y * d[0]], i * 3)
  let i = 0,
    k = 0
  for (const q of piles) {
    const [r, g, b, rough, metal, paint] = mats[q.mat]
    for (let c = 0; c < q.corners; c++) out.index[k++] = q.tri[c] + i
    for (let v = 0; v < q.points; v++, i++) {
      turned(out.pos, i, q.pos[v * 3] - p[0], q.pos[v * 3 + 1] - p[1], q.pos[v * 3 + 2] - p[2])
      turned(out.nor, i, q.nor[v * 3], q.nor[v * 3 + 1], q.nor[v * 3 + 2])
      out.col.set(
        [r, g, b, rough].map((c) => Math.min(Math.max(c, 0), 1) * 255 + 0.5),
        i * 4,
      )
      out.uv.set([metal, paint], i * 2)
    }
  }
  return out
}
