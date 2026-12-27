import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import type { N } from './shading'

const { Fn, attribute, positionGeometry, positionPrevious, normalGeometry, normalize, varying, vec3 } = TSL as unknown as Record<string, N>

export interface Placed {
  p: [number, number, number]
  r: number
  s: number
}
interface Part {
  mesh: THREE.Mesh
  geo: THREE.InstancedBufferGeometry
}

/** 置いた場所と向きを頂点で計算する式。小物の材質はすべてこれを使う。 */
const at: N = attribute('iAt', 'vec4'),
  turn: N = attribute('iTurn', 'vec3')
const spin = (v: N): N => vec3(v.x.mul(turn.x).add(v.z.mul(turn.y)), v.y, v.z.mul(turn.x).sub(v.x.mul(turn.y)))
export const herdSeed: N = varying(turn.z)
export const herdNormal: N = varying(normalize(spin(normalGeometry)))
/** 世界での位置。sway(世界の位置) を与えると、その分だけ揺らす。 */
export const herdPosition = (sway?: (p: N) => N): N =>
  Fn(() => {
    const p = spin(positionGeometry).mul(at.w).add(at.xyz).toVar()
    if (sway) p.addAssign(sway(p))
    positionPrevious.assign(p) // 前のコマも同じ所にあったとみなす（揺れの分まで「動いた」と数えると、葉がぼける）
    return p
  })()

/**
 * 同じ形の小物の集まり。毎フレーム、見える物だけを選んで並べ直し、まとめて描く。
 * 形ごとに 1 回の描画で済み、見えない物の頂点は計算しない。
 */
export class Herd {
  private readonly parts: Part[] = []
  /** 1 つにつき、位置と大きさ（iAt）、向きと乱数（iTurn）。全部の部品で共有する。 */
  private readonly places: THREE.InstancedBufferAttribute
  private readonly turns: THREE.InstancedBufferAttribute
  private readonly used: Int32Array
  private n = -1

  constructor(
    readonly list: Placed[],
    geos: { geo: THREE.BufferGeometry; mat: THREE.Material }[],
    parent: THREE.Object3D,
    name: string,
  ) {
    const c = list.length
    this.used = new Int32Array(c).fill(-1)
    this.places = new THREE.InstancedBufferAttribute(new Float32Array(c * 4), 4).setUsage(THREE.DynamicDrawUsage)
    this.turns = new THREE.InstancedBufferAttribute(new Float32Array(c * 3), 3).setUsage(THREE.DynamicDrawUsage)
    for (const { geo, mat } of geos) {
      const g = new THREE.InstancedBufferGeometry()
      for (const k of Object.keys(geo.attributes)) g.setAttribute(k, geo.attributes[k])
      g.setIndex(geo.index)
      g.setAttribute('iAt', this.places)
      g.setAttribute('iTurn', this.turns)
      g.instanceCount = 0
      const mesh = new THREE.Mesh(g, mat)
      mesh.name = name
      mesh.frustumCulled = false
      mesh.matrixAutoUpdate = false
      mesh.visible = false
      parent.add(mesh)
      this.parts.push({ mesh, geo: g })
    }
  }

  /** ids の n 個を見せる。前と同じなら何もしない。 */
  show(ids: Int32Array, n: number): void {
    let same = n === this.n
    for (let i = 0; same && i < n; i++) same = this.used[i] === ids[i]
    if (same) return
    this.n = n
    const { places, turns } = this,
      A = places.array as Float32Array,
      B = turns.array as Float32Array
    for (let i = 0; i < n; i++) {
      const id = (this.used[i] = ids[i]),
        e = this.list[id],
        s = Math.sin(e.p[0] * 12.9 + e.p[2] * 78.2) * 43758.5
      A[i * 4] = e.p[0]
      A[i * 4 + 1] = e.p[1]
      A[i * 4 + 2] = e.p[2]
      A[i * 4 + 3] = e.s
      B[i * 3] = Math.cos(e.r)
      B[i * 3 + 1] = Math.sin(e.r)
      B[i * 3 + 2] = Math.abs(s % 1)
    }
    if (n) {
      places.clearUpdateRanges()
      places.addUpdateRange(0, n * 4)
      places.needsUpdate = true
      turns.clearUpdateRanges()
      turns.addUpdateRange(0, n * 3)
      turns.needsUpdate = true
    }
    for (const q of this.parts) {
      q.geo.instanceCount = n
      q.mesh.visible = n > 0
    }
  }
}
