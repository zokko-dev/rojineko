import * as THREE from 'three/webgpu'
import { ease } from '../core/math'

/** 模様づくりに使う乱数（0 以上 1 未満）。種が同じなら、いつも同じ並びになる。 */
export function lcg(seed: number): () => number {
  let s = seed
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

/** f×f の格子に置いた値 g を、なめらかに補って読む。u・v は格子の上の位置（0 以上 f 未満）。上下左右の端はつながる。 */
export function soft(g: Float32Array, f: number, u: number, v: number): number {
  const i = Math.floor(u),
    j = Math.floor(v),
    p = ease(u - i),
    q = ease(v - j)
  const i1 = (i + 1) % f,
    row = j * f,
    next = ((j + 1) % f) * f
  return (g[row + i] * (1 - p) + g[row + i1] * p) * (1 - q) + (g[next + i] * (1 - p) + g[next + i1] * p) * q
}

/** 継ぎ目のない雑音を 4 種類、RGBA に 1 つずつ入れた画像。 */
export function noiseTexture(): THREE.DataTexture {
  const n = 256,
    d = new Uint8Array(n * n * 4),
    rnd = lcg(1234567)
  for (let c = 0; c < 4; c++) {
    const v = new Float32Array(n * n)
    for (let o = 0; o < 5; o++) {
      const f = 4 << o,
        g = Float32Array.from({ length: f * f }, rnd)
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) v[y * n + x] += soft(g, f, (x / n) * f, (y / n) * f) / 2 ** o
    }
    const lo = v.reduce((a, b) => Math.min(a, b), 9),
      hi = v.reduce((a, b) => Math.max(a, b), -9)
    v.forEach((x, i) => {
      d[i * 4 + c] = (255 * (x - lo)) / (hi - lo)
    })
  }
  const t = new THREE.DataTexture(d, n, n, THREE.RGBAFormat)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.minFilter = THREE.LinearMipmapLinearFilter
  t.magFilter = THREE.LinearFilter
  t.generateMipmaps = true
  t.needsUpdate = true
  return t
}
