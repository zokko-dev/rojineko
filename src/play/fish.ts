import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import type { N } from '../render/shading'
import type { Town } from '../render/world'
import { fishShape } from './fishshape'
import { fishSkin } from './fishskin'
import type { Catch, Snatch } from './snatch'
import { GRIP } from './snatch'
import { Swarm, swarmPose } from './swarm'

const { instanceIndex, positionGeometry, select, uniform, vec3 } = TSL as unknown as Record<string, N>

/** 細かい形で描く、目からの距離（m）と、種類ごとの数の上限。 */
const NEAR = 0.8,
  FINE = 6

/** 置いてあって、動かない。 */
const asleep = (c: Catch): boolean => c.state === 'shop' || (c.state === 'free' && c.body.asleep)

/** 魚を描く。台に並ぶ魚も、くわえられた魚も、同じ種類はまとめて 1 回で描く。目の前の数匹とくわえた魚だけは、細かい形にする。 */
export class Fishes {
  readonly group = new THREE.Group()
  private readonly kinds: { items: Catch[]; fine: Swarm; rough: Swarm }[] = []
  /** くわえた魚のしなりの、今と 1 コマ前。細かい形の並びの先頭が、くわえた魚になる。 */
  private readonly bend = { now: new THREE.Vector2(), before: new THREE.Vector2() }
  private sign = ''
  private still = new Set<Catch>()

  constructor(
    private readonly town: Town,
    private readonly snatch: Snatch,
  ) {
    const S = town.shading,
      // くわえた所から離れるほど、大きくしなる
      flex = (when: 'now' | 'before'): N => {
        const by = uniform(new THREE.Vector2()).onObjectUpdate(({ object }: { object: THREE.Object3D }) => object.userData.bend[when]),
          far = positionGeometry.x.sub(GRIP)
        return positionGeometry.add(
          vec3(0, by.x, by.y)
            .mul(far.mul(far))
            .mul(select(instanceIndex.equal(0), 1, 0)),
        )
      }
    for (const kind of new Set(snatch.list.map((c) => c.kind))) {
      const items = snatch.list.filter((c) => c.kind === kind),
        skin = fishSkin(S, kind, swarmPose(flex('now'), flex('before'))),
        fine = new Swarm(town, fishShape(kind, true), skin, FINE),
        rough = new Swarm(town, fishShape(kind, false), skin, items.length)
      fine.mesh.userData.bend = this.bend
      rough.mesh.userData.bend = { now: new THREE.Vector2(), before: new THREE.Vector2() }
      this.kinds.push({ items, fine, rough })
      this.group.add(fine.mesh, rough.mesh)
    }
    this.update(new THREE.Vector3(0, -99, 0), new THREE.Frustum())
    // 店は、始まる場所から遠い
    for (const { fine, rough } of this.kinds) fine.mesh.userData.later = rough.mesh.userData.later = true
  }

  /** eye はカメラの位置。 */
  update(eye: THREE.Vector3, frustum: THREE.Frustum): void {
    for (const { fine, rough } of this.kinds) {
      fine.cull(eye, frustum)
      rough.cull(eye, frustum)
    }
    // 店が遠く、くわえても落としてもいなければ、変わる所はない
    if (!this.snatch.dirty && !this.sign.includes('n') && !this.kinds.some(({ rough }) => rough.near(eye, NEAR))) return
    const { held, list, bend } = this.snatch,
      p = new THREE.Vector3(),
      near = new Set(list.filter((c) => c === held || c.middle(p).distanceToSquared(eye) < NEAR * NEAR)),
      // 描く形か、止まっているかが変わったら、送り直す
      sign = list.map((c) => (near.has(c) ? 'n' : '') + (asleep(c) ? 'z' : 'a')).join(' ')
    this.bend.before.copy(this.bend.now)
    this.bend.now.set(bend.x, bend.y)
    if (this.snatch.dirty || sign !== this.sign) this.send(near)
    this.sign = sign
  }

  /** 位置を送り直す。 */
  private send(near: Set<Catch>): void {
    const { held, list } = this.snatch,
      put = (swarm: Swarm, items: Catch[]) =>
        swarm.show(
          items.map((c) => c.matrix),
          items.filter(asleep).map((c) => c.matrix),
          (i) => !asleep(items[i]),
        )
    this.snatch.dirty = !!held
    for (const { items, fine, rough } of this.kinds) {
      // 先頭は、くわえた魚のために空けておく
      const first = items.filter((c) => c === held),
        some = [...first, ...items.filter((c) => c !== held && near.has(c))].slice(0, FINE)
      put(fine, some)
      put(
        rough,
        items.filter((c) => !some.includes(c)),
      )
    }
    // 影の地図を、取られた台と、置かれた所で描き直す
    const p = new THREE.Vector3(),
      still = new Set(list.filter(asleep))
    for (const c of list) if (still.has(c) !== this.still.has(c)) this.town.shadow.refresh(c.state === 'mouth' ? c.at : c.middle(p), c.size)
    this.still = still
  }
}
