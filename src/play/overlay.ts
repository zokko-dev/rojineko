import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import type { N } from '../render/shading'

const {
  Fn,
  cameraPosition,
  cameraProjectionMatrixInverse,
  cameraViewMatrix,
  cameraWorldMatrix,
  cross,
  dot,
  getViewPosition,
  mrt,
  normalize,
  screenSize,
  screenUV,
  select,
  vec2,
  vec4,
  velocity,
  viewportDepthTexture,
} = TSL as unknown as Record<string, N>

/**
 * 町の面に重ねる模様（染みや爪あと）の、共通の下ごしらえ。画面の奥行きから下の面の位置を求めるので、どんな形の面にもなじむ。
 * 材質の色は (足す光, 下の色に掛ける倍率) の 4 つ組で書く。足す光にも同じ倍率が掛かるので、そのまま足したいときは、先に倍率で割っておく。
 */
export function overlay(name: string): {
  material: THREE.MeshBasicNodeMaterial
  /** 画面の uv の点に写っている、面の位置。 */
  seen: (uv: N) => N
  /** 画面のその点（o 画素ずらす）に写っている、面の位置。 */
  under: (o?: N) => N
  /** 位置 p の、面の向き。Fn の中で呼ぶ。 */
  facing: (p: N) => N
} {
  const depth = viewportDepthTexture(screenUV),
    seen = (q: N) => cameraWorldMatrix.mul(vec4(getViewPosition(q, depth.sample(q).x, cameraProjectionMatrixInverse), 1)).xyz,
    under = (o?: N) => seen(o ? screenUV.add(o.div(screenSize)) : screenUV),
    facing = (p: N) => {
      // 段差をまたがないよう、隣のうち近い側と比べる
      const near = (o: N) => {
          const a = under(o).sub(p).toVar(),
            b = p.sub(under(o.negate())).toVar()
          return select(dot(a, a).lessThan(dot(b, b)), a, b)
        },
        n = normalize(cross(near(vec2(0, 1)), near(vec2(1, 0)))).toVar()
      n.assign(select(dot(n, cameraPosition.sub(p)).lessThan(0), n.negate(), n))
      return n
    },
    m = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, transparent: true, depthTest: false, depthWrite: false })
  m.name = name
  // 下の色に α を掛け、光を足す
  m.blending = THREE.CustomBlending
  m.blendSrc = THREE.OneFactor
  m.blendDst = THREE.SrcAlphaFactor
  m.blendSrcAlpha = THREE.ZeroFactor
  m.blendDstAlpha = THREE.OneFactor
  m.premultipliedAlpha = true
  // 動きの向きには、箱ではなく、下の動かない面の動きを書く（shadow.ts と同じ）
  m.mrtNode = mrt({
    velocity: Fn(() => {
      const p = vec4(under(), 1).toVar(),
        a = velocity.currentProjectionMatrix.mul(cameraViewMatrix).mul(p),
        b = velocity.previousProjectionMatrix.mul(velocity.previousCameraViewMatrix).mul(p)
      return a.xy.div(a.w).sub(b.xy.div(b.w)).add(velocity.mul(0))
    })(),
  })
  return { material: m, seen, under, facing }
}
