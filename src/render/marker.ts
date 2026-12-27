import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import type { Leap } from '../core/leap'
import { approach } from '../core/math'
import type { N } from './shading'

const { float, length, max, smoothstep, uniform, uv, vec2, vec4 } = TSL as unknown as Record<string, N>

/** 跳び移れる場所の印。肉球の形で、うっすら光るだけにする。 */
export class Marker {
  readonly mesh: THREE.Mesh
  private readonly alpha = uniform(0)
  private readonly at = new THREE.Vector3()

  constructor() {
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, depthTest: false }),
      q = uv().sub(0.5).mul(2)
    const dot = (x: number, y: number, rx: number, ry: number) => smoothstep(1.12, 0.86, length(q.sub(vec2(x, y)).div(vec2(rx, ry))))
    const shape = max(
      max(dot(0, -0.28, 0.42, 0.34), dot(-0.56, 0.12, 0.17, 0.23)),
      max(max(dot(-0.2, 0.44, 0.17, 0.25), dot(0.2, 0.44, 0.17, 0.25)), dot(0.56, 0.12, 0.17, 0.23)),
    )
    m.colorNode = vec4(1.5, 1.38, 1.12, shape.mul(this.alpha).mul(float(0.62)))
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.15, 0.15).rotateX(-Math.PI / 2), m)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 5
  }

  update(dt: number, aim: Leap | null, from: THREE.Vector3): void {
    const show = aim !== null
    this.alpha.value = approach(this.alpha.value, show ? 1 : 0, show ? 9 : 16, dt)
    this.mesh.visible = this.alpha.value > 0.01
    if (!aim) return
    if (this.at.distanceTo(aim.target) > 0.8) this.alpha.value *= 0.4
    this.at.lerp(aim.target, this.alpha.value < 0.3 ? 1 : 1 - Math.exp(-dt * 24))
    // 上の縁を見上げているときは、面に貼ると見えないので、手前へ起こして見せる
    const eye = from.clone().setY(from.y + 0.25),
      to = new THREE.Vector3().subVectors(eye, this.at).normalize(),
      face = THREE.MathUtils.clamp(1 - to.dot(aim.normal) * 3.2, 0, 1),
      n = aim.normal
        .clone()
        .lerp(to, 0.85 * face)
        .normalize()
    const up = new THREE.Vector3()
        .subVectors(this.at, eye)
        .setY(0)
        .normalize()
        .lerp(new THREE.Vector3(0, 1, 0), face),
      x = new THREE.Vector3().crossVectors(up, n).normalize()
    this.mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, n, x.clone().cross(n)))
    this.mesh.position.copy(this.at).addScaledVector(aim.normal, 0.035 + 0.05 * face)
    this.mesh.scale.setScalar(Math.min(2.1, 0.8 + from.distanceTo(this.at) * 0.22))
  }
}
