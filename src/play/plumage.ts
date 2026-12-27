/**
 * スズメの形と羽の絵。単位は cm、+z が前、+y が上。足の裏が y=0。
 * 体は、だ円や円すいをなめらかにつないだ立体の表面を輪切りにして作り、羽は 1 枚ずつ絵に描いて重ねる。
 */
import { clamp, lerp, step } from '../core/math.ts'
import { Rng } from '../core/rng.ts'

export type P3 = [number, number, number]
type RGB = [number, number, number]

const { abs, cos, floor, hypot, max, min, sin, sqrt, PI } = Math
const smin = (a: number, b: number, k: number) => {
  const h = max(k - abs(a - b), 0) / k
  return min(a, b) - h * h * k * 0.25
}
/** 体の軸の、起き上がった角度。 */
export const TILT = 0.436
export const ST = sin(TILT),
  CT = cos(TILT)

const ellipsoid = (x: number, y: number, z: number, a: number, b: number, c: number) => {
  const k0 = hypot(x / a, y / b, z / c),
    k1 = hypot(x / (a * a), y / (b * b), z / (c * c))
  return k1 < 1e-9 ? -min(a, b, c) : (k0 * (k0 - 1)) / k1
}
const cone = (x: number, y: number, z: number, a: P3, b: P3, ra: number, rb: number) => {
  const bx = b[1] - a[1],
    bz = b[2] - a[2],
    t = clamp(((y - a[1]) * bx + (z - a[2]) * bz) / (bx * bx + bz * bz), 0, 1)
  return hypot(x, y - a[1] - bx * t, z - a[2] - bz * t) - lerp(ra, rb, t)
}

export function sdf(x: number, y: number, z: number): number {
  const dy = y - 3.95,
    dz = z - 0.15
  let d = ellipsoid(x, dy * CT - dz * ST, dz * CT + dy * ST, 2.28, 2.2, 3.15)
  d = smin(d, cone(x, y, z, [0, 3.75, -1.4], [0, 3.25, -4.3], 1.62, 0.55), 0.9)
  d = smin(d, cone(x, y, z, [0, 4.9, 1.45], [0, 6.25, 2.5], 1.72, 1.26), 1.0)
  d = smin(d, ellipsoid(x, y - 6.6, z - 2.85, 1.25, 1.16, 1.42), 0.55)
  return smin(d, ellipsoid(abs(x) - 0.62, y - 6.15, z - 2.75, 0.72, 0.72, 0.95), 0.4) // ふくらんだ頬
}
export function grad(x: number, y: number, z: number): P3 {
  const e = 0.01,
    a = sdf(x + e, y, z) - sdf(x - e, y, z),
    b = sdf(x, y + e, z) - sdf(x, y - e, z),
    c = sdf(x, y, z + e) - sdf(x, y, z - e),
    l = hypot(a, b, c) || 1
  return [a / l, b / l, c / l]
}
/** 表面から off だけ外へ出す（中にあれば）。 */
export function lift(p: P3, off: number): P3 {
  let [x, y, z] = p
  for (let i = 0; i < 4; i++) {
    const d = sdf(x, y, z)
    if (d >= off) break
    const g = grad(x, y, z)
    x += g[0] * (off - d)
    y += g[1] * (off - d)
    z += g[2] * (off - d)
  }
  return [x, y, z]
}

// ---------------------------------------------------------------- 体の輪切り
const SPINE: P3[] = [
  [0, 6.45, 4.235],
  [0, 6.5, 3.25],
  [0, 6.1, 2.35],
  [0, 5.2, 1.35],
  [0, 4.35, 0.2],
  [0, 3.85, -1.4],
  [0, 3.42, -3.3],
  [0, 3.22, -4.75],
]
export const NR = 90,
  NT = 26
const cat = (a: number, b: number, c: number, d: number, t: number) =>
  0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t)
/** 顔の正面で輪が詰まるよう、前ほど細かく刻む。 */
function spine(u: number): P3 {
  const x = clamp(u, 0, 1) ** 1.35 * (SPINE.length - 1),
    i = min(SPINE.length - 2, floor(x)),
    t = x - i,
    g = (k: number) => SPINE[clamp(k, 0, SPINE.length - 1)]
  return [0, 1, 2].map((k) => cat(g(i - 1)[k], g(i)[k], g(i + 1)[k], g(i + 2)[k], t)) as P3
}

/** 輪 i（くちばしのもと 0 → 尾のもと NR）、角度 j（背 0 → 腹 NT）の、片側の表面。 */
export class Loft {
  readonly p: P3[][] = []
  readonly n: P3[][] = []
  constructor() {
    for (let i = 0; i <= NR; i++) {
      const u = i / NR,
        c = spine(u),
        a = spine(u - 0.07),
        b = spine(u + 0.07),
        ty = b[1] - a[1],
        tz = b[2] - a[2],
        l = hypot(ty, tz),
        uy = -tz / l,
        uz = ty / l,
        row: P3[] = [],
        nor: P3[] = []
      for (let j = 0; j <= NT; j++) {
        const th = (j / NT) * PI,
          dx = sin(th),
          dy = uy * cos(th),
          dz = uz * cos(th)
        let t = 0
        for (let k = 0; k < 36; k++) {
          const d = sdf(dx * t, c[1] + dy * t, c[2] + dz * t)
          if (d > -0.002) break
          t += max(-d * 0.9, 0.004)
        }
        const q: P3 = [dx * t, c[1] + dy * t, c[2] + dz * t]
        row.push(q)
        nor.push(grad(...q))
      }
      this.p.push(row)
      this.n.push(nor)
    }
  }
  at(u: number, v: number, out: 'p' | 'n' = 'p'): P3 {
    const x = clamp(u, 0, 1) * NR,
      y = clamp(v, 0, 1) * NT,
      i = min(NR - 1, floor(x)),
      j = min(NT - 1, floor(y)),
      a = x - i,
      b = y - j,
      { [i]: near, [i + 1]: far } = this[out],
      mix = (k: number) => (near[j][k] * (1 - a) + far[j][k] * a) * (1 - b) + (near[j + 1][k] * (1 - a) + far[j + 1][k] * a) * b
    return [mix(0), mix(1), mix(2)]
  }
}
/** 頭と一緒に回る度合い。 */
export const headWeight = (p: P3) => step(-0.55, 0.75, (p[1] - 5.3) * 0.74 + (p[2] - 1.75) * 0.67)

// ---------------------------------------------------------------- 羽の色（sRGB 0〜1）
const hex = (h: number): RGB => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255]
const CAP = hex(0x66452f),
  CAP_DARK = hex(0x4c3425),
  WHITE = hex(0xdad6cc),
  BLACK = hex(0x1a1613),
  MANTLE = hex(0x84684a),
  RUMP = hex(0x84725a),
  BREAST = hex(0xc4bbab),
  BELLY = hex(0xd3cdc0),
  FLANK = hex(0xb09c80),
  CHESTNUT = hex(0x74503a),
  DARK = hex(0x30271f),
  BUFF = hex(0xa68a66),
  PALE = hex(0xd9ccb0),
  GREY = hex(0x9c9488)
const blend = (a: RGB, b: RGB, t: number): RGB => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]
export const EYE: P3 = [1.13, 6.72, 3.42]

/** 体の表面の 1 点の色と羽の種類。 */
function coat(p: P3, n: P3, r: () => number): { c: RGB; kind: 'hair' | 'mantle' | 'down' } {
  const j = (k: number) => (r() - 0.5) * k,
    x = abs(p[0]),
    y = p[1] + j(0.1),
    z = p[2] + j(0.1),
    h = (p[1] - 5.55) * 0.74 + (p[2] - 1.95) * 0.67 + j(0.16)
  if (h > -0.18 - 0.35 * step(0.9, 0.2, x) * (n[1] > 0 ? 1 : 0)) {
    const line = z > 3.3 ? 6.9 - (z - 3.3) * 0.3 : 6.9 + (z - 3.3) * 0.44
    if (y > line || (n[1] > 0.1 && x < 0.55 && z < 3)) return { c: blend(CAP, CAP_DARK, r() * 0.7), kind: 'hair' }
    const e = hypot(x - EYE[0], y - EYE[1], z - EYE[2])
    // 目先と目のまわり、あごの黒
    const t = clamp((z - 3.4) / 0.9, 0, 1),
      lore = abs(y - lerp(6.7, 6.47, t))
    if (e < 0.37 || (z > 3.3 && lore < 0.19)) return { c: BLACK, kind: 'hair' }
    if (hypot(x / 0.62, (y - 5.72) / 0.72, (z - 3.62) / 0.85) < 1) return { c: blend(BLACK, GREY, r() < 0.12 ? 0.35 : 0), kind: 'hair' }
    if (hypot((z - 2.42) / 0.44, (y - 6.12) / 0.36) < 1 && x > 0.6) return { c: BLACK, kind: 'hair' }
    return { c: blend(WHITE, GREY, r() * 0.22 + (h < 0.05 ? 0.12 : 0)), kind: 'hair' }
  }
  // 背と腹の境は、翼の下に隠れる高さ
  const under = step(0.25, -0.15, n[1] + j(0.18) + step(-1, -3.4, p[2]) * 0.15)
  if (under < 0.5) {
    const back = step(-1.7, -2.9, z)
    return { c: blend(blend(MANTLE, RUMP, back), [0.36, 0.25, 0.15], r() * 0.35), kind: back > 0.6 ? 'down' : 'mantle' }
  }
  const mid = step(2.0, 0.6, x),
    front = step(-0.6, 1.4, z),
    throat = step(-1.7, -0.25, h + j(0.5))
  let c = blend(blend(blend(FLANK, BELLY, mid), BREAST, front * 0.8), WHITE, throat * 0.8)
  c = blend(c, [0.5, 0.44, 0.36], r() * 0.14)
  return { c, kind: 'down' }
}

// ---------------------------------------------------------------- 絵
export const SIZE = 1024
const BODY_H = 508
/** 体の表面 (u, v) → 絵の座標。 */
export const bodyUv = (u: number, v: number): [number, number] => [(1 + u * (SIZE - 3)) / SIZE, (2 + v * BODY_H) / SIZE]
export const TILE = { lesser: 0, median: 1, greater: 2, tertial: 4, secondary: 6, primary: 9, tail: 12, scapular: 14, lining: 15 }
export const tileUv = (k: number, t: number, e: number): [number, number] => [(k * 64 + 32 + e * 28) / SIZE, (515 + t * 249) / SIZE]
const PLAIN = ['bill', 'leg', 'eye', 'lid', 'arm', 'gape'] as const
export const plainUv = (k: (typeof PLAIN)[number], a: number, b: number): [number, number] => {
  const i = PLAIN.indexOf(k)
  return [(i * 128 + 4 + clamp(a, 0, 1) * 119) / SIZE, (772 + clamp(b, 0, 1) * 247) / SIZE]
}

/** 羽の絵。1 画素 4 バイトで、color は色と透け具合、detail は面の傾き（x・y）・粗さ・陰。 */
export interface Plumage {
  color: Uint8Array<ArrayBuffer>
  detail: Uint8Array<ArrayBuffer>
}

export function paint(loft: Loft): Plumage {
  const N = SIZE * SIZE,
    C = new Float32Array(N * 3),
    A = new Float32Array(N),
    H = new Float32Array(N),
    R = new Float32Array(N).fill(0.66),
    O = new Float32Array(N).fill(1),
    rng = new Rng(41),
    rnd = () => rng.next()
  // なめらかな雑音（毛束のむら）
  const g = Float32Array.from({ length: 4096 }, rnd),
    noise = (x: number, y: number) => {
      const i = floor(x),
        j = floor(y),
        a = x - i,
        b = y - j,
        at = (p: number, q: number) => g[((p & 63) + (q & 63) * 64) & 4095],
        s = a * a * (3 - 2 * a),
        t = b * b * (3 - 2 * b)
      return lerp(lerp(at(i, j), at(i + 1, j), s), lerp(at(i, j + 1), at(i + 1, j + 1), s), t)
    }
  const put = (i: number, c: RGB, a: number, h: number) => {
    for (let k = 0; k < 3; k++) C[i * 3 + k] = lerp(C[i * 3 + k], c[k], a)
    A[i] = max(A[i], a)
    H[i] = lerp(H[i], h, a)
  }

  // 体: 尾のほうから順に、羽を 1 枚ずつ重ねる
  const scale = (u: number, v: number): [number, number] => {
    const d = 0.01,
      a = loft.at(u - d, v),
      b = loft.at(u + d, v),
      c = loft.at(u, v - d),
      e = loft.at(u, v + d),
      len = (p: P3, q: P3) => hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])
    return [max(len(a, b) / (min(1, u + d) - max(0, u - d)), 2), max(len(c, e) / (min(1, v + d) - max(0, v - d)), 0.8)]
  }
  const feather = (
    u: number,
    v: number,
    L: number,
    W: number,
    ang: number,
    look: (t: number, e: number) => { c: RGB; a: number; h: number },
  ) => {
    const [lu, lv] = scale(u, v),
      px = SIZE / lu,
      py = BODY_H / lv,
      cx = u * SIZE,
      cy = 2 + v * BODY_H,
      ca = cos(ang),
      sa = sin(ang),
      rx = (L + W) * px,
      ry = (abs(sa) * L + W) * py
    for (let y = max(0, floor(cy - ry)); y <= min(511, cy + ry); y++)
      for (let x = max(0, floor(cx - W * px)); x <= min(SIZE - 1, cx + rx); x++) {
        const dx = (x - cx) / px,
          dy = (y - cy) / py,
          a = (dx * ca + dy * sa) / L,
          b = (dy * ca - dx * sa) / (W / 2)
        if (a < 0 || a > 1 || abs(b) > 1) continue
        const s = look(a, b)
        if (s.a > 0.01) put(y * SIZE + x, s.c, s.a, s.h)
      }
  }
  for (let y = 0; y < 512; y++)
    for (let x = 0; x < SIZE; x++) {
      const q = coat(loft.at(x / SIZE, clamp((y - 2) / BODY_H, 0, 1)), loft.at(x / SIZE, clamp((y - 2) / BODY_H, 0, 1), 'n'), () => 0.5)
      put(y * SIZE + x, blend(q.c, BLACK, 0.35), 1, 0)
    }
  for (let row = 0, u = 1; u > -0.02; row++) {
    const [lu] = scale(u, 0.5),
      head = headWeight(loft.at(u, 0.3))
    const [, lv] = scale(u, 0.5),
      gapV = (head > 0.5 ? 0.042 : 0.1) / lv
    for (let v = (row % 2) * gapV * 0.5; v <= 1.0; v += gapV * rng.span(0.7, 1.3)) {
      const uu = u + rng.span(-0.012, 0.012),
        p = loft.at(uu, v),
        n = loft.at(uu, v, 'n'),
        { c, kind } = coat(p, n, rnd),
        tone = rng.span(0.86, 1.12),
        seed = rnd() * 60
      const col: RGB = [c[0] * tone, c[1] * tone, c[2] * tone],
        droop = kind === 'mantle' ? 0.05 : 0.22 * sin(v * PI) + rng.span(-0.12, 0.12)
      if (kind === 'mantle') {
        // 背: 黒い筋の入った茶色の羽
        if (rnd() < 0.62) continue
        const dark = noise(v * 30, u * 4 + 7) > 0.47 ? 1 : 0.1,
          W = rng.span(0.42, 0.56),
          L = rng.span(0.72, 0.95),
          web = rnd() < 0.5 ? -1 : 1
        feather(uu, v, L, W, droop + rng.span(-0.08, 0.08), (t, e) => {
          const edge = sqrt(max(0, 1 - ((t - 0.45) / 0.55) ** 2)),
            rag = noise(e * 5 + seed, t * 2.5) * 0.22,
            a = step(0, 0.16, edge * (1 - rag * t) - abs(e)),
            st = step(0.46, 0.18, abs(e - 0.08 * web)) * step(1.08, 0.92, t) * dark,
            f = noise(e * 9 + seed, t * 3)
          let q = blend(col, BLACK, st * 0.94)
          q = blend(q, PALE, step(0.62, 0.95, e * web) * 0.42 * step(0.2, 0.6, t))
          return {
            c: blend(q, [q[0] * 0.6, q[1] * 0.6, q[2] * 0.6], f * 0.42 + step(0.35, 0, t) * 0.45),
            a,
            h: 0.35 + 0.65 * t - abs(e) * 0.2,
          }
        })
      } else {
        const hair = kind === 'hair',
          L = hair ? rng.span(0.16, 0.26) : rng.span(0.42, 0.72),
          W = hair ? rng.span(0.035, 0.06) : rng.span(0.06, 0.13)
        feather(uu, v, L, W, droop, (t, e) => ({
          c: blend(col, [col[0] * 0.55, col[1] * 0.55, col[2] * 0.52], step(0.5, 0, t) * (hair ? 0.7 : 0.42) + abs(e) * 0.12),
          a: step(1, 0.45, abs(e)) * step(1, 0.7, t + abs(e) * 0.25) * step(0, 0.1, t),
          h: t * (hair ? 0.38 : 0.5) + (1 - abs(e)) * 0.12,
        }))
      }
    }
    u -= (head > 0.5 ? 0.055 : 0.105) / lu
  }

  // 翼と尾の羽: 1 枚ずつの型紙
  const tile = (k: number, look: (t: number, e: number, f: number) => { c: RGB; w: number; end?: number }) => {
    const seed = k * 17.3,
      cut = Array.from({ length: 5 }, () => [rng.span(0.25, 0.95), rnd() < 0.5 ? -1 : 1, rng.span(0.008, 0.02), rng.span(0.15, 0.6)])
    for (let y = 0; y < 256; y++)
      for (let x = 0; x < 64; x++) {
        const t = (y - 3) / 249,
          e = (x - 32) / 28,
          bar = noise(abs(e) * 4 + t * 34 + seed, seed) * 0.5 + noise(abs(e) * 9 + t * 90, seed + 9) * 0.5,
          s = look(clamp(t, 0, 1), e, bar),
          end = s.end ?? 0.16
        // 先は丸く、縁はところどころ羽枝が割れる
        let w = s.w * (t > 1 - end ? sqrt(max(0, 1 - ((t - 1 + end) / end) ** 2)) : 1) * (t < 0.06 ? 0.4 + t * 10 : 1)
        for (const [c0, sd, wd, dp] of cut)
          if (e * sd > 0) {
            const q = abs(t - c0 - abs(e) * 0.1)
            if (q < wd * abs(e)) w = min(w, 1 - dp * step(wd, 0, q))
          }
        const a = step(0, 0.1, w - abs(e) + 0.05 + (bar - 0.5) * 0.06),
          shaft = step(0.075, 0.02, abs(e)),
          i = (512 + y) * SIZE + k * 64 + x,
          tone = 0.86 + bar * 0.28
        let c: RGB = [s.c[0] * tone, s.c[1] * tone, s.c[2] * tone]
        c = blend(c, blend(c, BLACK, 0.55), shaft * 0.7)
        for (let q = 0; q < 3; q++) C[i * 3 + q] = c[q]
        A[i] = a
        H[i] = 0.5 - e * e * 0.3 + shaft * 0.14 + bar * 0.1
        R[i] = 0.56
        O[i] = lerp(0.55, 1, step(0, 0.35, t))
      }
  }
  tile(0, (t, e, f) => ({
    c: blend(blend(CHESTNUT, CAP_DARK, step(0.55, 0.1, t) * 0.9 + f * 0.35), BUFF, step(0.72, 1, max(t, abs(e) * 0.9 + 0.05)) * 0.35),
    w: 0.92,
    end: 0.55,
  }))
  tile(1, (t, e, f) => ({
    c: t > 0.74 - abs(e) * 0.12 + f * 0.06 ? blend(WHITE, PALE, 0.3) : blend(BLACK, CAP_DARK, 0.25 + 0.5 * step(0.5, 0.95, abs(e))),
    w: 0.94,
    end: 0.42,
  }))
  for (const k of [2, 3])
    tile(k, (t, e, f) => {
      const c = blend(DARK, blend(CHESTNUT, BUFF, 0.35), step(0.28, 0.62, abs(e) + f * 0.12 + (k === 3 ? 0.08 : 0)))
      return { c: blend(c, blend(WHITE, PALE, 0.45), step(0.86, 0.93, t + f * 0.03)), w: 0.92, end: 0.24 }
    })
  for (const k of [4, 5])
    tile(k, (t, e, f) => {
      const c = blend(BLACK, DARK, 0.4 + f * 0.3),
        edge = step(0.36, 0.66, max(abs(e) + (k === 5 ? 0.06 : 0), (t - 0.62) * 2.1) + f * 0.1)
      return { c: blend(c, blend(blend(CHESTNUT, BUFF, 0.45), PALE, step(0.72, 1, t) * 0.55), edge), w: 0.95, end: 0.34 }
    })
  for (const k of [6, 7, 8])
    tile(k, (t, e, f) => ({
      c: blend(
        blend(DARK, [0.31, 0.25, 0.2], f * 0.5),
        blend(CHESTNUT, BUFF, 0.3 + 0.3 * t),
        step(0.42, 0.62, e + (k - 7) * 0.05 + f * 0.06),
      ),
      w: 0.9,
      end: 0.12,
    }))
  for (const k of [9, 10, 11])
    tile(k, (t, e, f) => ({
      c: blend(blend(DARK, [0.3, 0.25, 0.21], f * 0.6), blend(BUFF, PALE, 0.4), step(0.6, 0.78, e + step(0.36, 0.28, t) * 0.18) * 0.85),
      w: lerp(0.92, 0.62, step(0.45, 0.9, t)),
      end: 0.14,
    }))
  for (const k of [12, 13])
    tile(k, (_t, e, f) => ({ c: blend([0.215, 0.172, 0.138], BUFF, step(0.72, 1, abs(e)) * 0.5 + f * 0.08), w: 0.9, end: 0.1 }))
  tile(14, (t, e, f) => ({
    c: blend(blend(MANTLE, CHESTNUT, 0.35), BLACK, step(0.46, 0.2, abs(e + 0.1)) * step(1, 0.8, t) * 0.92 + f * 0.1),
    w: 0.94,
    end: 0.5,
  }))
  tile(15, (t, _e, f) => ({ c: blend(GREY, PALE, 0.35 + f * 0.3 + 0.2 * t), w: 0.93, end: 0.4 }))

  // くちばし・足・目など
  const plain = (k: number, look: (a: number, b: number, f: number) => { c: RGB; r: number; h?: number }) => {
    for (let y = 768; y < 1024; y++)
      for (let x = 0; x < 128; x++) {
        const a = (x - 4) / 119,
          b = (y - 772) / 247,
          i = y * SIZE + k * 128 + x,
          s = look(a, b, noise(a * 14 + k * 9, b * 20))
        for (let q = 0; q < 3; q++) C[i * 3 + q] = s.c[q]
        A[i] = 1
        R[i] = s.r
        H[i] = s.h ?? 0.5
      }
  }
  plain(0, (_a, b, f) => ({
    c: blend(blend(hex(0x2b2826), hex(0x5a4a38), step(0.25, 0, b) * 0.75), hex(0x46423e), f * 0.35),
    r: 0.36 + f * 0.12,
    h: 0.5 + f * 0.05,
  }))
  plain(1, (a, b, f) => {
    const s = abs(((b * 22 + (a > 0.5 ? 0.5 : 0)) % 1) - 0.5) * 2
    return { c: blend(hex(0xa9805f), hex(0x7a5a43), f * 0.6 + step(0.75, 1, s) * 0.5), r: 0.5, h: 0.6 - step(0.7, 1, s) * 0.4 }
  })
  plain(2, () => ({ c: [0.075, 0.05, 0.04], r: 0.04 }))
  plain(3, (_a, _b, f) => ({ c: blend(hex(0x14110f), hex(0x3a332d), f * 0.4), r: 0.55 }))
  plain(4, (_a, _b, f) => ({ c: blend(CHESTNUT, MANTLE, f), r: 0.65 }))
  plain(5, () => ({ c: hex(0x0c0a09), r: 0.6 }))

  // 高さから、向きと陰を作る
  const color = new Uint8Array(N * 4),
    detail = new Uint8Array(N * 4)
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const i = y * SIZE + x,
        at = (a: number, b: number) => H[min(SIZE - 1, max(0, y + b)) * SIZE + min(SIZE - 1, max(0, x + a))]
      const nx = clamp((at(-1, 0) - at(1, 0)) * 1.35, -0.85, 0.85),
        ny = clamp((at(0, -1) - at(0, 1)) * 1.35, -0.85, 0.85)
      let occ = O[i]
      if (y < 512) {
        const q = (at(-3, 0) + at(3, 0) + at(0, -3) + at(0, 3) + at(-6, 0) + at(-2, -2) + at(-2, 2)) / 7 - H[i]
        occ = clamp(1 - max(q, 0) * 1.5, 0.45, 1)
      }
      for (let k = 0; k < 3; k++) color[i * 4 + k] = clamp(C[i * 3 + k], 0, 1) * 255
      color[i * 4 + 3] = A[i] * 255
      detail[i * 4] = nx * 127 + 128
      detail[i * 4 + 1] = ny * 127 + 128
      detail[i * 4 + 2] = R[i] * 255
      detail[i * 4 + 3] = occ * 255
    }
  // 透けた所にも縁の色を広げる（縮めた絵で縁が黒ずまないように）
  for (let k = 0; k < 16; k++)
    for (let y = 512; y < 768; y++) {
      let l = -1,
        r = -1
      for (let x = 0; x < 64; x++)
        if (color[(y * SIZE + k * 64 + x) * 4 + 3] > 150) {
          if (l < 0) l = x
          r = x
        }
      if (l < 0) continue
      for (let x = 0; x < 64; x++)
        if (x < l || x > r) {
          const s = (y * SIZE + k * 64 + (x < l ? min(l + 1, r) : max(r - 1, l))) * 4,
            d = (y * SIZE + k * 64 + x) * 4
          for (let q = 0; q < 3; q++) color[d + q] = color[s + q]
        }
    }
  return { color, detail }
}
