import * as THREE from 'three/webgpu'
import { lcg, soft } from './noise'

/** 粒の画像の一辺（画素）と、実寸（m）。1 画素が 0.2 mm で、猫が顔を寄せたときの画面の 1 画素とほぼ同じ。 */
const SIDE = 512
export const GRAIN_SIZE = 0.1024

/**
 * 近づいたときに見える、石の結晶や砂の粒。写真の素材（1 画素 0.8〜2.5 mm）より細かい所だけを受け持つ。
 * 起動時に計算で作るので、配布の容量は増えない。上下左右がつながる。
 * RG は凹凸の向き、B は結晶の明るさ、A は砂の明るさ。どれも平均がちょうど 0.5 なので、遠くでは縮小画像が平らになって自然に消える。
 */
export function grainTexture(): THREE.DataTexture {
  const rnd = lcg(20261226),
    n = SIDE * SIDE
  /** つながる格子の乱数を、なめらかに補った模様。cell は 1 ますの画素数。 */
  const cloud = (cell: number): Float32Array => {
    const g = SIDE / cell,
      v = Float32Array.from({ length: g * g }, rnd),
      out = new Float32Array(n)
    for (let y = 0; y < SIDE; y++) for (let x = 0; x < SIDE; x++) out[y * SIDE + x] = soft(v, g, x / cell, y / cell)
    return out
  }
  /** 割れた粒の集まり。粒ごとに明るさが違い、境目は少し沈む。 */
  const shards = (cell: number): [Float32Array, Float32Array] => {
    const g = SIDE / cell,
      px = Float32Array.from({ length: g * g }, rnd),
      py = Float32Array.from({ length: g * g }, rnd),
      tone = Float32Array.from({ length: g * g }, rnd),
      lum = new Float32Array(n),
      dip = new Float32Array(n)
    for (let y = 0; y < SIDE; y++)
      for (let x = 0; x < SIDE; x++) {
        const cx = Math.floor(x / cell),
          cy = Math.floor(y / cell)
        let d1 = 9,
          d2 = 9,
          t = 0
        for (let j = -1; j <= 1; j++)
          for (let i = -1; i <= 1; i++) {
            const k = ((cy + j + g) % g) * g + ((cx + i + g) % g),
              dx = cx + i + px[k] - x / cell,
              dy = cy + j + py[k] - y / cell,
              d = dx * dx + dy * dy
            if (d < d1) {
              d2 = d1
              d1 = d
              t = tone[k]
            } else if (d < d2) d2 = d
          }
        const k = y * SIDE + x
        lum[k] = t
        dip[k] = Math.min(1, (Math.sqrt(d2) - Math.sqrt(d1)) * 3.2)
      }
    return [lum, dip]
  }
  const [l1, e1] = shards(8),
    [l2, e2] = shards(4),
    n2 = cloud(2),
    n4 = cloud(4),
    h = new Float32Array(n),
    crystal = new Float32Array(n),
    sand = new Float32Array(n)
  for (let k = 0; k < n; k++) {
    crystal[k] = (0.45 + l1[k] * 0.62 + l2[k] * 0.42) * (0.72 + 0.28 * e1[k]) * (0.86 + 0.14 * e2[k])
    sand[k] = 0.62 + n2[k] * 0.42 + n4[k] * 0.36 - (l2[k] > 0.93 ? 0.3 : 0)
    h[k] = e1[k] * 0.55 + l1[k] * 0.5 + e2[k] * 0.3 + n2[k] * 0.35
  }
  const d = new Uint8Array(n * 4),
    mean = (a: Float32Array) => a.reduce((x, y) => x + y, 0) / n,
    mc = mean(crystal),
    ms = mean(sand),
    q = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)))
  for (let y = 0; y < SIDE; y++)
    for (let x = 0; x < SIDE; x++) {
      const k = y * SIDE + x,
        dx = h[y * SIDE + ((x + 1) % SIDE)] - h[y * SIDE + ((x + SIDE - 1) % SIDE)],
        dy = h[((y + 1) % SIDE) * SIDE + x] - h[((y + SIDE - 1) % SIDE) * SIDE + x]
      d[k * 4] = q(0.5 - dx * 0.45)
      d[k * 4 + 1] = q(0.5 - dy * 0.45)
      d[k * 4 + 2] = q(crystal[k] / mc / 2)
      d[k * 4 + 3] = q(sand[k] / ms / 2)
    }
  const t = new THREE.DataTexture(d, SIDE, SIDE)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.magFilter = THREE.LinearFilter
  t.minFilter = THREE.LinearMipmapLinearFilter
  t.generateMipmaps = true
  t.colorSpace = THREE.NoColorSpace
  t.needsUpdate = true
  return t
}
