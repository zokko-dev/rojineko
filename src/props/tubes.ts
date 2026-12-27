/** 枝の管。輪の中心と太さの列だけを送り、まわりの面は手元で張る。 */
import { blend, digits, type Coder } from './coder.ts'
import type { Shape } from './shape.ts'

/** 管 1 本。rings は、輪ごとの x・y・z・半径・使う段の数（1 は近くだけ、2・3 は遠くでも使う）。 */
export interface Tube {
  /** 段（近く・遠く・もっと遠く）ごとの角の数。0 ならその段では使わない。 */
  sides: number[]
  rings: number[][]
}
/** 絵の貼り方。a は、まわりを回る座標（0〜1）、s は、管に沿う長さを太さで割って足した物、f は、管の長さの中の割合。 */
export type Paint = (a: number, s: number, f: number) => [number, number]

/** 位置と半径の刻み（m）。 */
const STEP = 5e-4,
  WIDTH = 1e-4

/** 管の一覧を読む。T を渡すと書く。 */
export function readTubes(c: Coder, T?: Tube[]): Tube[] {
  const num = (kind: number, mix: number, want: number | undefined, a = 0, b = 0, d = 0): number => {
      c.seen(kind, a, b, d)
      return c.value(want ?? 0, mix)
    },
    count = num(80, 300, T?.length),
    out: Tube[] = [],
    start = [0, 0, 0]
  let last = 0
  for (let i = 0; i < count; i++) {
    const t = T?.[i],
      sides = [0, 1, 2].map((k) => num(81, 313, t?.sides[k], k, blend(k, last))),
      n = num(82, 326, t?.rings.length, sides[0], blend(sides[0], sides[1])),
      rings: number[][] = [],
      way = [0, 0, 0]
    last = sides[0]
    let width = 0,
      drop = 0
    for (let j = 0; j < n; j++) {
      const q = t?.rings[j],
        ring: number[] = [],
        off = [0, 0, 0]
      for (let z = 0; z < 3; z++) {
        const from = j ? Math.round(rings[j - 1][z] / STEP) + (j > 1 ? way[z] : 0) : start[z],
          size = j > 1 ? digits(Math.abs(way[0]) + Math.abs(way[1]) + Math.abs(way[2])) : j,
          d = num(
            83 + Math.min(j, 2),
            339 + Math.min(j, 2) * 13,
            q && Math.round(q[z] / STEP) - from,
            size,
            blend(size, digits(off[0]) * 32 + digits(off[1])),
          )
        off[z] = d
        ring[z] = (from + d) * STEP
      }
      for (let z = 0; z < 3; z++) {
        way[z] = j ? Math.round((ring[z] - rings[j - 1][z]) / STEP) : 0
        if (!j) start[z] = Math.round(ring[z] / STEP)
      }
      const r =
        width + num(j ? 87 : 86, j ? 391 : 378, q && Math.round(q[3] / WIDTH) - width, digits(width), blend(digits(width), digits(drop)))
      drop = r - width
      width = r
      ring[3] = r * WIDTH
      ring[4] = sides[1] ? num(88, 404, q?.[4], sides[2] ? 1 : 0, j ? (j === n - 1 ? 1 : 2) : 0, blend(rings[j - 1]?.[4] ?? 0, j)) : 1
      rings.push(ring)
    }
    out.push({ sides, rings })
  }
  return out
}

/** 管に面を張る。段 k の輪と角の数で作る。 */
export function weave(tubes: Tube[], k: number, paint: Paint): Shape {
  const list = tubes.filter((t) => t.sides[k]).map((t) => ({ n: t.sides[k], rings: t.rings.filter((q) => q[4] > k) })),
    points = list.reduce((s, { n, rings }) => s + (n + 1) * rings.length, 0),
    pos = new Float32Array(points * 3),
    nor = new Float32Array(points * 3),
    uv = new Float32Array(points * 2),
    index: number[] = []
  let p = 0
  for (const { n, rings } of list) {
    const m = rings.length,
      /** 輪 i から j へ向かう線。 */
      to = (i: number, j: number) => [0, 1, 2].map((z) => rings[j][z] - rings[i][z]),
      gaps = rings.map((_, j) => (j ? Math.hypot(...to(j - 1, j)) : 0)),
      whole = gaps.reduce((a, b) => a + b, 0) || 1,
      reach = Math.PI / n / Math.sin(Math.PI / n) // どこから見ても、見える幅の平均が、丸い枝と同じになる
    let side = [0, 0, 0],
      far = 0,
      wound = 0
    for (let j = 0; j < m; j++) {
      const [x, y, z, r] = rings[j],
        i0 = Math.max(0, j - 1),
        i1 = Math.min(m - 1, j + 1),
        t = to(i0, i1),
        l = Math.hypot(...t) || 1,
        slope = (rings[i1][3] - rings[i0][3]) / l
      for (let q = 0; q < 3; q++) t[q] /= l
      if (!j) {
        // 向きの決まりがないので、管といちばん直角に近い軸から始める
        const least = t.map(Math.abs).reduce((a, v, q, all) => (v < all[a] ? q : a), 0)
        side = [0, 0, 0]
        side[least] = 1
      }
      // 前の輪の向きを、ねじらずに引き継ぐ
      const along = side[0] * t[0] + side[1] * t[1] + side[2] * t[2]
      side = side.map((v, q) => v - t[q] * along)
      const s = Math.hypot(...side) || 1
      side = side.map((v) => v / s)
      const cross = [t[1] * side[2] - t[2] * side[1], t[2] * side[0] - t[0] * side[2], t[0] * side[1] - t[1] * side[0]]
      far += gaps[j]
      if (j) wound += gaps[j] / (Math.PI * Math.max(r + rings[j - 1][3], 2e-4))
      for (let a = 0; a <= n; a++, p++) {
        const turn = (a / n) * 2 * Math.PI,
          u = Math.cos(turn),
          v = Math.sin(turn)
        for (let q = 0; q < 3; q++) {
          const d = side[q] * u + cross[q] * v
          pos[p * 3 + q] = [x, y, z][q] + d * r * reach
          nor[p * 3 + q] = d - t[q] * slope
        }
        ;[uv[p * 2], uv[p * 2 + 1]] = paint(a / n, wound, far / whole)
        if (j && a < n) {
          const b = p - n - 1
          index.push(b, b + 1, p, b + 1, p + 1, p)
        }
      }
    }
  }
  return { pos, nor, uv, index: Uint32Array.from(index) }
}
