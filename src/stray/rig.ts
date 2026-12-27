/**
 * 町の猫の骨格と、骨に付いて動く割合。配るのは短毛と長毛の形だけで、子猫の体つきも、足のそろえ方も、骨に付く割合も、ここで計算する。
 * 長さの単位は mm。+Y が上、+Z が鼻先。
 */
import { step } from '../core/math'

export type Build = 'adult' | 'long' | 'kitten'
type P3 = [number, number, number]
export interface Bone {
  name: string
  parent: number
  /** 立っているときの位置。 */
  at: P3
}

/** 親が先に来る順。左右は、x が＋の側が L。 */
export const BONES: Bone[] = []
const bone = (name: string, parent: string, ...at: P3) => BONES.push({ name, parent: BONES.findIndex((b) => b.name === parent), at })
bone('Hips', '', 0, 230, -108)
bone('Spine', 'Hips', 0, 230, -42)
bone('Chest', 'Spine', 0, 233, 64)
bone('Neck', 'Chest', 0, 260, 139)
bone('Head', 'Neck', 0, 309, 174)
/** 前足と後ろ足の、付け根から先への骨。 */
export const FORE = ['Shoulder', 'Elbow', 'Wrist', 'FrontPaw'],
  HIND = ['Thigh', 'Knee', 'Hock', 'HindPaw']
export const SIDES = ['L', 'R']
const LIMBS = [
  { names: FORE, root: 'Chest', x: 43, at: [228, 131, 138, 94, 50, 124, 17, 133] },
  { names: HIND, root: 'Hips', x: 48, at: [228, -116, 147, -71, 63, -148, 17, -118] },
]
for (const side of SIDES) {
  const s = side === 'L' ? 1 : -1
  bone(`Ear${side}`, 'Head', s * 41, 385, 204)
  for (const { names, root, x, at } of LIMBS)
    names.forEach((n, i) => bone(n + side, i ? names[i - 1] + side : root, s * x, at[i * 2], at[i * 2 + 1]))
}
export const TAIL = 6
;[253, -153, 280, -190, 316, -221, 356, -245, 398, -258, 439, -264].forEach((y, i, all) => {
  if (i % 2 === 0) bone(`Tail${i / 2 + 1}`, i ? `Tail${i / 2}` : 'Hips', 0, y, all[i + 1])
})
const at = Object.fromEntries(BONES.map((b, i) => [b.name, i]))

/** 点を、その体つきの立ち姿に動かす。points は x, y, z の並びで、上書きする。 */
export function stand(points: Float32Array, build: Build): void {
  const long = build === 'long',
    { abs, exp } = Math
  for (let i = 0; i < points.length; i += 3) {
    let x = points[i],
      y = points[i + 1],
      z = points[i + 2]
    if (build === 'kitten') {
      // 丸い額、大きめの目、短めのマズル、短いしっぽ
      const h = step(256, 333, y + 0.3 * (z - 168)) * step(81, 179, z),
        y0 = y,
        z0 = z
      x += x * h * 0.31
      y += h * ((y0 - 331) * 0.23 + 7) - 9 * step(114, 224, y0) * (1 - h)
      z += h * (z0 - 159) * 0.23 - h * 10 * step(242, 282, z0)
      for (const s of [-1, 1]) {
        const dx = x - s * 34,
          dy = y - 360,
          dz = z - 258,
          k = 0.245 * exp(-((dx / 22) ** 2 + (dy / 19) ** 2 + (dz / 22) ** 2))
        x += k * dx
        y += k * dy
        z += k * dz
      }
      x *= 1 + 0.12 * step(127, 64, y0)
      y -= step(306, 492, y0) * step(-64, -154, z0) * 36
      x *= 1 + 0.035 * step(80, 10, abs(z0))
    }
    // 足の位置を左右でそろえる
    if (y < 150) {
      let dx = 0,
        dz = 0
      for (const s of [1, -1]) {
        const near = step(0, 22, s * x) * step(150, 64, y),
          fore = step(12, 75, z) * near,
          hind = step(12, 75, -z) * near
        if (fore) {
          let d = (long ? -26 + 6 * s : -6 + 6 * s) * step(83, 21, y)
          if (long) d -= 13 * step(105, 76, y) * step(30, 64, y)
          dx += (long ? 4 : -1) * s * fore
          dz += d * fore
        }
        if (hind) {
          dx += (4 - (long ? 8 : 10) * s) * hind
          dz += (long ? -18 + 22 * s : -12 + 19 * s) * step(95, 25, y) * hind
        }
      }
      x += dx
      z += dz
    }
    points[i] = x
    points[i + 1] = y
    points[i + 2] = z
  }
}

/** 点ごとに、いちばん強く付く 4 本の骨と、その割合（合計 255）。points は stand の後の位置。 */
export function weigh(points: Float32Array, build: Build): { bones: Uint8Array; shares: Uint8Array } {
  const long = build === 'long',
    count = points.length / 3,
    bones = new Uint8Array(count * 4),
    shares = new Uint8Array(count * 4),
    w = new Float64Array(BONES.length),
    top = new Float64Array(4),
    { abs } = Math,
    legs = SIDES.map((side) => [FORE, HIND].map((names) => names.map((n) => at[n + side]))),
    ears = SIDES.map((side) => at[`Ear${side}`]),
    { Tail1, Head, Neck, Hips, Spine, Chest } = at
  for (let i = 0; i < count; i++) {
    const x = points[i * 3],
      y = points[i * 3 + 1],
      z = points[i * 3 + 2]
    w.fill(0)
    // しっぽは中心線に沿って分け、根元だけを腰に混ぜる
    const tail = long ? step(139, 212, -z) * step(147, 260, y) : step(122, 184, -z) * step(228, 308, y)
    let rest = 1
    if (tail) {
      const u = long ? (y - 192) * 0.69 + (-z - 203) * 0.54 : (y - 244) * 0.76 + (-z - 158) * 0.44
      for (let k = 0; k < TAIL; k++) {
        const low = k ? step((k - 1) * 40, (k + 1) * 40, u) : 1,
          high = k < TAIL - 1 ? step(k * 40, (k + 2) * 40, u) : 0
        rest -= w[Tail1 + k] = tail * (low - high)
      }
    }
    // 腹の毛を前後の足で引っ張らない。肉球と爪は足先と一緒に動かす
    const core = step(20, 48, abs(x)) * step(22, 106, abs(z))
    for (let k = 0; k < 2; k++) {
      const fore = k === 0,
        leg = (fore ? step(5, 93, z) : step(7, 90, -z)) * step(fore ? 235 : 245, 108, y)
      if (!leg) continue
      const amount = leg * (1 - step(long ? 87 : 113, 177, y) * (1 - core)) * (1 - tail),
        upper = fore ? step(109, 169, y) : step(112, 177, y),
        mid = fore ? step(31, 73, y) : step(39, 90, y),
        low = fore ? step(12, 29, y) : step(9, 29, y)
      for (let s = 0; s < 2; s++) {
        const own = step(-15, 15, s ? -x : x) * amount
        if (!own) continue
        rest -= own
        const [a, b, c, d] = legs[s][k]
        w[a] = own * upper
        w[b] = own * (mid - upper)
        w[c] = own * (low - mid)
        w[d] = own * (1 - low)
      }
    }
    const head = step(254, 315, y + 0.26 * (z - 157)) * step(26, 130, z),
      ear = step(379, 417, y) * step(20, 39, abs(x))
    if (x) w[ears[x > 0 ? 0 : 1]] = rest * head * ear
    w[Head] = rest * head * (1 - ear)
    rest *= 1 - head
    w[Neck] = rest * step(60, 160, z) * step(153, 265, y)
    rest -= w[Neck]
    const hips = step(-25, -131, z),
      chest = step(-24, 86, z)
    w[Hips] = rest * hips
    w[Spine] = rest * (1 - hips) * (1 - chest)
    w[Chest] += rest * chest

    // 割合の大きい順に 4 本
    top.fill(0)
    for (let b = 0; b < w.length; b++) {
      if (w[b] <= top[3]) continue
      let k = 3
      for (; k > 0 && w[b] > top[k - 1]; k--) {
        top[k] = top[k - 1]
        bones[i * 4 + k] = bones[i * 4 + k - 1]
      }
      top[k] = w[b]
      bones[i * 4 + k] = b
    }
    const sum = top[0] + top[1] + top[2] + top[3]
    let left = 255
    for (let k = 3; k > 0; k--) left -= shares[i * 4 + k] = Math.round((top[k] / sum) * 255)
    shares[i * 4] = left
  }
  return { bones, shares }
}
