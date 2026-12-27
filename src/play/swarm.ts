import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import type { N } from '../render/shading'
import { movingDepth } from '../render/shadowmap'
import type { Town } from '../render/world'

const { attribute, dot, positionGeometry, normalGeometry, varying, vec3, vec4 } = TSL as unknown as Record<string, N>

/** 1 個につき、今と 1 コマ前の行列（3 行ずつ）。 */
const SLOT = 24
const ROWS = ['iX', 'iY', 'iZ', 'oX', 'oY', 'oZ'] as const
const at = (from: number, v: N, w: number): N => vec3(...ROWS.slice(from, from + 3).map((k) => dot(attribute(k, 'vec4'), vec4(v, w))))
/** 物の座標での点（今と 1 コマ前）を、世界での位置に直す。Swarm で描く物の材質が使う。 */
export const swarmPose = (now: N, before: N): { now: N; before: N } => ({ now: at(0, now, 1), before: at(3, before, 1) })
/** 世界での位置と、1 コマ前の位置、向き。 */
export const { now: swarmNow, before: swarmBefore } = swarmPose(positionGeometry, positionGeometry),
  swarmNormal: N = varying(at(0, normalGeometry, 0))
/** 物の座標での向き v を、世界での向きに直す（長さは、物の大きさの倍率が掛かる）。 */
export const swarmTurn = (v: N): N => at(0, v, 0)

/** 同じ形の、動く物の集まり。まとめて 1 回で描く。1 つもなければ描かない。 */
export class Swarm {
  readonly mesh: THREE.Mesh
  private readonly cast: THREE.Mesh
  private readonly data: THREE.InstancedInterleavedBuffer
  private readonly dark: THREE.InstancedInterleavedBuffer
  /** 止まっていて、影の地図に描いてよい物。 */
  private still: THREE.Matrix4[] = []

  /** 物の集まり。3 m の升目ごとに 1 つの球にまとめてある。 */
  private spots: THREE.Sphere[] = []

  /** 形の差し渡しと、これより遠くでは描かない距離（m）。町の小物（world.ts の end）と同じ、小さい物ほど近い決まり。 */
  private readonly size: number
  private far = 0

  constructor(
    private readonly town: Town,
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    room: number,
  ) {
    const make = (m: THREE.Material): [THREE.Mesh, THREE.InstancedInterleavedBuffer] => {
      const g = new THREE.InstancedBufferGeometry(),
        d = new THREE.InstancedInterleavedBuffer(new Float32Array(room * SLOT), SLOT).setUsage(THREE.DynamicDrawUsage)
      for (const k of ['position', 'normal', 'uv']) g.setAttribute(k, geometry.getAttribute(k))
      g.setIndex(geometry.index)
      ROWS.forEach((k, i) => g.setAttribute(k, new THREE.InterleavedBufferAttribute(d, 4, i * 4)))
      g.instanceCount = 0
      const o = new THREE.Mesh(g, m)
      o.frustumCulled = o.matrixAutoUpdate = o.visible = false
      o.renderOrder = 5
      return [o, d]
    }
    this.size = new THREE.Box3()
      .setFromBufferAttribute(geometry.getAttribute('position') as THREE.BufferAttribute)
      .getSize(new THREE.Vector3())
      .length()
    ;[this.mesh, this.data] = make(material)
    this.mesh.userData.later = true
    ;[this.cast, this.dark] = make(movingDepth(swarmNow))
    town.shadow.scene.add(this.cast)
    town.shadow.addSet({ select: () => this.fill(this.cast, this.dark, this.still) })
  }

  /** moving は、前のコマも同じ番号にいて、動いている物か。省くと、すべて動いているとみなす。 */
  private fill(
    mesh: THREE.Mesh,
    { array }: THREE.InstancedInterleavedBuffer,
    list: THREE.Matrix4[],
    moving: (i: number) => boolean = () => true,
  ): void {
    const A = array as Float32Array,
      g = mesh.geometry as THREE.InstancedBufferGeometry,
      was = g.instanceCount
    list.forEach(({ elements: e }, i) => {
      const o = i * SLOT,
        same = i < was && moving(i)
      if (same) A.copyWithin(o + 12, o, o + 12)
      for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) A[o + r * 4 + c] = e[c * 4 + r]
      if (!same) A.copyWithin(o + 12, o, o + 12)
    })
    ;(g.getAttribute('iX') as THREE.InterleavedBufferAttribute).data.needsUpdate = true
    g.instanceCount = list.length
    mesh.visible = list.length > 0
  }

  /** all は描く物の行列、still はそのうち止まっている物。並びの番号が入れ替わるときは、moving で、前のコマから続けて動いている物を知らせる。 */
  show(all: THREE.Matrix4[], still: THREE.Matrix4[], moving?: (i: number) => boolean): void {
    this.still = still
    this.fill(this.mesh, this.data, all, moving)
    if (all.length) this.mesh.userData.later = false
    const size = this.size * (all[0]?.getMaxScaleOnAxis() ?? 0)
    this.far = size < 0.16 ? 15 : size < 0.42 ? 24 : 38
    const spots = new Map<string, THREE.Box3>()
    for (const m of all) {
      const p = new THREE.Vector3().setFromMatrixPosition(m),
        k = `${Math.round(p.x / 3)} ${Math.round(p.y / 3)} ${Math.round(p.z / 3)}`
      spots.set(k, (spots.get(k) ?? new THREE.Box3()).expandByPoint(p))
    }
    this.spots = [...spots.values()].map((b) => {
      const s = b.getBoundingSphere(new THREE.Sphere())
      s.radius += size
      return s
    })
  }

  /** p から r（m）より近くに、描く物の集まりがあるか。 */
  near(p: THREE.Vector3, r: number): boolean {
    return this.spots.some((s) => s.distanceToPoint(p) < r)
  }

  /** 毎フレーム呼ぶ。遠すぎるか、画面の外か、塀や家にすっかり隠れていれば描かない。 */
  cull(eye: THREE.Vector3, frustum: THREE.Frustum): void {
    this.mesh.visible = this.spots.some((s) => s.distanceToPoint(eye) < this.far && frustum.intersectsSphere(s) && this.town.sees(s.center))
  }
}
