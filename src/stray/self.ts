/** 後ろから見た、自分の猫の体。動きの計算（core/cat.ts）に合わせて動作を選び、足先と顔を、狙っている所へ合わせる。 */
import * as THREE from 'three/webgpu'
import type { Cat } from '../core/cat'
import type { Collider } from '../core/collider'
import { approach, clamp, ease } from '../core/math'
import type { Shading } from '../render/shading'
import { Figure } from './figure'
import type { Kit } from './kit'
import type { Coat } from './looks'
import { FASTER, PACE, SLOWER, type Take } from './moves'

/** 体の大きさ。cat-3d の実寸の猫を 1 とする。目の高さが、猫の目の視点（core/size.ts の EYE）とそろう。 */
export const SIZE = 0.92
/** 身を低くしたときに、胴が下がる長さ（m）。 */
const LOW = 0.07
/** 歩き・小走り・走りを替える速さ（m/s）。 */
const WALKS = 0.75,
  TROTS = 2
/** よじ登る動きの、縁に手をかけた所。縁の高さの差（m）は core/leap.ts の HANG。 */
const HANG = 0.3
/** 幹を登る動きの、体の始まりから幹の面までの長さと、体を下げる長さ（m、実寸の猫）。 */
const TRUNK = 0.33,
  DROP = 0.11
/** うとうとし始めて、香箱を組むまでの秒数。 */
const DROWSY = 3.5
/** 顔を向けるときに回す骨と、その割合。 */
const NECK = [
  ['neck_01', 0.25],
  ['neck_02', 0.3],
  ['head', 0.45],
] as const
/** 足の、付け根・ひじ（ひざ）・手首（かかと）の骨。 */
const LIMBS = ['l', 'r'].flatMap((s) => [
  [`upperarm_${s}`, `forearm_${s}`, `hand_${s}`],
  [`thigh_${s}`, `calf_${s}`, `foot_${s}`],
])
const up = new THREE.Vector3(0, 1, 0),
  down = new THREE.Vector3(0, -1, 0)
/** 立っているときの、体の中心から前足・後ろ足までの長さ（m）。 */
const FORE = 0.17,
  HIND = 0.12
/** 足が乗る所を探す、左右へのずれ（m）。 */
const SIDES = [-0.1, -0.05, 0, 0.05, 0.1]

/** 前足で物に触れているときの、手首の位置と、その度合い（0〜1）。左、右の順。 */
export type Hands = readonly { at: THREE.Vector3; k: number; idle?: boolean }[]

export class Self {
  readonly figure: Figure
  /** 体の向き。+Z から +X へ回る角度。 */
  private yaw = 0
  private turning = false
  private gazeYaw = 0
  private gazePitch = 0
  private readonly normal = new THREE.Vector3(0, 1, 0)
  /** 塀の上などで、4 本の足が乗る向き。どちらを向いても乗るなら null。 */
  private stance: number | null = null
  private stanceClock = 0
  /** 細い足場で、足が乗る所へ体を寄せる長さ（m）。体の左が正。aside は、なめらかに追う値。 */
  private shift = 0
  private aside = 0
  /** 身を低くする度合い（0〜1）。香箱を組む間は、ゆっくり 0 に戻す。 */
  private stoop = 1
  /** よじ登る動きの、始まりの進み・着く所・進む向き・始めのずれ。 */
  private readonly haul = { from: 0, to: new THREE.Vector3(), way: new THREE.Vector3(), off: new THREE.Vector3() }
  private hauling = false
  private coat?: Coat
  private fresh = true
  private readonly p = new THREE.Vector3()
  private readonly q = new THREE.Vector3()
  private readonly r = new THREE.Vector3()
  private readonly turn = new THREE.Quaternion()

  private constructor(
    private readonly kit: Kit,
    private readonly col: Collider,
    figure: Figure,
  ) {
    this.figure = figure
  }
  static async load(kit: Kit, col: Collider): Promise<Self> {
    return new Self(kit, col, new Figure(kit, kit.own, await kit.look('kijishiro'), SIZE))
  }

  /** 毛色を変える。絵が届くまでは、前の色のまま。 */
  async wear(coat: Coat): Promise<void> {
    this.coat = coat
    const look = await this.kit.look(coat)
    if (this.coat === coat) this.figure.look = look
  }

  hide(): void {
    this.figure.root.visible = false
    this.fresh = true
  }

  /**
   * at は動きの合間を補った体の位置（高さは、段差の小刻みな上下をならした物）、hands は前足の使い方、drowsy は日なたでじっとしている秒数。
   */
  update(dt: number, cat: Cat, at: THREE.Vector3, hands: Hands, drowsy: number): void {
    const { figure } = this,
      { root } = figure
    root.visible = true
    figure.detail(0, true)
    const busy = hands.some((h) => h.k > 0.05 && !h.idle)
    this.face(
      dt,
      cat,
      busy,
      hands.some((h) => h.idle),
    )
    this.choose(cat, busy, drowsy)
    this.normal.lerp(cat.onFoot ? cat.groundNormal : up, this.fresh ? 1 : 1 - Math.exp(-dt * 14)).normalize()
    root.quaternion.setFromUnitVectors(up, this.normal)
    root.rotateY(this.yaw)
    root.position.copy(at)
    if (cat.mode === 'haul') this.pull(cat)
    else if (cat.mode === 'climb' || cat.mode === 'scramble')
      root.position.addScaledVector(cat.climbNormal, TRUNK * SIZE - cat.climbGap).addScaledVector(up, -DROP * SIZE)
    // 屋根の瓦の当たり判定は波の山を通る。足先は山と谷の中ほどに置く
    else if (cat.onFoot && cat.groundTag === 'tile') root.position.y -= 0.025
    this.aside = approach(this.aside, this.shift, this.fresh ? Infinity : 8, dt)
    root.position.addScaledVector(this.p.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw)), this.aside)
    const loaf = figure.take === 'Loaf'
    this.stoop = approach(this.stoop, loaf ? 0 : 1, loaf ? 3.4 : 6, dt)
    const low = cat.onFoot ? cat.crouch * LOW * this.stoop : 0
    this.aim(dt, cat, loaf)
    root.updateMatrixWorld(true)
    figure.pose(Math.min(dt, 0.1), () => {
      root.updateMatrixWorld(true)
      if (low > 0.001) this.sink(low)
      for (const [name, share] of NECK)
        figure
          .bone(name)
          .rotateY(this.gazeYaw * share)
          .rotateX(-this.gazePitch * share)
      hands.forEach(({ at, k }, i) => {
        if (k > 0.001) this.reach(LIMBS[i * 2], at, k)
      })
    })
    root.updateMatrixWorld(true)
    this.fresh = false
  }

  /** 体の向き。動いていれば進む向き、立ち止まっていれば、顔を向けきれなくなったときか、濡れた足を振る（idle）ときだけ踏み替える。 */
  private face(dt: number, cat: Cat, busy: boolean, idle: boolean): void {
    const look = cat.yaw + Math.PI,
      n = cat.climbNormal
    let want = this.yaw,
      rate = 11
    this.stanceClock -= dt
    if (cat.speed > 0.6 || !cat.onFoot) {
      this.stance = null
      this.shift = 0
    } else if (this.stanceClock <= 0) {
      this.stanceClock = 0.12
      this.footing(cat, look, busy)
    }
    if (cat.mode === 'climb' || cat.mode === 'scramble') want = Math.atan2(-n.x, -n.z)
    else if (cat.mode === 'haul') want = this.hauling ? Math.atan2(this.haul.way.x, this.haul.way.z) : this.yaw
    else if (this.stance !== null) {
      want = this.stance
      rate = 7
    } else if (busy) want = look
    else if (cat.speed > 0.25) want = Math.atan2(cat.vel.x, cat.vel.z)
    else if (cat.onFoot) {
      const off = Math.abs(wrap(look - this.yaw))
      this.turning = off > (this.turning || idle ? 0.12 : 0.95)
      if (this.turning) want = look
      rate = 5
    }
    if (cat.speed > 0.25 || !cat.onFoot || busy) this.turning = false
    const by = wrap(want - this.yaw)
    this.yaw += this.fresh ? by : clamp(by * (1 - Math.exp(-dt * rate)), -9 * dt, 9 * dt)
  }

  /** その向きで 4 本の足が乗る、左右へのずれ（m）。広い所では 0、乗らないなら null。 */
  private shelf(cat: Cat, yaw: number): number | null {
    const { p } = this,
      [s, c] = [Math.sin(yaw), Math.cos(yaw)],
      held = SIDES.filter((x) =>
        [FORE, -HIND].every((d) => {
          p.set(cat.pos.x + s * d + c * x, cat.pos.y + 0.12, cat.pos.z + c * d - s * x)
          return this.col.raycast(p, down, 0.3) !== null
        }),
      )
    return held.length ? held.reduce((a, b) => a + b, 0) / held.length : null
  }
  /** 今の向きか、見ている向きで足を踏み外すときは、いちばん近い、4 本の足が乗る向きを stance に入れる。 */
  private footing(cat: Cat, look: number, busy: boolean): void {
    const here = this.shelf(cat, this.yaw)
    if (here !== null && this.shelf(cat, look) !== null) {
      this.stance = null
      this.shift = here
      return
    }
    // 塀に沿って立っているときは、真後ろを見るまで、頭の向きを変えない
    const near = this.stance ?? this.yaw,
      want = busy || Math.abs(wrap(look - near)) > 1.9 ? look : near
    for (let i = 0; i <= 9; i++)
      for (const s of [1, -1]) {
        const yaw = want + (s * i * Math.PI) / 18,
          shift = this.shelf(cat, yaw)
        if (shift === null) continue
        this.stance = yaw
        this.shift = shift
        return
      }
    this.stance = null
    this.shift = 0
  }

  private choose(cat: Cat, busy: boolean, drowsy: number): void {
    const { figure, fresh } = this,
      { take } = figure,
      s = cat.speed,
      go = (next: Take, fade: number, from = 0) => {
        if (take !== next) figure.play(next, fresh ? 0 : fade, from)
      }
    if (cat.mode !== 'haul') this.hauling = false
    if (cat.mode === 'haul') {
      if (!this.hauling) this.grab(cat)
      go('Haul', 0.09)
      figure.action!.timeScale = 0
      figure.action!.time = lerp(this.haul.from, 1, cat.phase) * figure.action!.getClip().duration
      return
    }
    if (cat.mode === 'climb' || cat.mode === 'scramble') {
      go('Climb', 0.16)
      figure.action!.timeScale = 0
      figure.action!.time = ((cat.gait * 2) % 1) * figure.action!.getClip().duration
      return
    }
    if (cat.mode === 'push' || cat.mode === 'air') {
      const L = cat.leap,
        // 狙いのない跳躍と落下では、上がる・下がる速さから、跳躍のどのあたりかを決める
        t = cat.mode === 'push' ? 0 : L ? cat.airTime / L.time : clamp(0.45 - cat.vel.y * 0.12, 0, 0.92)
      if (L?.kind === 'grab' && t > 0.55) {
        go('Haul', 0.13)
        figure.action!.timeScale = 0
        figure.action!.time = this.hung(HANG) * figure.action!.getClip().duration
        return
      }
      go('Leap', 0.09)
      figure.action!.timeScale = 0
      figure.action!.time = clamp(t, 0, 1) * figure.action!.getClip().duration
      return
    }
    if (drowsy > DROWSY && s < 0.06 && !busy) return go('Loaf', 0.9)
    if (s < 0.08) {
      if (this.turning) {
        go('Walk', 0.15, 0.1)
        figure.action!.timeScale = 1.2
      } else go('Idle', take === 'Loaf' ? 0.6 : 0.22)
      return
    }
    const run = (x?: Take) => x === 'Run' || x === 'Sprint',
      next = s > (take === 'Sprint' ? SLOWER : FASTER) ? 'Sprint' : s > TROTS ? 'Run' : s > WALKS ? 'Trot' : 'Walk'
    go(next, run(next) && run(take) ? 0.11 : 0.16, run(next) === run(take) ? figure.phase : 0)
    figure.action!.timeScale = s / (PACE[next]! * SIZE)
  }

  /** 顔を、見ている方へ向ける。体の向きから離れすぎるときは、回せる所まで。 */
  private aim(dt: number, cat: Cat, loaf: boolean): void {
    const free = cat.onFoot && !loaf ? 1 : cat.mode === 'air' ? 0.6 : 0,
      look = cat.look(this.p),
      off = wrap(Math.atan2(look.x, look.z) - this.yaw),
      // 後ろを向いているときは、無理に振り返らない
      side = Math.abs(off) > 2.2 ? 0 : clamp(off, -1.15, 1.15),
      k = this.fresh ? Infinity : 9
    this.gazeYaw = approach(this.gazeYaw, side * free, k, dt)
    this.gazePitch = approach(this.gazePitch, clamp(Math.asin(clamp(look.y, -1, 1)) + 0.05, -0.7, 0.75) * free, k, dt)
  }

  /** 足先を地面に残したまま、胴だけを下げる。 */
  private sink(low: number): void {
    const { figure } = this,
      feet = LIMBS.map(([, , end]) => new THREE.Vector3().setFromMatrixPosition(figure.bone(end).matrixWorld)),
      hips = figure.bone('pelvis')
    hips.position.y -= low / SIZE
    hips.updateMatrixWorld(true)
    LIMBS.forEach((limb, i) => this.reach(limb, feet[i], 1))
  }

  /** 2 本の骨を曲げて、先の骨を at へ k の割合で近づける。先の骨の向きは変えない。 */
  private reach([a, b, c]: string[], at: THREE.Vector3, k: number): void {
    const { figure, p, q, r, turn } = this,
      [A, B, C] = [a, b, c].map((n) => figure.bone(n)),
      a0 = new THREE.Vector3().setFromMatrixPosition(A.matrixWorld),
      b0 = new THREE.Vector3().setFromMatrixPosition(B.matrixWorld),
      c0 = new THREE.Vector3().setFromMatrixPosition(C.matrixWorld),
      keep = C.getWorldQuaternion(new THREE.Quaternion()),
      goal = new THREE.Vector3().lerpVectors(c0, at, k),
      l1 = a0.distanceTo(b0),
      l2 = b0.distanceTo(c0),
      far = clamp(a0.distanceTo(goal), Math.abs(l1 - l2) + 1e-3, (l1 + l2) * 0.998),
      corner = (x: number, y: number, z: number) => Math.acos(clamp((x * x + y * y - z * z) / (2 * x * y), -1, 1)),
      hinge = r.crossVectors(p.subVectors(c0, a0), q.subVectors(b0, a0))
    if (hinge.lengthSq() < 1e-10) return
    hinge.normalize()
    const reach0 = a0.distanceTo(c0),
      spin = (bone: THREE.Bone, axis: THREE.Vector3, angle: number) => {
        // 世界の軸まわりの回転を、親から見た回転に直す
        const parent = bone.parent!.getWorldQuaternion(new THREE.Quaternion())
        turn.setFromAxisAngle(axis, angle)
        bone.quaternion.premultiply(parent).premultiply(turn).premultiply(parent.invert())
        bone.updateMatrixWorld(true)
      }
    spin(A, hinge, corner(l1, far, l2) - corner(l1, reach0, l2))
    spin(B, hinge, corner(l1, l2, far) - corner(l1, l2, reach0))
    const now = new THREE.Vector3().setFromMatrixPosition(C.matrixWorld).sub(a0).normalize(),
      want = goal.sub(a0).normalize(),
      axis = new THREE.Vector3().crossVectors(now, want)
    if (axis.lengthSq() > 1e-12) spin(A, axis.normalize(), Math.acos(clamp(now.dot(want), -1, 1)))
    C.quaternion.copy(B.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(keep))
    C.updateMatrixWorld(true)
  }

  /** よじ登る動きのうち、縁が体より rise（m）高いときの進み（0〜1）。 */
  private hung(rise: number): number {
    const path = this.kit.clips.get('Haul')!.userData.path as number[][],
      [top] = path.at(-1)!,
      i = path.findIndex(([y]) => (top - y) * SIZE <= rise)
    return Math.max(0, i) / (path.length - 1)
  }
  /** 縁に手をかけた。着く所から逆にたどって、動きの始まりを合わせる。 */
  private grab(cat: Cat): void {
    const { haul } = this
    this.hauling = true
    haul.to.copy(cat.ledgeTop)
    haul.way.subVectors(haul.to, cat.pos).setY(0)
    if (haul.way.lengthSq() < 1e-6) haul.way.set(Math.sin(this.yaw), 0, Math.cos(this.yaw))
    haul.way.normalize()
    haul.from = this.hung(haul.to.y - cat.pos.y)
    haul.off.set(0, 0, 0)
    haul.off.subVectors(cat.pos, this.along(haul.from, this.p))
  }
  /** よじ登る間の体の位置。前足をかけた所は動かず、体のほうが上がる。 */
  private pull(cat: Cat): void {
    if (!this.hauling) return
    const { haul } = this
    this.along(lerp(haul.from, 1, cat.phase), this.figure.root.position).addScaledVector(haul.off, (1 - ease(cat.phase * 1.6)) ** 2)
  }
  private along(u: number, out: THREE.Vector3): THREE.Vector3 {
    const path = this.kit.clips.get('Haul')!.userData.path as number[][],
      f = u * (path.length - 1),
      i = Math.min(path.length - 2, Math.floor(f)),
      [y, z] = [0, 1].map((k) => lerp(path[i][k], path[i + 1][k], f - i) - path.at(-1)![k])
    return out
      .copy(this.haul.to)
      .addScaledVector(this.haul.way, z * SIZE)
      .addScaledVector(up, y * SIZE)
  }

  /** くわえた物を置く目の位置と向き（猫の目の視点での、カメラにあたる）。 */
  eye(at: THREE.Vector3, turn: THREE.Quaternion): void {
    const head = this.figure.bone('head')
    head.getWorldQuaternion(turn).multiply(BACK)
    at.set(0, 0.075, -0.0).applyQuaternion(turn).add(this.p.setFromMatrixPosition(head.matrixWorld))
  }

  /** 地面に落ちる影と、まわりの暗がりに使う、簡単な形。 */
  cast(S: Shading): void {
    const { figure } = this,
      { cat: shade, capsuleA, capsuleB } = S,
      spot = (name: string, x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z).applyMatrix4(figure.bone(name).matrixWorld)
    shade.begin(spot('spine_02'))
    let n = 0
    const rod = (a: THREE.Vector3, ra: number, b: THREE.Vector3, rb: number, body = false) => {
      shade.rod(a, ra, b, rb)
      if (!body || n >= capsuleA.length) return
      capsuleA[n].set(a.x, a.y, a.z, ra)
      capsuleB[n++].set(b.x, b.y, b.z, rb)
    }
    rod(spot('pelvis'), 0.052, spot('spine_03'), 0.055, true)
    rod(spot('spine_03'), 0.055, spot('neck_01'), 0.042, true)
    rod(spot('neck_01'), 0.04, spot('head'), 0.034, true)
    rod(spot('head', 0, 0.012, 0.012), 0.041, spot('head', 0, 0.008, 0.045), 0.036, true)
    rod(spot('head', 0, -0.008, 0.05), 0.022, spot('head', 0, -0.012, 0.082), 0.013)
    for (const s of [1, -1])
      rod(spot(s > 0 ? 'ear_01_l' : 'ear_01_r'), 0.021, spot(s > 0 ? 'ear_02_l' : 'ear_02_r', s * 0.008, 0.032, 0), 0.002)
    for (const s of ['l', 'r']) {
      rod(spot(`thigh_${s}`), 0.042, spot(`calf_${s}`), 0.024, true)
      rod(spot(`calf_${s}`), 0.02, spot(`foot_${s}`), 0.0115, true)
    }
    for (const s of ['l', 'r']) {
      rod(spot(`upperarm_${s}`), 0.029, spot(`forearm_${s}`), 0.018, true)
      rod(spot(`forearm_${s}`), 0.0165, spot(`hand_${s}`), 0.012, true)
    }
    for (const s of ['l', 'r']) {
      rod(spot(`foot_${s}`), 0.0115, spot(`toe_02_${s}`), 0.0115)
      rod(spot(`hand_${s}`), 0.0125, spot(`finger_02_${s}`), 0.0115)
    }
    rod(spot('tail_01'), 0.014, spot('tail_03'), 0.012, true)
    rod(spot('tail_03'), 0.012, spot('tail_05'), 0.011, true)
    rod(spot('tail_05'), 0.011, spot('tail_08'), 0.009)
    for (; n < capsuleA.length; n++) {
      capsuleA[n].set(0, -100, 0, 0.01)
      capsuleB[n].set(0, -100, 0, 0.01)
    }
  }
}

const lerp = THREE.MathUtils.lerp
/** 猫は +Z、カメラは -Z を向く。 */
const BACK = new THREE.Quaternion().setFromAxisAngle(up, Math.PI)
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
