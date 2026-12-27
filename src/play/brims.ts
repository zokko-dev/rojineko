import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import type { N } from '../render/shading'
import type { Town } from '../render/world'
import { solid } from './solid'
import { Swarm, swarmBefore, swarmNormal, swarmNow } from './swarm'
import type { Thing } from './things'

const { float, normalize, positionWorld, vec3 } = TSL as unknown as Record<string, N>

/** これより遠く（m）では描かない。 */
const FAR = 12

/** 桶に張った水の面。桶と一緒に動き、倒して水が出ると消える。 */
export class Brims {
  readonly mesh: THREE.Mesh
  private readonly swarm: Swarm
  private readonly list: Thing[]
  /** 1 つずつの、前に描いたときの様子。0 は水がない、1 は止まっている、2 は動いている。 */
  private readonly was: number[]
  private readonly ball = new THREE.Sphere(new THREE.Vector3(), 0.5)

  constructor(
    private readonly town: Town,
    things: Thing[],
  ) {
    const S = town.shading,
      n = normalize(swarmNormal),
      ripple = S.noise(positionWorld.xz.mul(4.7))
        .xyz.sub(0.5)
        .mul(vec3(0.03, 0, 0.03)),
      m = solid('brim', S.shade({ albedo: vec3(0.016, 0.022, 0.019), rough: float(0.05), normal: normalize(n.add(ripple)), geo: n }))
    m.positionNode = S.place(swarmNow, swarmBefore)
    this.list = things.filter((t) => t.make.water)
    this.was = this.list.map(() => 0)
    this.swarm = new Swarm(town, new THREE.CircleGeometry(1, 28).rotateX(-Math.PI / 2), m, this.list.length)
    this.mesh = this.swarm.mesh
    this.update(new THREE.Vector3(0, -99, 0), new THREE.Frustum())
    this.mesh.userData.later = true
  }

  /** eye はカメラの位置。 */
  update(eye: THREE.Vector3, frustum: THREE.Frustum): void {
    let changed = false
    this.list.forEach((t, i) => {
      const now = t.dry || (t.gone && !t.asleepInTown) ? 0 : t.asleepInTown || t.body.asleep ? 1 : 2
      if (now !== this.was[i] || now === 2) changed = true
      this.was[i] = now
    })
    if (changed) this.show()
    // 桶の縁より低い目からは、水は見えない
    this.mesh.visible = this.list.some(({ body: { pos } }, i) => {
      if (!this.was[i] || pos.y > eye.y || pos.distanceToSquared(eye) > FAR * FAR) return false
      this.ball.center.copy(pos)
      return frustum.intersectsSphere(this.ball) && this.town.sees(pos)
    })
  }

  private show(): void {
    const full = this.list.filter((_, i) => this.was[i])
    this.swarm.show(
      full.map(({ body, make: { water } }) =>
        new THREE.Matrix4()
          .compose(body.pos, body.rot, new THREE.Vector3(1, 1, 1))
          .multiply(new THREE.Matrix4().makeTranslation(0, water!.level, 0))
          .scale(new THREE.Vector3(water!.wide, 1, water!.wide)),
      ),
      [],
      (i) => !full[i].asleepInTown && !full[i].body.asleep,
    )
  }
}
