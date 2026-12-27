import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import type { N, Shading } from '../render/shading'
import type { Stuff } from './body'
import type { ShadowPart } from './potted'
import { solid } from './solid'
import { corners, type Toppling } from './topple'

const { attribute, mix, normalWorldGeometry, normalize, uniform, vec3 } = TSL as unknown as Record<string, N>

/** 自転車。はたくとベルが鳴って揺れ、続けるか、勢いよくぶつかると倒れて、隣の自転車も倒す。 */
export const BIKE: Stuff = { mass: 9, friction: 0.55, bounce: 0.08, roll: 2.4, tag: 'bike', kick: 5.2 }

/** 町とは別に書き出した形（world.ts の spare）を塗る。車体の色は、物ごとの userData.paint。 */
export function painted(S: Shading): THREE.Material {
  const c = attribute('color', 'vec4'),
    kind = S.uv0,
    n = normalize(normalWorldGeometry),
    paint = uniform(new THREE.Color()).onObjectUpdate(({ object }: { object: THREE.Object3D }) => object.userData.paint as THREE.Color)
  return solid(
    'bike',
    S.shade({ albedo: c.xyz.mul(c.xyz).mul(mix(vec3(1), paint, kind.y)), rough: c.w, metal: kind.x, normal: n, geo: n, bias: 1.6 }),
  )
}

/** 自転車 1 台の作り。原点は地面、+x が前。 */
export function bicycle(geometry: THREE.BufferGeometry, material: THREE.Material): Toppling {
  const offset = new THREE.Vector3(0.02, 0.5, 0),
    local = new THREE.Matrix4().makeTranslation(-offset.x, -offset.y, -offset.z),
    part = (x: number, y: number, a: [number, number, number]): ShadowPart => ({
      shape: { kind: 'box', x: a[0], y: a[1], z: a[2] },
      at: new THREE.Vector3(x, y - offset.y, 0).sub(new THREE.Vector3(offset.x, 0, 0)),
      reach: Math.hypot(...a),
      dark: 0.55,
    })
  return {
    shape: { kind: 'box', x: 0.82, y: 0.46, z: 0.07, pts: corners([geometry], local) },
    parts: [{ geometry, material, local }],
    // 車輪 2 つと、車体、かご
    shadow: [
      part(-0.54, 0.34, [0.3, 0.3, 0.03]),
      part(0.54, 0.34, [0.3, 0.3, 0.03]),
      part(0, 0.6, [0.4, 0.14, 0.03]),
      part(0.64, 0.84, [0.16, 0.13, 0.16]),
    ],
    offset,
    tall: 1,
    wide: 0.3,
  }
}
