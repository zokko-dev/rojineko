/**
 * 町の猫の形・骨・動きの、書き方と読み方。書く側は pipeline/cats/build.mjs。中身は parcel.ts で荷造りし、gzip で圧縮して配る。
 *
 * 三角形は、張り終えた三角形の辺に、隣の 1 枚を継ぎ足す順に並べる。隣の頂点は、たいてい新しい点か、すぐ横の辺の先にあるので、
 * どちらかの印（1 バイト）だけで済む。新しい点は、向かいの三角形を折り返した所からのずれだけを書く。絵の中の座標（u・v）も、位置と同じに扱う。
 * 遠く用の形は、近く用の点の一部をそのまま使い、張り方だけを変える。
 *
 * 長さは m、+Y が上、+Z が鼻先、+X が猫の左。立ち姿では、どの骨も回っていない。
 */
import { Order, type Section } from '../core/parcel.ts'

export interface Bone {
  name: string
  /** 親の番号。いちばん上は -1。親は必ず子より前にある。 */
  parent: number
  /** 立ち姿での位置。 */
  at: number[]
}
/** 眼球。axes は、外・上・前の向き（左目）。右目は x を反転する。limbus は、黒目がちの所（角膜）の半径を、眼球の半径で割った値。 */
export interface Eye {
  at: number[]
  radius: number
  limbus: number
  axes: number[][]
}
export interface Clip {
  name: string
  /** 1 周の長さ（秒）。 */
  seconds: number
  frames: number
  /** 回る骨と、親から見た位置が動く骨の番号。 */
  turns: number[]
  shifts: number[]
  /** 体の進む道。フレームごとの、高さと前後（m）。町の側が道を決める動きには付かない。 */
  path?: number[][]
}
interface Facts {
  /** 位置の始まりと刻み（m）。 */
  origin: number[]
  step: number
  bones: Bone[]
  eye: Eye
  /** ひげ 1 本ごとの、根もとから先への点（0.1 mm 単位の x, y, z の並び）。 */
  whiskers: number[][]
  clips: Clip[]
}
/** 書く前の形。 */
export interface Shape extends Facts {
  /** 点ごとの x・y・z（origin からの刻みの数）と、絵の中の u・v（UV_STEPS 分の 1）。 */
  points: Uint16Array
  /** 三角形。点の番号 3 つずつ。 */
  near: ArrayLike<number>
  far: ArrayLike<number>
  /** 点ごとの、骨の番号 4 つと、その割合（合計 255）。 */
  joints: Uint8Array
  shares: Uint8Array
  /** 動きごとに、turns の骨の四元数の x・y・z、shifts の骨の位置を、フレームの順に並べた物。w は正。 */
  poses: { turns: Float32Array; shifts: Float32Array }[]
}

/** 絵の中の座標の刻みの数。 */
export const UV_STEPS = 4096
/** 回転と、骨の位置（m）の刻み。 */
const TURN = 1 / 2500,
  SHIFT = 1e-4

/** 継ぎ足す三角形の、残りの 1 点。 */
const New = 0,
  Right = 1,
  Left = 2,
  Known = 3,
  None = 4
/** 点の番号の上限。 */
const BASE = 65536
/** 点 1 つの値の数。 */
const WIDE = 5

/**
 * 三角形を継ぎ足していく順番。書くときと読むときで同じ物を使うので、必ず同じ順になる。
 * begin は、つながりのない所の始めの 1 枚。next は、辺 a→b に継ぎ足す 1 枚の残りの点（なければ -1）で、over は辺の向こうの点、right と left は横の辺の先の点。
 */
function weave(
  begin: () => number[] | undefined,
  next: (a: number, b: number, over: number, right: number, left: number) => number,
  add: (tri: number[]) => void,
): void {
  // 相手を待っている辺 a→b の表。同じ点から始まる辺と、同じ点で終わる辺を、新しい順にたどれるようにしてある
  const heads: number[] = [],
    tails: number[] = [],
    overs: number[] = [],
    waiting: boolean[] = [],
    olderFrom: number[] = [],
    olderTo: number[] = [],
    latestFrom = new Int32Array(BASE).fill(-1),
    latestTo = new Int32Array(BASE).fill(-1)
  const put = (tri: number[]) => {
    add(tri)
    for (let k = 0; k < 3; k++) {
      const a = tri[k],
        b = tri[(k + 1) % 3]
      let e = latestFrom[a]
      while (e >= 0 && !(waiting[e] && tails[e] === b)) e = olderFrom[e]
      if (e >= 0) {
        waiting[e] = false
        continue
      }
      e = heads.push(b) - 1
      tails.push(a)
      overs.push(tri[(k + 2) % 3])
      waiting.push(true)
      olderFrom.push(latestFrom[b])
      olderTo.push(latestTo[a])
      latestFrom[b] = latestTo[a] = e
    }
  }
  let at = 0
  for (let tri = begin(); tri; tri = begin()) {
    put(tri)
    for (; at < heads.length; at++) {
      if (!waiting[at]) continue
      waiting[at] = false
      const a = heads[at],
        b = tails[at]
      let right = latestFrom[b],
        left = latestTo[a]
      while (right >= 0 && !waiting[right]) right = olderFrom[right]
      while (left >= 0 && !waiting[left]) left = olderTo[left]
      const c = next(a, b, overs[at], right < 0 ? -1 : tails[right], left < 0 ? -1 : heads[left])
      if (c < 0) continue
      waiting[at] = true // put が閉じる
      put([a, b, c])
    }
  }
}

const zigzag = (d: number) => (d << 1) ^ (d >> 31),
  unzigzag = (z: number) => (z >>> 1) ^ -(z & 1)

/** 形と動きを、荷造りの区切りにする。 */
export function write(shape: Shape): Section[] {
  const { points: P, joints, shares, poses, near: nearFaces, far: farFaces, ...facts } = shape,
    order = new Map<number, number>(),
    shifts: number[] = []
  const sheet = (faces: ArrayLike<number>, known: boolean) => {
    const marks: number[] = [],
      refs: number[] = [],
      sides = new Map<number, number[]>(),
      used = new Set<number>()
    for (let i = 0; i < faces.length; i++) {
      const k = faces[i] * BASE + faces[i % 3 === 2 ? i - 2 : i + 1]
      sides.set(k, [...(sides.get(k) ?? []), i])
    }
    let from = 0,
      face = 0,
      last = -1
    /** 点を書く。初めての点なら、見込みからのずれも書く。 */
    const point = (v: number, guess: (k: number) => number) => {
      if (order.has(v)) return false
      order.set(v, order.size)
      for (let k = 0; k < WIDE; k++) shifts.push(zigzag(P[v * WIDE + k] - guess(k)))
      last = v
      return true
    }
    weave(
      () => {
        while (used.has(from)) from++
        if (from * 3 >= faces.length) return
        face = from
        const tri = [0, 1, 2].map((k) => faces[from * 3 + k])
        for (const v of tri) {
          const back = last,
            fresh = !known && point(v, (k) => (back < 0 ? 0 : P[back * WIDE + k]))
          marks.push(fresh ? New : Known)
          if (!fresh) refs.push(order.get(v)!)
        }
        return tri
      },
      (a, b, over, right, left) => {
        const i = sides.get(a * BASE + b)?.find((i) => !used.has(Math.floor(i / 3)))
        if (i === undefined) {
          marks.push(None)
          return -1
        }
        face = Math.floor(i / 3)
        const c = faces[face * 3 + ((i + 2) % 3)]
        if (c === right || c === left) marks.push(c === right ? Right : Left)
        else if (!known && point(c, (k) => P[a * WIDE + k] + P[b * WIDE + k] - P[over * WIDE + k])) marks.push(New)
        else {
          marks.push(Known)
          refs.push(order.get(c)!)
        }
        return c
      },
      () => used.add(face),
    )
    return { marks, refs }
  }
  const near = sheet(nearFaces, false),
    far = sheet(farFaces, true),
    sorted = (a: Uint8Array, wide: number): Section => ({
      bytes: Uint8Array.from([...order.keys()].flatMap((v) => [...a.subarray(v * wide, v * wide + wide)])),
      order: Order.ByteSteps,
      width: wide,
    })
  // 動きは、骨の値ごとに時間の順に並べ、前の 2 コマから見込んだ値とのずれを書く
  const moves: number[] = []
  poses.forEach((pose, i) => {
    const { frames, turns, shifts } = facts.clips[i]
    for (const [data, unit, wide] of [
      [pose.turns, TURN, turns.length * 3],
      [pose.shifts, SHIFT, shifts.length * 3],
    ] as const)
      for (let c = 0; c < wide; c++) {
        let a = 0,
          b = 0
        for (let f = 0; f < frames; f++) {
          const v = Math.round(data[f * wide + c] / unit)
          moves.push(zigzag(v - (f < 2 ? b : 2 * b - a)))
          a = b
          b = v
        }
      }
  })
  let text = JSON.stringify({ ...facts, counts: [order.size, near.marks.length, near.refs.length, far.marks.length, far.refs.length] })
  text = text.padEnd(Math.ceil(text.length / 4) * 4)
  const bytes = (a: Uint16Array | Uint32Array) => new Uint8Array(a.buffer),
    plain = (b: Uint8Array): Section => ({ bytes: b, order: Order.AsIs, width: 1 }),
    wide = (a: number[], width: number): Section => ({ bytes: bytes(new Uint16Array(a)), order: Order.Planes, width })
  return [
    plain(bytes(new Uint32Array([text.length]))),
    plain(new TextEncoder().encode(text)),
    wide(shifts, WIDE * 2),
    wide(near.refs, 2),
    wide(far.refs, 2),
    wide(moves, 2),
    plain(new Uint8Array(near.marks)),
    plain(new Uint8Array(far.marks)),
    sorted(joints, 4),
    sorted(shares, 4),
  ]
}

/** 描くための形。 */
export interface Model extends Facts {
  count: number
  position: Float32Array<ArrayBuffer>
  uv: Float32Array<ArrayBuffer>
  joints: Uint8Array<ArrayBuffer>
  shares: Uint8Array<ArrayBuffer>
  /** 三角形。近く用、遠く用の順。near は近く用の数。 */
  index: Uint32Array<ArrayBuffer>
  near: number
  /** 動きごとの、骨の回転（四元数 x, y, z, w）と位置。骨ごとに、フレームの順に並ぶ。 */
  poses: { turns: Float32Array[]; shifts: Float32Array[] }[]
}

/** ほどいたデータを、描くための形にする。 */
export function read(data: ArrayBuffer): Model {
  const length = new Uint32Array(data, 0, 1)[0],
    { counts, ...facts } = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, length))) as Facts & { counts: number[] },
    [count, nearMarks, nearRefs, farMarks, farRefs] = counts,
    { origin, step, clips } = facts
  let at = 4 + length
  const wide = (n: number) => new Uint16Array(data, (at += n * 2) - n * 2, n),
    plain = (n: number) => new Uint8Array(data, (at += n) - n, n)
  const shifts = wide(count * WIDE),
    refs = [wide(nearRefs), wide(farRefs)],
    moves = wide(clips.reduce((n, c) => n + c.frames * 3 * (c.turns.length + c.shifts.length), 0)),
    marks = [plain(nearMarks), plain(farMarks)],
    joints = plain(count * 4).slice(),
    shares = plain(count * 4).slice(),
    P = new Int32Array(count * WIDE),
    index: number[] = []
  let known = 0,
    near = 0
  for (const [i, mark] of marks.entries()) {
    let m = 0,
      r = 0
    const fresh = (guess: (k: number) => number) => {
        for (let k = 0; k < WIDE; k++) P[known * WIDE + k] = guess(k) + unzigzag(shifts[known * WIDE + k])
        return known++
      },
      ref = () => refs[i][r++]
    weave(
      () =>
        m < mark.length
          ? [0, 1, 2].map(() => (mark[m++] === New ? fresh((k) => (known ? P[(known - 1) * WIDE + k] : 0)) : ref()))
          : undefined,
      (a, b, over, right, left) => {
        const x = mark[m++]
        if (x === New) return fresh((k) => P[a * WIDE + k] + P[b * WIDE + k] - P[over * WIDE + k])
        return x === Right ? right : x === Left ? left : x === Known ? ref() : -1
      },
      (tri) => index.push(...tri),
    )
    if (i === 0) near = index.length
  }
  const position = new Float32Array(count * 3),
    uv = new Float32Array(count * 2)
  for (let i = 0; i < count; i++) {
    for (let k = 0; k < 3; k++) position[i * 3 + k] = origin[k] + step * P[i * WIDE + k]
    for (let k = 0; k < 2; k++) uv[i * 2 + k] = P[i * WIDE + 3 + k] / UV_STEPS
  }
  let next = 0
  const poses = clips.map(({ frames, turns, shifts }) => {
    /** 骨 1 本の x・y・z を、フレームごとに wide 個おきに並べる。 */
    const track = (unit: number, wide: number) => {
      const out = new Float32Array(frames * wide)
      for (let c = 0; c < 3; c++) {
        let a = 0,
          b = 0
        for (let f = 0; f < frames; f++) {
          const v = unzigzag(moves[next++]) + (f < 2 ? b : 2 * b - a)
          a = b
          b = v
          out[f * wide + c] = v * unit
        }
      }
      return out
    }
    return {
      turns: turns.map(() => {
        const q = track(TURN, 4)
        for (let i = 0; i < q.length; i += 4) q[i + 3] = Math.sqrt(Math.max(0, 1 - q[i] ** 2 - q[i + 1] ** 2 - q[i + 2] ** 2))
        return q
      }),
      shifts: shifts.map(() => track(SHIFT, 3)),
    }
  })
  return { ...facts, count, position, uv, joints, shares, index: Uint32Array.from(index), near, poses }
}
