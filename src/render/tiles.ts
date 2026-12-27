import * as THREE from 'three/webgpu'

/**
 * 桟瓦 1 枚。x は幅 1 に正規化（実寸は拡大で与える）、y は登る向き、z は高さ。pipeline/blender_scene.py の tile_shape と同じ形。
 * lod 0 = 目の前、1 = 十数 m 先、2 = もっと遠く。遠い形は、波の山と谷だけを残して面を減らす。
 */
export function tileGeometry(lod: 0 | 1 | 2 = 0): THREE.BufferGeometry {
  const f = (t: number) => (t < 0.72 ? -0.017 * Math.sin((Math.PI * t) / 0.72) : 0.029 * Math.sin((Math.PI * (t - 0.72)) / 0.28))
  const T =
      lod === 0
        ? Array.from({ length: 11 }, (_, i) => (1.08 * i) / 10)
        : lod === 1
          ? [0, 0.18, 0.36, 0.54, 0.72, 0.86, 1, 1.08]
          : [0, 0.36, 0.72, 0.86, 1.08],
    m = T.length - 1
  const near = [
      [0, 0.012, -1, 0, 0.35],
      [0, 0.03, -1, 0.25, 0.9],
      [0.005, 0.034, -0.35, 1, 1],
      [0.262, 0.01, 0, 1, 0.55],
    ],
    rows = lod === 0 ? near : lod === 1 ? [near[0], [0, 0.032, -0.6, 1, 0.95], near[3]] : [[0, 0.004, -0.9, 0.6, 0.6], near[3]]
  const pos: number[] = [],
    nor: number[] = [],
    ab: number[] = [],
    ao: number[] = [],
    idx: number[] = []
  const v = new THREE.Vector3()
  for (const [b, h, ny, nz, o] of rows)
    for (const t of T) {
      const g = (f(t + 1e-3) - f(t - 1e-3)) / 2e-3
      pos.push(t, b, f(t) + h)
      v.set(-g * nz, ny, nz).normalize() // 幅の拡大は法線の変換側で効く
      nor.push(v.x, v.y, v.z)
      ab.push(t, b)
      ao.push(o)
    }
  for (let r = 0; r < rows.length - 1; r++)
    for (let i = 0; i < m; i++) {
      const a = r * (m + 1) + i
      idx.push(a, a + 1, a + m + 2, a, a + m + 2, a + m + 1)
    }
  const G = new THREE.BufferGeometry()
  G.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  G.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  G.setAttribute('ab', new THREE.Float32BufferAttribute(ab, 2))
  G.setAttribute('ao', new THREE.Float32BufferAttribute(ao, 1))
  G.setIndex(idx)
  return G
}
