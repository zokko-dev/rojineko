import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import type { N, Shading } from '../render/shading'

const {
  Discard,
  Fn,
  attribute,
  cameraPosition,
  cameraViewMatrix,
  clamp,
  exp,
  length,
  positionGeometry,
  smoothstep,
  varying,
  vec2,
  vec3,
  vec4,
} = TSL as unknown as Record<string, N>

/** 同時に漂える、ほこりの塊の数。 */
const ROOM = 24,
  SLOT = 12
/** 消えるまでの秒数。 */
const LIFE = 0.85

interface Puff {
  pos: THREE.Vector3
  vel: THREE.Vector3
  age: number
  size: number
  seed: number
  color: [number, number, number]
  thick: number
}

/** 叩いた所から舞う、薄いほこり。1 秒もしないで消える。1 つもなければ描かない。 */
export class Dust {
  readonly mesh: THREE.Mesh
  private readonly list: Puff[] = []
  private readonly geo = new THREE.InstancedBufferGeometry()
  private readonly data = new THREE.InstancedInterleavedBuffer(new Float32Array(ROOM * SLOT), SLOT).setUsage(THREE.DynamicDrawUsage)

  constructor(S: Shading) {
    this.geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3))
    this.geo.setIndex([0, 1, 2, 0, 2, 3])
    ;['iAt', 'iLook', 'iTone'].forEach((k, i) => this.geo.setAttribute(k, new THREE.InterleavedBufferAttribute(this.data, 4, i * 4)))
    this.geo.instanceCount = 0
    const at = attribute('iAt', 'vec4'),
      look = varying(attribute('iLook', 'vec4')),
      tone = varying(attribute('iTone', 'vec4')),
      p = positionGeometry.xy,
      // いつもカメラを向く四角
      right = vec3(cameraViewMatrix.element(0).x, cameraViewMatrix.element(1).x, cameraViewMatrix.element(2).x),
      up = vec3(cameraViewMatrix.element(0).y, cameraViewMatrix.element(1).y, cameraViewMatrix.element(2).y),
      world = at.xyz.add(right.mul(p.x.mul(at.w))).add(up.mul(p.y.mul(at.w))),
      q = varying(p),
      m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false })
    m.name = 'dust'
    m.positionNode = S.place(world)
    const W = varying(world),
      // もやの濃さ。まん中が濃く、模様でむらを付ける
      wisp = S.noise(vec2(q.x.mul(0.16).add(look.x), q.y.mul(0.16).add(look.x.mul(1.7)))),
      cloud = exp(length(q).mul(length(q)).mul(-3.2)).mul(smoothstep(0.25, 0.75, wisp.x.mul(0.65).add(wisp.y.mul(0.35)))),
      light = S.probe(W, vec3(0, 1, 0)).add(S.sunE.mul(S.sunVisible(W, vec3(0, 1, 0), 1, 0)).mul(0.13))
    // 目のすぐ前のもやは、画面をふさがないよう薄くする
    const open = smoothstep(0.12, 0.6, length(W.sub(cameraPosition)))
    m.colorNode = Fn(() => {
      const thick = clamp(cloud.mul(look.y), 0, 1)
        .mul(smoothstep(1, 0.86, length(q)))
        .mul(open)
        .toVar()
      // 見えないほど薄い所は捨てる。残すと、奥の動いている毛のぼけが、もやの四角い縁で切れて見える
      Discard(thick.lessThan(0.02))
      return vec4(tone.xyz.mul(light), thick)
    })()
    this.mesh = new THREE.Mesh(this.geo, m)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 8
    this.mesh.userData.later = true
    this.mesh.visible = false
  }

  /** at から normal の向きへ、size（m）ほどのほこりを立てる。 */
  puff(at: THREE.Vector3, normal: THREE.Vector3, size: number, color: [number, number, number], thick: number): void {
    const r = () => Math.random() - 0.5
    for (let i = 0; i < 4; i++) {
      if (this.list.length >= ROOM) this.list.shift()
      this.list.push({
        pos: at.clone().addScaledVector(normal, 0.012 + 0.01 * i),
        vel: normal
          .clone()
          .multiplyScalar(0.16 + 0.2 * Math.random())
          .add(new THREE.Vector3(r() * 0.3, r() * 0.18 + 0.05, r() * 0.3)),
        age: 0,
        size: size * (0.55 + 0.6 * Math.random()),
        seed: Math.random() * 9,
        color,
        thick,
      })
    }
  }

  update(dt: number): void {
    if (!this.list.length && !this.geo.instanceCount) return
    for (let i = this.list.length - 1; i >= 0; i--) {
      const s = this.list[i]
      s.age += dt / LIFE
      s.pos.addScaledVector(s.vel, dt)
      s.vel.multiplyScalar(Math.exp(-3.4 * dt))
      if (s.age >= 1) this.list.splice(i, 1)
    }
    const A = this.data.array as Float32Array
    this.list.forEach((s, i) => {
      const grow = s.size * (0.4 + 0.9 * Math.sqrt(s.age))
      A.set(
        [s.pos.x, s.pos.y, s.pos.z, grow, s.seed, s.thick * Math.min(1, s.age * 12) * (1 - s.age) ** 1.7, 0, 0, ...s.color, 1],
        i * SLOT,
      )
    })
    this.data.needsUpdate = true
    this.geo.instanceCount = this.list.length
    this.mesh.visible = this.list.length > 0
  }
}
