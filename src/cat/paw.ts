/**
 * 猫の左前足の形。骨のまわりの距離の式から面を張り、骨の重みと毛の下地を付ける。描画に頼らないので、Worker でも試験でも使える。
 * 座標は three.js と同じ向き（x 右、y 上、z 後ろ）。足の裏が y = 0、手首の真下が原点。長さは mm で組み、最後に m にする。
 *
 * 形の手本は、猫の首輪に付けたカメラの実写。手首は細く、そこから肩へ向かって円すいのように太くなる。足先は小さな楕円で、指の境目は浅い。
 */
import { clamp, step } from '../core/math.ts'
import { TILING } from './tiling.ts'

type P3 = [number, number, number]
const { abs, fround, min, sin, sqrt, PI } = Math
const add = (a: P3, b: P3): P3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const sub = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: P3, b: P3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const unit = (a: P3): P3 => {
  const l = sqrt(dot(a, a))
  return [a[0] / l, a[1] / l, a[2] / l]
}

const WRIST: P3 = [0, 30, 1],
  ELBOW: P3 = [1, 122, 20],
  SHOULDER: P3 = [-3, 208, -10]
/** 指 4 本の、付け根・中ほど・先。 */
const KNUCKLES: P3[] = [
    [-7.6, 14.2, -11.5],
    [-2.7, 15.4, -15],
    [2.7, 15.4, -15],
    [7.4, 14, -11.2],
  ],
  BENT: P3[] = [
    [-0.7, -1.4, -6.6],
    [-0.2, -1, -7.4],
    [0.2, -1, -7.4],
    [0.7, -1.4, -6.6],
  ],
  TIP: P3[] = [
    [-0.2, -5.2, -3.4],
    [0, -5.6, -4],
    [0, -5.6, -4],
    [0.2, -5.2, -3.4],
  ],
  TOES = KNUCKLES.map((from, i) => {
    const middle = add(from, BENT[i])
    return { palm: add(WRIST, [from[0] * 0.3, -4, -1]), from, middle, to: add(middle, TIP[i]) }
  })
/** 関節の位置（m）。 */
export const JOINTS = {
  wrist: WRIST.map((x) => x * 0.001) as P3,
  elbow: ELBOW.map((x) => x * 0.001) as P3,
  shoulder: SHOULDER.map((x) => x * 0.001) as P3,
  knuckle: [0, 0.0135, -0.015] as P3,
}

// ---------------------------------------------------------------- 距離の式
/** 2 つの形を、k の幅でなめらかにつなぐ。 */
const join = (a: number, b: number, k: number) => {
  const h = clamp(0.5 + (0.5 * (b - a)) / k, 0, 1)
  return b + (a - b) * h - k * h * (1 - h)
}
/** 直前の line が、線分のどこに近かったか（0〜1）。 */
let along = 0
/** 線分 a→b までの距離。 */
function line(x: number, y: number, z: number, a: P3, b: P3): number {
  const p = b[0] - a[0],
    q = b[1] - a[1],
    r = b[2] - a[2],
    t = (along = clamp(((x - a[0]) * p + (y - a[1]) * q + (z - a[2]) * r) / (p * p + q * q + r * r), 0, 1)),
    u = x - a[0] - t * p,
    v = y - a[1] - t * q,
    w = z - a[2] - t * r
  return sqrt(u * u + v * v + w * w)
}
/** 太さが ra から rb へ変わる棒。 */
const rod = (x: number, y: number, z: number, a: P3, b: P3, ra: number, rb: number) => line(x, y, z, a, b) - (ra + (rb - ra) * along)
/** c を中心にした、半径 a・b・r のだ円体。 */
const ball = (x: number, y: number, z: number, c: P3, a: number, b: number, r: number) => {
  const u = (x - c[0]) / a,
    v = (y - c[1]) / b,
    w = (z - c[2]) / r
  return (sqrt(u * u + v * v + w * w) - 1) * min(a, b, r)
}

const HEEL = add(ELBOW, [0, 0, 7]),
  BACK = add(WRIST, [0, -2, 5]),
  HAND: P3 = [0, 10.5, -17],
  THUMB: P3 = [6.6, 24, -0.5],
  CLAW: P3 = [8.4, 19, -3.5]
/** 手首から離れ、指も肉球も面に届かない高さ（mm）。 */
const CLEAR = 70
/** 毛の生える所。 */
function body(x: number, y: number, z: number): number {
  const d = line(x, y, z, WRIST, ELBOW),
    t = along,
    arm = d - (6.4 + 7.6 * t ** 1.25 + 1.6 * sin(PI * clamp(t * 1.1 - 0.1, 0, 1)) ** 2) // 手首は細く、肘へ太る
  let s = join(arm, rod(x, y, z, ELBOW, SHOULDER, 14.5, 30), 14)
  s = join(s, ball(x, y, z, HEEL, 8, 9, 8), 9)
  if (y > CLEAR) return s
  s = join(s, ball(x, y, z, BACK, 6, 7, 5.5), 6)
  let palm = Infinity,
    toes = Infinity
  for (const { palm: root, from, middle, to } of TOES) {
    const bone = rod(x, y, z, root, from, 5.8, 6.3),
      toe = join(rod(x, y, z, from, middle, 6.4, 6.3), rod(x, y, z, middle, to, 6.2, 5), 3)
    palm = palm === Infinity ? bone : join(palm, bone, 6)
    toes = toes === Infinity ? toe : join(toes, toe, 2.6)
  }
  s = join(join(s, palm, 8), toes, 4.5)
  s = join(s, ball(x, y, z, HAND, 12.5, 8.2, 11.5), 4)
  return join(s, rod(x, y, z, THUMB, CLAW, 3.2, 2.7), 3)
}

const PALM: P3 = [0, 4, -6.5],
  SIDES: P3[] = [
    [-4.8, 3.6, -3.4],
    [4.8, 3.6, -3.4],
  ],
  BEANS = TOES.map(({ middle }): P3 => [middle[0], 3.4, middle[2] - 0.8]),
  SPUR: P3 = [1.2, 25, 9.6]
/** 肉球。 */
function pads(x: number, y: number, z: number): number {
  if (y > CLEAR) return Infinity
  let d = ball(x, y, z, PALM, 8.6, 4.4, 6.6)
  for (const c of SIDES) d = join(d, ball(x, y, z, c, 4.2, 3.8, 4.4), 2.5)
  for (const c of BEANS) d = min(d, ball(x, y, z, c, 3.7, 3.7, 4.7))
  return min(d, ball(x, y, z, SPUR, 3, 3.6, 2.6))
}
/** 面からの距離（mm）。外が正。 */
const gap = (x: number, y: number, z: number) => (y > CLEAR ? body(x, y, z) : join(body(x, y, z), pads(x, y, z), 1))

// ---------------------------------------------------------------- 面
/** 升目の幅（mm）、はじめの角、x・y・z の点の数。 */
const CELL = 1.1,
  FROM: P3 = [-36, -3, -44],
  N = [66, 199, 84] as const
/** 肩の切り口の高さ（mm）。ここから上は、体に隠れるので張らない。 */
const CUT = 214
const place = (i: number, axis: number) => i * CELL + FROM[axis]

/** 升目の点ごとの距離。面から遠い所は、4 点四方のまん中の値で代える（使うのは、中か外かだけ）。 */
function measure(): Float32Array {
  const [nx, ny, nz] = N,
    B = 4,
    h = (B - 1) / 2,
    // まん中から角の点、さらに隣の升目までの長さ。式の傾きは 1 をわずかに超えるので、余裕を見る
    far = (h * sqrt(3) + 1) * CELL * 1.05,
    out = new Float32Array(nx * ny * nz)
  for (let i = 0; i < nx; i += B)
    for (let j = 0; j < ny; j += B)
      for (let k = 0; k < nz; k += B) {
        const c = gap(place(i + h, 0), place(j + h, 1), place(k + h, 2)),
          skip = abs(c) > far
        for (let a = i; a < min(i + B, nx); a++)
          for (let b = j; b < min(j + B, ny); b++)
            for (let e = k; e < min(k + B, nz); e++) out[(a * ny + b) * nz + e] = skip ? c : gap(place(a, 0), place(b, 1), place(e, 2))
      }
  return out
}

/** 距離が 0 の面を張る。頂点（mm）と、三角形の角の番号。毛は三角形の並びの順に乱数で植えるので、並びを変えると毛の位置も変わる。 */
function skin(): { points: P3[]; corners: number[] } {
  const [nx, ny, nz] = N,
    D = measure(),
    steps = [ny * nz, nz, 1],
    // a〜l の辺の、低いほうの角と、辺の向き
    edges = [0, 1, 2].flatMap((axis) =>
      [0, 1, 2, 3, 4, 5, 6, 7].filter((q) => !((q >> axis) & 1)).map((q) => ({ axis, q: [q & 1, (q >> 1) & 1, q >> 2] })),
    ),
    ways = TILING.split(' ').map((w) => Array.from(w, (c) => edges[c.charCodeAt(0) - 97])),
    /** 辺ごとの、作った頂点の番号に 1 を足した数。まだなければ 0。 */
    known = new Int32Array(D.length * 3),
    points: P3[] = [],
    all: number[] = []
  for (let i = 0; i < nx - 1; i++)
    for (let j = 0; j < ny - 1; j++) {
      let inside = 0
      for (let k = -1; k < nz - 1; k++) {
        const o = (i * ny + j) * nz + k
        inside >>= 4 // 手前の 4 つの角は、1 つ前の升目の奥の角
        for (let q = 0; q < 4; q++) if (D[o + 1 + (q & 1) * steps[0] + (q >> 1) * steps[1]] < 0) inside |= 16 << q
        if (k < 0) continue
        for (const { axis, q } of ways[inside]) {
          const at = o + q[0] * steps[0] + q[1] * steps[1] + q[2],
            key = at * 3 + axis
          if (!known[key]) {
            const a = abs(D[at]),
              p = [i + q[0], j + q[1], k + q[2]]
            p[axis] = fround(p[axis] + a / (a + abs(D[at + steps[axis]])))
            points.push([place(p[0], 0), place(p[1], 1), place(p[2], 2)])
            known[key] = points.length
          }
          all.push(known[key] - 1)
        }
      }
    }
  // 切り口より上を捨て、使う頂点だけを、元の順のまま詰める。三角形は、外を表にする
  const corners: number[] = [],
    low = (v: number) => points[v][1] < CUT
  for (let t = 0; t < all.length; t += 3)
    if (low(all[t]) && low(all[t + 1]) && low(all[t + 2])) corners.push(all[t + 2], all[t + 1], all[t])
  const used = new Set(corners),
    moved = new Map([...used].sort((a, b) => a - b).map((v, i) => [v, i]))
  return { points: points.filter((_, v) => used.has(v)), corners: corners.map((v) => moved.get(v)!) }
}

/** 毛を植える面。 */
export interface Skin {
  /** 位置（m）と向き。頂点ごとに 3 つ。 */
  pos: Float32Array
  nor: Float32Array
  /** 骨の重み。頂点ごとに、上腕・前腕・手の甲・指。 */
  wei: Float32Array
  /** 頂点ごとに、肉球かどうか（0〜1）と、足先から腕に沿った長さ（m）。 */
  ext: Float32Array
  idx: Uint32Array
}

/** 前足の形を計算する。 */
export function paw(): Skin {
  const { points, corners } = skin(),
    n = points.length,
    out: Skin = {
      pos: new Float32Array(n * 3),
      nor: new Float32Array(n * 3),
      wei: new Float32Array(n * 4),
      ext: new Float32Array(n * 2),
      idx: new Uint32Array(corners),
    },
    E = 0.4,
    // 骨の境目は広く取り、関節が折れずにしなるようにする
    bend = unit(sub(unit(sub(SHOULDER, ELBOW)), unit(sub(WRIST, ELBOW)))),
    palm = unit([0, -0.85, -0.53]),
    upper = unit(sub(SHOULDER, ELBOW)),
    fore = unit(sub(ELBOW, WRIST)),
    arm = sqrt(dot(sub(ELBOW, WRIST), sub(ELBOW, WRIST)))
  points.forEach((p, i) => {
    const [x, y, z] = p,
      e = sub(p, ELBOW),
      w = sub(p, WRIST),
      up = step(-20, 20, dot(e, bend)),
      hand = step(-11, 9, dot(w, palm)) * (1 - up),
      toe = step(-11.5, -21.5, z) * hand,
      reach = up > 0.5 ? arm + 30 + dot(e, upper) : hand > 0.5 ? clamp(y * 0.5 + (z + 30) * 0.42, 0, 34) : 30 + dot(w, fore)
    out.pos.set([x * 0.001, y * 0.001, z * 0.001], i * 3)
    out.nor.set(
      unit([gap(x + E, y, z) - gap(x - E, y, z), gap(x, y + E, z) - gap(x, y - E, z), gap(x, y, z + E) - gap(x, y, z - E)]),
      i * 3,
    )
    out.wei.set([up, 1 - up - hand, hand - toe, toe], i * 4)
    out.ext.set([clamp((body(x, y, z) - pads(x, y, z)) / 1.2 + 0.5, 0, 1), reach * 0.001], i * 2)
  })
  return out
}
