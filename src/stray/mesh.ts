/**
 * 町の猫の形の、書き方と読み方。書く側は pipeline/cats/build.mjs。中身は parcel.ts で荷造りし、gzip で圧縮して配る。
 *
 * 三角形は、張り終えた三角形の辺に、隣の 1 枚を継ぎ足す順に並べる。隣の頂点は、たいてい新しい点か、すぐ横の辺の先にあるので、
 * どちらかの印（1 バイト）だけで済む。新しい点の位置は、向かいの三角形を折り返した所からのずれだけを書く。
 *
 * 絵（public/tex/cat-*_c.avif）は、猫をいくつかの向き（View）から写した物を 1 枚に並べてある。三角形ごとに、どの向きの写真を貼るかを決めてあり、
 * 絵の中の座標は、位置から計算する。だから、模様の座標は配らない。遠く用の形も、近く用の点をそのまま使い、張り方だけを変える。
 */
import { Order, type Section } from '../core/parcel.ts'

/** 猫を写した向き。right と up は写真の右と上の向き。at は、原点が写る所（画素。下が＋）、scale は 1 mm の画素数。 */
export interface View {
  right: number[]
  up: number[]
  at: number[]
  scale: number
}
/** 三角形の並び。faces は 1 枚につき点の番号 3 つ、views は 1 枚ごとの写真の番号。 */
export interface Sheet {
  faces: ArrayLike<number>
  views: ArrayLike<number>
}
export interface Shape {
  /** 点の位置（整数）。origin + step × 整数 が mm。 */
  points: Uint16Array
  origin: number[]
  step: number
  near: Sheet
  far: Sheet
  views: View[]
  /** 絵の幅と高さ（画素）。 */
  size: number[]
}

/** 継ぎ足す三角形の、残りの 1 点。 */
const New = 0,
  Right = 1,
  Left = 2,
  Known = 3,
  None = 4
/** 点の番号の上限。 */
const BASE = 65536
/** 見出しの数。点・近く用の印・近く用の番号・近く用の三角形・遠く用の同じ 3 つ・写真の数。 */
const COUNTS = 8,
  /** 写真 1 枚の値の数。 */
  VIEW = 9

/**
 * 三角形を継ぎ足していく順番。書くときと読むときで同じ物を使うので、必ず同じ順になる。
 * begin は、つながりのない所の始めの 1 枚。next は、辺 a→b に継ぎ足す 1 枚の残りの点（なければ -1）で、over は辺の向こうの点、right と left は横の辺の先の点。
 * add は決まった三角形で、from は継ぎ足した相手の番号。
 */
function weave(
  begin: () => number[] | undefined,
  next: (a: number, b: number, over: number, right: number, left: number) => number,
  add: (tri: number[], from: number) => void,
): void {
  // 相手を待っている辺 a→b の表。同じ点から始まる辺と、同じ点で終わる辺を、新しい順にたどれるようにしてある
  const heads: number[] = [],
    tails: number[] = [],
    overs: number[] = [],
    faces: number[] = [],
    waiting: boolean[] = [],
    olderFrom: number[] = [],
    olderTo: number[] = [],
    latestFrom = new Int32Array(BASE).fill(-1),
    latestTo = new Int32Array(BASE).fill(-1)
  let count = 0
  const put = (tri: number[], from: number) => {
    add(tri, from)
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
      faces.push(count)
      waiting.push(true)
      olderFrom.push(latestFrom[b])
      olderTo.push(latestTo[a])
      latestFrom[b] = latestTo[a] = e
    }
    count++
  }
  let at = 0
  for (let tri = begin(); tri; tri = begin()) {
    put(tri, -1)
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
      put([a, b, c], faces[at])
    }
  }
}

const zigzag = (d: number) => (d << 1) ^ (d >> 31),
  unzigzag = (z: number) => (z >>> 1) ^ -(z & 1)

/** 形を、荷造りの区切りにする。 */
export function write(shape: Shape): Section[] {
  const order = new Map<number, number>(),
    shifts: number[] = [],
    P = shape.points
  const sheet = ({ faces, views }: Sheet, known: boolean) => {
    const marks: number[] = [],
      refs: number[] = [],
      turns: number[] = [],
      sides = new Map<number, number[]>(),
      used = new Set<number>(),
      drawn: number[] = []
    for (let i = 0; i < faces.length; i++) {
      const k = faces[i] * BASE + faces[i % 3 === 2 ? i - 2 : i + 1]
      sides.set(k, [...(sides.get(k) ?? []), i])
    }
    let from = 0,
      face = 0
    /** 点を書く。初めての点なら、over を折り返した所からのずれも書く。 */
    const point = (v: number, guess: number[]) => {
      if (order.has(v)) return false
      order.set(v, order.size)
      for (let k = 0; k < 3; k++) shifts.push(zigzag(P[v * 3 + k] - guess[k]))
      return true
    }
    weave(
      () => {
        while (used.has(from)) from++
        if (from * 3 >= faces.length) return
        face = from
        const tri = [0, 1, 2].map((k) => faces[from * 3 + k])
        for (const v of tri) {
          const fresh = !known && point(v, [0, 0, 0])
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
        else if (
          !known &&
          point(
            c,
            [0, 1, 2].map((k) => P[a * 3 + k] + P[b * 3 + k] - P[over * 3 + k]),
          )
        )
          marks.push(New)
        else {
          marks.push(Known)
          refs.push(order.get(c)!)
        }
        return c
      },
      (_, parent) => {
        used.add(face)
        turns.push(parent >= 0 && drawn[parent] === views[face] ? 0 : views[face] + 1)
        drawn.push(views[face])
      },
    )
    return { marks, refs, turns }
  }
  const near = sheet(shape.near, false),
    far = sheet(shape.far, true),
    { views } = shape
  const head = [order.size, ...[near, far].flatMap((s) => [s.marks.length, s.refs.length, s.turns.length]), views.length],
    room = [...shape.origin, shape.step, ...shape.size, ...views.flatMap((v) => [...v.right, ...v.up, ...v.at, v.scale])],
    bytes = (a: Uint8Array | Uint16Array | Uint32Array | Float32Array) => new Uint8Array(a.buffer),
    plain = (a: number[]): Section => ({ bytes: new Uint8Array(a), order: Order.AsIs, width: 1 }),
    wide = (a: number[], width: number): Section => ({ bytes: bytes(new Uint16Array(a)), order: Order.Planes, width })
  return [
    { bytes: bytes(new Uint32Array(head)), order: Order.AsIs, width: 1 },
    { bytes: bytes(new Float32Array(room)), order: Order.AsIs, width: 1 },
    wide(shifts, 6),
    wide(near.refs, 2),
    wide(far.refs, 2),
    ...[near.marks, near.turns, far.marks, far.turns].map(plain),
  ]
}

/** 描くための形。頂点は、点と写真の組。index は近く用、遠く用の順に並ぶ。 */
export interface Hide {
  /** 点の位置（mm）。 */
  points: Float32Array
  /** 頂点ごとの、点の番号と、絵の中の座標（0〜1）。 */
  of: Uint16Array
  uv: Float32Array
  index: Uint32Array
  /** index のうち、近く用の数。 */
  near: number
}

/** ほどいたデータを、描くための形にする。 */
export function read(data: ArrayBuffer): Hide {
  const head = new Uint32Array(data, 0, COUNTS),
    [count, nearMarks, nearRefs, nearFaces, farMarks, farRefs, farFaces, viewCount] = head,
    room = new Float32Array(data, COUNTS * 4, 6 + viewCount * VIEW),
    [x, y, z, step, width, height] = room
  let at = COUNTS * 4 + room.byteLength
  const wide = (n: number) => new Uint16Array(data, (at += n * 2) - n * 2, n),
    plain = (n: number) => new Uint8Array(data, (at += n) - n, n)
  const shifts = wide(count * 3),
    refs = [wide(nearRefs), wide(farRefs)],
    [marks, turns, marksFar, turnsFar] = [nearMarks, nearFaces, farMarks, farFaces].map(plain),
    P = new Int32Array(count * 3),
    points = new Float32Array(count * 3),
    of: number[] = [],
    uv: number[] = [],
    index = new Uint32Array((nearFaces + farFaces) * 3),
    seen = new Map<number, number>()
  let known = 0,
    out = 0

  const sheet = (marks: Uint8Array, refs: Uint16Array, turns: Uint8Array) => {
    let m = 0,
      r = 0,
      f = 0
    const drawn = new Uint8Array(turns.length)
    const fresh = (guess: (k: number) => number) => {
      for (let k = 0; k < 3; k++) {
        const v = (P[known * 3 + k] = guess(k) + unzigzag(shifts[known * 3 + k]))
        points[known * 3 + k] = [x, y, z][k] + step * v
      }
      return known++
    }
    weave(
      () => (m < marks.length ? [0, 1, 2].map(() => (marks[m++] === New ? fresh(() => 0) : refs[r++])) : undefined),
      (a, b, over, right, left) => {
        const mark = marks[m++]
        if (mark === New) return fresh((k) => P[a * 3 + k] + P[b * 3 + k] - P[over * 3 + k])
        return mark === Right ? right : mark === Left ? left : mark === Known ? refs[r++] : -1
      },
      (tri, parent) => {
        const view = (drawn[f] = turns[f] ? turns[f] - 1 : drawn[parent]),
          v = room.subarray(6 + view * VIEW)
        f++
        for (const p of tri) {
          const key = p * 256 + view
          let i = seen.get(key)
          if (i === undefined) {
            seen.set(key, (i = of.length))
            of.push(p)
            const on = (k: number) => points[p * 3] * v[k] + points[p * 3 + 1] * v[k + 1] + points[p * 3 + 2] * v[k + 2]
            uv.push((v[6] + v[8] * on(0)) / width, (v[7] - v[8] * on(3)) / height)
          }
          index[out++] = i
        }
      },
    )
  }
  sheet(marks, refs[0], turns)
  sheet(marksFar, refs[1], turnsFar)
  return { points, of: Uint16Array.from(of), uv: Float32Array.from(uv), index, near: nearFaces * 3 }
}
