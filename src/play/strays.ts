import * as THREE from 'three/webgpu'
import type { Assets } from '../render/assets'
import type { Shading } from '../render/shading'
import type { Coat } from '../stray/looks'
import { read, type Model } from '../stray/model'
import { moves, ONCE, PACE, type Motion, type Take } from '../stray/moves'
import { body, eyes, whiskers } from '../stray/shape'
import { eye, fur, lookOf, whisker, type Look } from '../stray/skins'
import type { Neighbor } from './neighbors'
import type { Caster } from './shadow'

const up = new THREE.Vector3(0, 1, 0)
/** 近く用の形に替える近さと、遠く用に戻す遠さ（m）。 */
const NEAR = 4.5,
  FAR = 5.4
/** ひげを描く近さ（m）。これより遠いと、画素より細くて見えない。 */
const FINE = 2.6
/** 走りの動きを、全力の物に替える速さと、戻す速さ（m/s）。 */
const FASTER = 3.9,
  SLOWER = 3.5
/** 顔を向けるときに回す骨と、その割合。 */
const TURNS = [
  ['neck_02', 0.4],
  ['head', 0.6],
] as const

/** みんなで使い回す物。 */
interface Kit {
  model: Model
  clips: Map<Take, THREE.AnimationClip>
  /** 体・目・ひげの、頂点と材質。 */
  body: [THREE.BufferGeometry, THREE.Material]
  eyes: [THREE.BufferGeometry, THREE.Material]
  whiskers: [THREE.BufferGeometry, THREE.Material]
}

class Body {
  readonly root = new THREE.Group()
  private readonly mesh: THREE.SkinnedMesh
  private readonly whiskers: THREE.SkinnedMesh
  private readonly mixer: THREE.AnimationMixer
  private readonly bones = new Map<string, THREE.Bone>()
  /** 顔を向ける前の、骨の回転。 */
  private readonly before = TURNS.map(() => new THREE.Quaternion())
  private posed = false
  private action?: THREE.AnimationAction
  private take?: Take
  private motion?: Motion
  private close = false
  private delay = 0
  private readonly axis = new THREE.Vector3()
  private readonly a = new THREE.Vector3()
  private readonly b = new THREE.Vector3()
  private readonly shade: Caster[] = []

  constructor(
    readonly cat: Neighbor,
    private readonly kit: Kit,
    look: Look,
    private readonly phase: number,
  ) {
    const { bones } = kit.model,
      holder = new THREE.Object3D(),
      list = bones.map(({ name, parent, at }) => {
        const bone = new THREE.Bone(),
          from = bones[parent]?.at ?? [0, 0, 0]
        bone.name = name
        bone.position.set(at[0] - from[0], at[1] - from[1], at[2] - from[2])
        this.bones.set(name, bone)
        ;(this.bones.get(bones[parent]?.name) ?? holder).add(bone)
        return bone
      }),
      skeleton = new THREE.Skeleton(
        list,
        bones.map(({ at }) => new THREE.Matrix4().makeTranslation(-at[0], -at[1], -at[2])),
      )
    holder.scale.setScalar(cat.size)
    this.root.add(holder)
    const dress = ([form, material]: [THREE.BufferGeometry, THREE.Material], order: number) => {
      const m = new THREE.SkinnedMesh(form, material)
      m.userData.look = look
      m.renderOrder = order
      m.frustumCulled = false
      this.root.add(m)
      m.bind(skeleton, new THREE.Matrix4())
      return m
    }
    // 頂点は使い回し、どこを描くか（近く用か遠く用か）だけを猫ごとに持つ
    const [form, skin] = kit.body,
      g = new THREE.BufferGeometry()
    for (const [name, a] of Object.entries(form.attributes)) g.setAttribute(name, a)
    g.setIndex(form.index)
    g.boundingSphere = form.boundingSphere
    this.mesh = dress([g, skin], 6)
    dress(kit.eyes, 6)
    this.whiskers = dress(kit.whiskers, 7)
    this.root.visible = false
    this.mixer = new THREE.AnimationMixer(this.root)
  }

  /** 今の動作から、fade 秒かけて移る。at は始める所（0〜1）。 */
  private play(take: Take, fade: number, at: number): void {
    const clip = this.kit.clips.get(take)!,
      next = this.mixer.clipAction(clip)
    next.reset()
    next.setLoop(ONCE.has(take) ? THREE.LoopOnce : THREE.LoopRepeat, Infinity)
    next.clampWhenFinished = true
    next.play()
    next.time = at * clip.duration
    if (this.action) this.action.crossFadeTo(next, fade, false)
    this.action = next
    this.take = take
  }

  /** 今のふるまいに合う動作を選ぶ。戻り値は、替えたかどうか。 */
  private choose(fresh: boolean): boolean {
    const { cat, take, action } = this,
      changed = cat.motion !== this.motion
    this.motion = cat.motion
    if (cat.motion === 'Run') {
      const next = cat.speed > (take === 'Sprint' ? SLOWER : FASTER) ? 'Sprint' : 'Run'
      if (next === take) return false
      // どちらの走りも、同じ足が着く所から始まる
      const running = take === 'Run' || take === 'Sprint'
      this.play(next, 0.11, running ? action!.time / action!.getClip().duration : this.phase)
      return true
    }
    if (cat.motion === 'Sit') {
      if (changed && !fresh) this.play('SitDown', 0.2, 0)
      else if (changed || (take === 'SitDown' && !action!.isRunning())) this.play('Sit', changed ? 0 : 0.25, 0)
      else return false
      return true
    }
    if (!changed) return false
    this.play(cat.motion, cat.motion === 'Leap' ? 0.11 : cat.motion === 'Rise' ? 0.15 : 0.36, cat.motion === 'Walk' ? this.phase : 0)
    return true
  }

  update(dt: number, camera: THREE.Camera, visible: boolean, casters: Caster[]) {
    const { cat, root } = this,
      d = camera.position.distanceTo(cat.pos)
    this.delay += dt
    const shown = root.visible
    root.visible = visible && d <= 24
    if (!root.visible) return
    this.close = d < (this.close ? FAR : NEAR)
    const { near } = this.kit.model
    this.mesh.geometry.setDrawRange(this.close ? 0 : near, this.close ? near : Infinity)
    this.whiskers.visible = d < FINE
    root.position.copy(cat.pos)
    // 瓦の当たり判定は波の山を通る。足先は山と谷の中ほどに置く。
    if (cat.ground === 'tile') root.position.y -= 0.025
    root.quaternion.setFromUnitVectors(up, cat.normal)
    root.rotateY(cat.yaw)
    root.rotateX(cat.pitch)
    const start = this.choose(!shown),
      moving = cat.speed > 0 || cat.motion === 'Leap',
      action = this.action!
    if (cat.motion === 'Leap') {
      action.timeScale = 0
      action.time = cat.leap * action.getClip().duration
    } else action.timeScale = moving ? cat.speed / (PACE[this.take!]! * cat.size) : 1
    if (!shown || start || moving || d < 6 || this.delay > 0.08) {
      const necks = TURNS.map(([name]) => this.bones.get(name)!)
      // 同じ時刻ではミキサーが回転を書き直さない。前の視線を取り除いてから動作を進める
      if (this.posed) necks.forEach((b, i) => b.quaternion.copy(this.before[i]))
      this.mixer.update(Math.min(0.15, this.delay))
      this.delay = 0
      this.posed = true
      necks.forEach((b, i) => {
        this.before[i].copy(b.quaternion)
        b.rotateY(cat.gaze * TURNS[i][1])
      })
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
      this.a.setFromMatrixPosition(this.bones.get(from)!.matrixWorld)
      this.b.setFromMatrixPosition(this.bones.get(to)!.matrixWorld)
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

  static async load(cats: Neighbor[], scene: THREE.Scene, S: Shading, assets: Assets) {
    const coats = [...new Set(cats.map((c) => c.coat))],
      [data, grain, ...photos] = await Promise.all([
        assets.bin('play/cat.bin.gz'),
        assets.shade('cat'),
        ...coats.map((name) => assets.color(`cat-${name}`)),
      ] as const),
      looks = new Map<Coat, Look>(coats.map((name, i) => [name, lookOf(name, photos[i])])),
      model = read(data),
      kit: Kit = {
        model,
        clips: moves(model),
        body: [body(model), fur(S, grain, photos[0])],
        eyes: [eyes(model), eye(S, model.eye.limbus)],
        whiskers: [whiskers(model), whisker(S)],
      },
      bodies = cats.map((cat, i) => new Body(cat, kit, looks.get(cat.coat)!, (i * 0.381966) % 1)),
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
