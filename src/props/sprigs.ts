/**
 * 木の葉と小枝。元の素材は、数十種類の小さな形を、向きと大きさを変えて何万回も置いて作ってある。
 * 形の型と、小枝ごとの置き方だけを送り、手元で並べ直す。
 */
import { blend, digits, type Coder } from './coder.ts'
import { readNet, type Net, type Teller } from './mesh.ts'
import { solid, type Shape } from './shape.ts'

/** 置き方。位置・四元数 (w, x, y, z)・大きさ。 */
export interface Place {
  at: number[]
  turn: number[]
  size: number
}
/** 小枝の種類。型を、小枝のはじめの型から見た置き方で並べた物。 */
export interface Kind {
  types: number[]
  places: Place[]
}
export interface Twig extends Place {
  kind: number
  /** 中のかけらごとの、使う段の数（0 は使わない、1 は近くだけ、2・3 は遠くでも）。 */
  levels: number[]
}
export interface Sprigs<Piece> {
  /** 位置の刻み（m）と、向きの細かさ。 */
  step: number
  fine: number
  /** 段ごとの、かけらの形。 */
  pieces: Piece[][]
  /** 型ごとの、かけらの番号。 */
  types: number[][]
  kinds: Kind[]
  twigs: Twig[]
}
/** 大きさの刻み（比）。 */
const RATIO = 0.004

/** 置き方を 1 つ読む。last は 1 つ前の置き方で、そこからの差を書く。 */
function readPlace(c: Coder, kind: number, step: number, fine: number, last: Place, hint: number, T?: Place): Place {
  const at: number[] = []
  let size = 0
  for (let z = 0; z < 3; z++) {
    const from = Math.round(last.at[z] / step)
    c.seen(kind, z, blend(z, hint), blend(z, size))
    const d = c.value(T ? Math.round(T.at[z] / step) - from : 0, 420 + z * 13)
    size = Math.max(size, digits(d))
    at.push((from + d) * step)
  }
  // 四元数は、いちばん大きい成分を省き、残りの 3 つを書く
  const big = T ? T.turn.reduce((a, v, i, q) => (Math.abs(v) > Math.abs(q[a]) ? i : a), 0) : 0,
    flip = T && T.turn[big] < 0 ? -1 : 1
  c.seen(kind + 1, hint)
  const skip = c.value(big, 460),
    turn = [0, 0, 0, 0]
  let rest = 1
  for (let k = 0; k < 4; k++) {
    if (k === skip) continue
    c.seen(kind + 2, k, blend(k * 4 + skip, hint))
    turn[k] = c.value(T ? Math.round(T.turn[k] * flip * Math.SQRT2 * fine) : 0, 475 + k * 13) / Math.SQRT2 / fine
    rest -= turn[k] ** 2
  }
  turn[skip] = Math.sqrt(Math.max(0, rest))
  const from = Math.round(Math.log(last.size) / RATIO)
  c.seen(kind + 3, hint)
  const s = from + c.value(T ? Math.round(Math.log(T.size) / RATIO) - from : 0, 530)
  return { at, turn, size: Math.exp(s * RATIO) }
}

/** 葉と小枝の一式を読む。T を渡すと書く。 */
export function readSprigs(c: Coder, T?: Sprigs<Teller>): Sprigs<Net> {
  const num = (kind: number, want = 0, a = 0) => (c.seen(kind, a), c.value(want, 550 + (kind - 100) * 13)),
    step = num(100, T && Math.round(T.step * 1e5)) / 1e5,
    fine = num(100, T?.fine, 1),
    list = <R, W>(kind: number, want: W[] | undefined, one: (w: W | undefined, i: number) => R): R[] =>
      Array.from({ length: num(kind, want?.length) }, (_, i) => one(want?.[i], i)),
    pieces = list(101, T?.pieces, (level) => list(101, level, (p) => readNet(c, p))),
    types = list(102, T?.types, (type) => list(102, type, (p) => num(103, p))),
    zero: Place = { at: [0, 0, 0], turn: [1, 0, 0, 0], size: 1 },
    kinds = list(104, T?.kinds, (kind) => {
      const kindTypes = list(104, kind?.types, (t) => num(105, t))
      let last = zero
      return { types: kindTypes, places: kindTypes.map((t, i) => (last = readPlace(c, 110, 1e-4, 8191, last, t, kind?.places[i]))) }
    })
  let last = zero,
    before = 0
  const twigs = list(106, T?.twigs, (twig) => {
    c.seen(107, before)
    const kind = (before = c.value(twig?.kind ?? 0, 520 + 135))
    const place = (last = readPlace(c, 114, step, fine, last, kind, twig))
    let level = 0,
      nth = 0
    const levels = kinds[kind].types.flatMap((t) =>
      types[t].map((p) => {
        c.seen(108, p, level, blend(p, level))
        return (level = c.value(twig?.levels[nth++] ?? 0, 520 + 148))
      }),
    )
    return { ...place, kind, levels }
  })
  return { step, fine, pieces, types, kinds, twigs }
}

/** 四元数を、大きさを掛けた 3×3 の行列（行が、置いた後の x・y・z）にする。 */
function matrix({ turn: [w, x, y, z], size: s }: Place): number[] {
  return [
    s * (1 - 2 * (y * y + z * z)),
    s * 2 * (x * y - w * z),
    s * 2 * (x * z + w * y),
    s * 2 * (x * y + w * z),
    s * (1 - 2 * (x * x + z * z)),
    s * 2 * (y * z - w * x),
    s * 2 * (x * z - w * y),
    s * 2 * (y * z + w * x),
    s * (1 - 2 * (x * x + y * y)),
  ]
}

/** 段 k の葉を並べる。 */
export function spread({ pieces, types, kinds, twigs }: Sprigs<Net>, k: number): Shape {
  const shapes = pieces[k].map(solid),
    plan: { shape: Shape; m: number[]; t: number[]; size: number }[] = []
  for (const twig of twigs) {
    const A = matrix(twig),
      { types: list, places } = kinds[twig.kind]
    let nth = 0
    list.forEach((type, i) => {
      const some = types[type].filter(() => twig.levels[nth++] > k)
      if (!some.length) return
      const { at: b } = places[i],
        B = matrix(places[i]),
        m = [0, 1, 2].flatMap((r) => [0, 1, 2].map((q) => A[r * 3] * B[q] + A[r * 3 + 1] * B[q + 3] + A[r * 3 + 2] * B[q + 6])),
        t = [0, 1, 2].map((r) => A[r * 3] * b[0] + A[r * 3 + 1] * b[1] + A[r * 3 + 2] * b[2] + twig.at[r])
      for (const p of some) plan.push({ shape: shapes[p], m, t, size: twig.size * places[i].size })
    })
  }
  const points = plan.reduce((n, q) => n + q.shape.pos.length / 3, 0),
    out: Shape = {
      pos: new Float32Array(points * 3),
      nor: new Float32Array(points * 3),
      uv: new Uint16Array(points * 2),
      index: new Uint32Array(plan.reduce((n, q) => n + q.shape.index.length, 0)),
    }
  let p = 0,
    f = 0
  for (const { shape, m, t, size } of plan) {
    const { pos, nor, uv, index } = shape
    for (let i = 0; i < pos.length; i += 3)
      for (let r = 0; r < 3; r++) {
        out.pos[p * 3 + i + r] = m[r * 3] * pos[i] + m[r * 3 + 1] * pos[i + 1] + m[r * 3 + 2] * pos[i + 2] + t[r]
        out.nor[p * 3 + i + r] = (m[r * 3] * nor[i] + m[r * 3 + 1] * nor[i + 1] + m[r * 3 + 2] * nor[i + 2]) / size
      }
    out.uv.set(uv, p * 2)
    for (let i = 0; i < index.length; i++) out.index[f + i] = index[i] + p
    p += pos.length / 3
    f += index.length
  }
  return out
}
