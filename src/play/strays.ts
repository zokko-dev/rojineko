import * as THREE from 'three/webgpu'
import { Figure } from '../stray/figure'
import type { Kit } from '../stray/kit'
import { FASTER, PACE, SLOWER, type Motion } from '../stray/moves'
import type { Look } from '../stray/skins'
import type { Neighbor } from './neighbors'
import type { Caster } from './shadow'

const up = new THREE.Vector3(0, 1, 0)
/** 近く用の形に替える近さと、遠く用に戻す遠さ（m）。 */
const NEAR = 4.5,
  FAR = 5.4
/** 顔を向けるときに回す骨と、その割合。 */
const TURNS = [
  ['neck_02', 0.4],
  ['head', 0.6],
] as const

class Body {
  private readonly figure: Figure
  private motion?: Motion
  private close = false
  private delay = 0
  private readonly axis = new THREE.Vector3()
  private readonly a = new THREE.Vector3()
  private readonly b = new THREE.Vector3()
  private readonly shade: Caster[] = []

  constructor(
    readonly cat: Neighbor,
    kit: Kit,
    look: Look,
    private readonly phase: number,
  ) {
    this.figure = new Figure(kit, kit.town, look, cat.size)
  }
  get root() {
    return this.figure.root
  }

  /** 今のふるまいに合う動作を選ぶ。戻り値は、替えたかどうか。 */
  private choose(fresh: boolean): boolean {
    const { cat, figure } = this,
      { take, action } = figure,
      changed = cat.motion !== this.motion
    this.motion = cat.motion
    if (cat.motion === 'Run') {
      const next = cat.speed > (take === 'Sprint' ? SLOWER : FASTER) ? 'Sprint' : 'Run'
      if (next === take) return false
      // どちらの走りも、同じ足が着く所から始まる
      figure.play(next, 0.11, take === 'Run' || take === 'Sprint' ? figure.phase : this.phase)
      return true
    }
    if (cat.motion === 'Sit') {
      if (changed && !fresh) figure.play('SitDown', 0.2, 0)
      else if (changed || (take === 'SitDown' && !action!.isRunning())) figure.play('Sit', changed ? 0 : 0.25, 0)
      else return false
      return true
    }
    if (!changed) return false
    figure.play(cat.motion, cat.motion === 'Leap' ? 0.11 : cat.motion === 'Rise' ? 0.15 : 0.36, cat.motion === 'Walk' ? this.phase : 0)
    return true
  }

  update(dt: number, camera: THREE.Camera, visible: boolean, casters: Caster[]) {
    const { cat, figure, root } = this,
      d = camera.position.distanceTo(cat.pos)
    this.delay += dt
    const shown = root.visible
    root.visible = visible && d <= 24
    if (!root.visible) return
    this.close = d < (this.close ? FAR : NEAR)
    figure.detail(d, this.close)
    root.position.copy(cat.pos)
    // 瓦の当たり判定は波の山を通る。足先は山と谷の中ほどに置く。
    if (cat.ground === 'tile') root.position.y -= 0.025
    root.quaternion.setFromUnitVectors(up, cat.normal)
    root.rotateY(cat.yaw)
    root.rotateX(cat.pitch)
    const start = this.choose(!shown),
      moving = cat.speed > 0 || cat.motion === 'Leap',
      action = figure.action!
    if (cat.motion === 'Leap') {
      action.timeScale = 0
      action.time = cat.leap * action.getClip().duration
    } else action.timeScale = moving ? cat.speed / (PACE[figure.take!]! * cat.size) : 1
    if (!shown || start || moving || d < 6 || this.delay > 0.08) {
      figure.pose(Math.min(0.15, this.delay), () => {
        for (const [name, share] of TURNS) figure.bone(name).rotateY(cat.gaze * share)
      })
      this.delay = 0
    }
    if (d < 10) {
      root.updateMatrixWorld(true)
      this.shadows(d, casters)
    }
  }

  // 骨の両端を使って、足を上げた時も影を地面に残さない。
  private shadows(d: number, casters: Caster[]) {
    const k = this.cat.size
    let index = 0
    const capsule = (from: string, to: string, r: number, forward = 0) => {
      this.a.setFromMatrixPosition(this.figure.bone(from).matrixWorld)
      this.b.setFromMatrixPosition(this.figure.bone(to).matrixWorld)
      this.b.x += forward * k * Math.sin(this.cat.yaw)
      this.b.z += forward * k * Math.cos(this.cat.yaw)
      const h = this.axis.subVectors(this.b, this.a).length() / 2
      const c = (this.shade[index] ??= {
        pos: new THREE.Vector3(),
        rot: new THREE.Quaternion(),
        shape: { kind: 'capsule', h, r: r * k },
        reach: 0,
        dark: 1,
      })
      index++
      c.pos.lerpVectors(this.a, this.b, 0.5)
      c.rot.setFromUnitVectors(up, this.axis.normalize())
      c.reach = h + r * k
      if (c.shape.kind === 'capsule') c.shape.h = h
      casters.push(c)
    }
    capsule('pelvis', 'chest', 0.062)
    capsule('neck_02', 'head', 0.046, 0.034)
    if (d > 5) return
    capsule('tail_01', 'tail_05', 0.014)
    capsule('tail_05', 'tail_08', 0.012)
    for (const side of ['l', 'r']) {
      capsule('upperarm_' + side, 'forearm_' + side, 0.021)
      capsule('forearm_' + side, 'finger_02_' + side, 0.014)
      capsule('thigh_' + side, 'calf_' + side, 0.03)
      capsule('calf_' + side, 'foot_' + side, 0.017)
      capsule('foot_' + side, 'toe_02_' + side, 0.012)
    }
  }
}

export class Strays {
  private readonly sphere = new THREE.Sphere(new THREE.Vector3(), 0.7)
  private constructor(private readonly bodies: Body[]) {}

  static async load(cats: Neighbor[], scene: THREE.Scene, kit: Kit) {
    const looks = await Promise.all(cats.map((c) => kit.look(c.coat))),
      bodies = cats.map((cat, i) => new Body(cat, kit, looks[i], (i * 0.381966) % 1)),
      group = new THREE.Group()
    group.add(...bodies.map((b) => b.root))
    scene.add(group)
    return new Strays(bodies)
  }

  update(dt: number, camera: THREE.Camera, frustum: THREE.Frustum, casters: Caster[]) {
    for (const b of this.bodies) {
      this.sphere.center.copy(b.cat.pos)
      b.update(dt, camera, frustum.intersectsSphere(this.sphere), casters)
    }
  }
}
