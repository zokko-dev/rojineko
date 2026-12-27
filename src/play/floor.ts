import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import type { N } from '../render/shading'
import type { Town } from '../render/world'

const { vec2 } = TSL as unknown as Record<string, N>

/** 面の上の位置（世界の座標）から、画像の座標を求める式。baked は焼いた光、uv は材質の絵（m）。 */
export interface Face {
  baked: (p: N) => N
  uv: (p: N) => N
  /** 頂点の色。r が明るさのむら、g が隙間の暗さ、a が色見本（WorldInfo.palette）の行。 */
  tint: [r: number, g: number, b: number, row: number]
}

/**
 * 町の平らな面に焼いた光や、材質の絵の位置を、面に重ねて描く物からも読むための式を作る。
 * material は面の材質の名前、at は面の上の 1 点、normal は面の向き。見つからなければ undefined（光の格子から読めばよい）。
 */
export function faceAt(town: Town, material: string, at: THREE.Vector3, normal: THREE.Vector3): Face | undefined {
  // 面の向きにいちばん近い軸を捨てて、残りの 2 つで位置を表す
  const n = [Math.abs(normal.x), Math.abs(normal.y), Math.abs(normal.z)],
    drop = n.indexOf(Math.max(...n)),
    [i, j] = [0, 1, 2].filter((k) => k !== drop),
    P = [0, 1, 2].map(() => new THREE.Vector3()),
    side = new THREE.Vector3(),
    flat = new THREE.Vector3()
  for (const o of town.scene.children) {
    if (!(o instanceof THREE.Mesh) || o.name.split('|')[0] !== material) continue
    const g = o.geometry as THREE.BufferGeometry,
      pos = g.getAttribute('position'),
      baked = g.getAttribute('uv1'),
      uv = g.getAttribute('uv'),
      tint = g.getAttribute('color')
    if (!baked || !uv || !tint || !g.index) continue
    for (let t = 0; t < g.index.count; t += 3) {
      const id = [0, 1, 2].map((k) => g.index!.getX(t + k))
      id.forEach((v, k) => P[k].fromBufferAttribute(pos, v).applyMatrix4(o.matrixWorld))
      const [a, b, c] = P,
        q = [a, b, c].map((v) => [v.getComponent(i), v.getComponent(j)])
      flat.subVectors(b, a).cross(side.subVectors(c, a))
      if (flat.lengthSq() < 1e-12 || flat.normalize().dot(normal) < 0.999 || Math.abs(side.subVectors(at, a).dot(normal)) > 0.006) continue
      // 三角形の中での位置の割合（重心座標）
      const d = (q[1][0] - q[0][0]) * (q[2][1] - q[0][1]) - (q[2][0] - q[0][0]) * (q[1][1] - q[0][1]),
        share = (x: number, y: number): [number, number] => [
          ((x - q[0][0]) * (q[2][1] - q[0][1]) - (q[2][0] - q[0][0]) * (y - q[0][1])) / d,
          ((q[1][0] - q[0][0]) * (y - q[0][1]) - (x - q[0][0]) * (q[1][1] - q[0][1])) / d,
        ],
        [x0, y0] = [at.getComponent(i), at.getComponent(j)],
        [u, v] = share(x0, y0)
      if (u < -1e-4 || v < -1e-4 || u + v > 1.0001) continue
      const map = (from: THREE.BufferAttribute | THREE.InterleavedBufferAttribute) => {
        const read = (x: number, y: number) => {
            const [s, r] = share(x, y),
              w = [1 - s - r, s, r]
            return [0, 1].map((k) => id.reduce((sum, v0, m) => sum + w[m] * (k ? from.getY(v0) : from.getX(v0)), 0))
          },
          o0 = read(x0, y0),
          ex = read(x0 + 1, y0).map((v0, k) => v0 - o0[k]),
          ey = read(x0, y0 + 1).map((v0, k) => v0 - o0[k]),
          axis = ['x', 'y', 'z']
        return (p: N) =>
          vec2(o0[0], o0[1])
            .add(vec2(ex[0], ex[1]).mul(p[axis[i]].sub(x0)))
            .add(vec2(ey[0], ey[1]).mul(p[axis[j]].sub(y0)))
      }
      return {
        baked: map(baked),
        uv: map(uv),
        tint: [tint.getX(id[0]), tint.getY(id[0]), tint.getZ(id[0]), Math.round(tint.getW(id[0]) * 255)],
      }
    }
  }
  return undefined
}
