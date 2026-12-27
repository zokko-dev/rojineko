/** 前足と胸の面に、毛を 1 本ずつ植える。計算が重いので、裏の Worker で行う。 */
import { ease, lerp } from '../core/math.ts'
import { Rng } from '../core/rng.ts'
import { paw, type Skin } from './paw.ts'

/** 植えた毛。 */
export interface Fur {
  /** 1 本につき 4 点（x・y・z）で、根もとから先へ。 */
  path: Float32Array
  /** 根もとの面の向き（x・y・z と 0。±127）と、骨の重み（4 本。0〜255）。 */
  normal: Int8Array
  weight: Uint8Array
  /** 1 本につき、ばらつき（0〜1）・太さ（m）・足先から腕に沿った長さ（m）。 */
  misc: Float32Array
  /** 足のまわりの、生えている角度。 */
  angle: Float32Array
}
/** 毛の生えた体の一部。side は、左が -1、右が 1。右は、左を裏返して使う。 */
export interface Pelt {
  skin: Skin
  fur: Fur
  side: number
}

/** 目に入る体の、左足・右足・胸。 */
export function pelts(): Pelt[] {
  const leg = paw(),
    front = chest()
  return [
    ...[-1, 1].map((side) => ({ skin: leg, fur: plant(leg, side, 60000), side })),
    // 胸の毛並み。うつむいたときに見え、腕の付け根を自然に覆う
    { skin: front, fur: plant(front, -1, 24000), side: -1 },
  ]
}

/** 胸の丸み。だ円体の面を、三角形ごとに頂点を分けて張る。 */
function chest(): Skin {
  const WIDE = 40,
    HIGH = 28,
    SIZE = [0.05, 0.062, 0.08],
    // 升目 1 つを分けた、上と下の三角形の角
    UPPER = [
      [1, 0],
      [0, 0],
      [1, 1],
    ],
    LOWER = [
      [0, 0],
      [0, 1],
      [1, 1],
    ],
    pos: number[] = [],
    nor: number[] = []
  const put = (ix: number, iy: number) => {
    const up = Math.cos((iy / HIGH) * Math.PI),
      ring = Math.sqrt(1 - up * up),
      around = (ix / WIDE) * Math.PI * 2,
      p = [-ring * Math.cos(around), up, ring * Math.sin(around)].map(Math.fround),
      n = p.map((v, c) => v / SIZE[c]),
      l = 1 / Math.sqrt(n[0] * n[0] + n[1] * n[1] + n[2] * n[2])
    pos.push(...p.map((v, c) => v * SIZE[c]))
    nor.push(...n.map((v) => v * l))
  }
  for (let y = 0; y < HIGH; y++)
    for (let x = 0; x < WIDE; x++) {
      // 天辺と底の段は、三角形が 1 枚ずつ
      if (y) for (const [a, b] of UPPER) put(x + a, y + b)
      if (y < HIGH - 1) for (const [a, b] of LOWER) put(x + a, y + b)
    }
  const n = pos.length / 3
  return {
    pos: Float32Array.from(pos),
    nor: Float32Array.from(nor),
    wei: Float32Array.from({ length: n * 4 }, (_, i) => +(i % 4 === 0)),
    ext: Float32Array.from({ length: n * 2 }, (_, i) => (i % 2) * 0.35),
    idx: Uint32Array.from({ length: n }, (_, i) => i),
  }
}

/** 面の広さと場所に合わせて、count 本の毛を乱数で植える。 */
function plant({ pos, nor, wei, ext, idx }: Skin, side: number, count: number): Fur {
  const R = new Rng(side > 0 ? 77 : 31),
    nt = idx.length / 3,
    /** 三角形ごとの、そこまでの生えやすさの合計。 */
    area = new Float32Array(nt),
    out: Fur = {
      path: new Float32Array(count * 12),
      normal: new Int8Array(count * 4),
      weight: new Uint8Array(count * 4),
      misc: new Float32Array(count * 3),
      angle: new Float32Array(count),
    }
  let sum = 0
  for (let t = 0; t < nt; t++) {
    const [a, b, c] = [idx[t * 3] * 3, idx[t * 3 + 1] * 3, idx[t * 3 + 2] * 3],
      [ux, uy, uz] = [pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]],
      [vx, vy, vz] = [pos[c] - pos[a], pos[c + 1] - pos[a + 1], pos[c + 2] - pos[a + 2]],
      [x, y, z] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx],
      pad = ext[idx[t * 3] * 2],
      al = ext[idx[t * 3] * 2 + 1]
    sum += Math.sqrt(x * x + y * y + z * z) * (pad > 0.5 ? 0 : al < 0.05 ? 1.9 : al < 0.13 ? 1.05 : al > 0.3 ? 1 : 0.5)
    area[t] = sum
  }
  for (let i = 0; i < count; i++) {
    const s = R.next() * sum
    let lo = 0,
      hi = nt - 1
    while (lo < hi) {
      const m = (lo + hi) >> 1
      if (area[m] < s) lo = m + 1
      else hi = m
    }
    let u = R.next(),
      v = R.next()
    if (u + v > 1) {
      u = 1 - u
      v = 1 - v
    }
    const i0 = idx[lo * 3],
      i1 = idx[lo * 3 + 1],
      i2 = idx[lo * 3 + 2],
      at = (arr: Float32Array, st: number, o: number) => arr[i0 * st + o] * (1 - u - v) + arr[i1 * st + o] * u + arr[i2 * st + o] * v,
      px = at(pos, 3, 0),
      py = at(pos, 3, 1),
      pz = at(pos, 3, 2)
    let qx = at(nor, 3, 0),
      qy = at(nor, 3, 1),
      qz = at(nor, 3, 2)
    const ql = 1 / Math.sqrt(qx * qx + qy * qy + qz * qz)
    qx *= ql
    qy *= ql
    qz *= ql
    const al = at(ext, 2, 1),
      rnd = R.next()
    // 流れ: 肩から足先へ。手の甲では前へ。腕の後ろ側には長い飾り毛が付く
    let [fx, fy, fz] = al > 0.034 ? [0, -1, al > 0.13 ? 0.05 : -0.1] : [px * 10, -0.5, -1]
    const lean = -(fx * qx + fy * qy + fz * qz)
    fx += qx * lean
    fy += qy * lean
    fz += qz * lean
    const fl = 1 / Math.sqrt(fx * fx + fy * fy + fz * fz)
    fx *= fl
    fy *= fl
    fz *= fl
    const back = ease((qz + 0.15) / 0.8) * ease((al - 0.045) / 0.045),
      len =
        (lerp(0.0042, 0.0075, ease((al - 0.012) / 0.03)) +
          0.0085 * ease((al - 0.045) / 0.07) +
          0.01 * ease((al - 0.125) / 0.06) +
          0.011 * back) *
        (0.62 + 0.62 * R.next()) *
        (R.next() < 0.07 ? 1.3 : 1),
      lift = 0.4 + 0.16 * back + 0.1 * R.gauss(),
      cos = Math.cos(lift),
      sin = Math.sin(lift),
      // 毛束: 近い毛どうしが同じ向きに寄る
      clump = (k: number) => Math.sin(px * 900 + Math.sin(py * 700) * 2 + k * 2.1) * Math.sin(py * 620 + Math.sin(pz * 800) * 2 + k)
    let dx = fx * cos + qx * sin,
      dy = fy * cos + qy * sin,
      dz = fz * cos + qz * sin
    dx += clump(0) * 0.2 + R.gauss() * 0.075
    dy += clump(1) * 0.13 + R.gauss() * 0.075
    dz += clump(2) * 0.2 + R.gauss() * 0.075
    const dl = 1 / Math.sqrt(dx * dx + dy * dy + dz * dz)
    dx *= dl
    dy *= dl
    dz *= dl
    const m = side > 0 ? -1 : 1
    for (let j = 0; j < 4; j++) {
      const u1 = j / 3,
        sag = u1 * u1 * (0.42 + 0.35 * back),
        ahead = len * u1 * (1 - 0.18 * sag),
        down = len * sag * 0.45,
        sink = -len * sag * 0.35,
        k = i * 12 + j * 3
      out.path[k] = (px + qx * -0.0004 + dx * ahead + fx * down + qx * sink) * m
      out.path[k + 1] = py + qy * -0.0004 + dy * ahead + fy * down + qy * sink
      out.path[k + 2] = pz + qz * -0.0004 + dz * ahead + fz * down + qz * sink
    }
    out.normal[i * 4] = qx * m * 127
    out.normal[i * 4 + 1] = qy * 127
    out.normal[i * 4 + 2] = qz * 127
    out.angle[i] = Math.atan2(px, -pz)
    for (let k = 0; k < 4; k++) out.weight[i * 4 + k] = Math.round(at(wei, 4, k) * 255)
    out.misc[i * 3] = rnd
    out.misc[i * 3 + 1] = al < 0.05 ? 0.00012 : 0.00014 + 0.00004 * ease((al - 0.1) / 0.08)
    out.misc[i * 3 + 2] = al
  }
  return out
}
