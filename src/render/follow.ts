import * as THREE from 'three/webgpu'
import type { Cat } from '../core/cat'
import type { Collider } from '../core/collider'
import { approach, clamp, ease } from '../core/math'

/** 後ろからの視点の、縦の画角（度）と、猫までの長さ（m）。 */
const FOV = 60,
  FAR = 1.35
/** 見る軸の高さ。猫の背より上に置き、猫が画面の真ん中をふさがないようにする。 */
const HEIGHT = 0.36
/** カメラのまわりに空けておく幅（m）。 */
const ROOM = 0.09
/** 面までの、いちばん短い長さ（m）。これより近いと、画面の端に面の裏が写る。 */
const CLEAR = 0.05
/** 狙いを探す遠さ（m）。 */
const SIGHT = 14
const up = new THREE.Vector3(0, 1, 0)

/**
 * 後ろからの視点。猫の目の視点（eyes.ts）で決めたカメラを、猫の後ろの上へ引く。見る向きはどちらも同じなので、操作は変わらない。
 * 画面の真ん中に見えている所を猫が狙うように、猫の見る向き（cat.aimed）を合わせる。
 */
export class Follow {
  /** 0 は猫の目、1 は後ろから。 */
  k = 0
  private far = 0.3
  /** 見る軸。ここからカメラまでの間に、壁が入らないようにする。 */
  readonly pivot = new THREE.Vector3()
  private readonly want = new THREE.Vector3()
  private readonly back = new THREE.Vector3()
  private readonly side = new THREE.Vector3()
  private readonly from = new THREE.Vector3()
  private readonly aim = new THREE.Vector3()
  private readonly eye = new THREE.Vector3()

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    private readonly cat: Cat,
    private readonly col: Collider,
  ) {}

  /** 体を描くか。 */
  get on(): boolean {
    return this.k > 0.02
  }

  /** eyes.update の後に呼ぶ。at は、段差の上下をならした体の位置。 */
  update(dt: number, on: boolean, at: THREE.Vector3): void {
    const { camera, cat, col, pivot, want, back, side, from } = this
    this.k = Math.abs(this.k - (on ? 1 : 0)) < 0.004 ? (on ? 1 : 0) : approach(this.k, on ? 1 : 0, 7, dt)
    if (!this.on) {
      cat.aimed = null
      this.far = 0.3
      return
    }
    // 低い天井の下では、軸も下げる
    from.copy(at).setY(at.y + 0.16)
    const roof = col.raycast(from, up, HEIGHT + ROOM - 0.16)
    pivot.copy(at).setY(roof ? roof.point.y - ROOM : at.y + HEIGHT)
    // 見上げるとカメラは下がり、猫が画面の下に残る。地面に当たれば、その手前で止まる
    const { yaw, pitch } = cat,
      tilt = clamp(pitch < 0 ? pitch * 0.92 : pitch * 0.8, -1.3, 0.42) - 0.13
    back.set(Math.sin(yaw) * Math.cos(tilt), -Math.sin(tilt), Math.cos(yaw) * Math.cos(tilt))
    side.set(Math.cos(yaw), 0, -Math.sin(yaw))
    // 壁や地面の手前で止める。カメラの幅の分だけ、まわりの 4 本でも調べる
    let room = FAR
    for (const [x, y] of [
      [0, 0],
      [ROOM, 0],
      [-ROOM, 0],
      [0, ROOM],
      [0, -ROOM],
    ]) {
      from
        .copy(pivot)
        .addScaledVector(side, x)
        .setY(pivot.y + y)
      if ((x || y) && col.blocked(pivot, from)) continue
      const hit = col.raycast(from, back, FAR + ROOM)
      if (hit) room = Math.min(room, hit.distance - ROOM)
    }
    room = Math.max(0.12, room)
    this.far = approach(this.far, room, room < this.far ? 22 : 3.2, dt)
    // 斜めの面には、上の 5 本だけでは近づきすぎることがある。面から離れるまで、猫のほうへ寄せる
    let far = Math.min(this.far, room + 0.05)
    for (let i = 0; i < 5; i++) {
      const close = col.nearest(want.copy(pivot).addScaledVector(back, far), CLEAR)
      if (!close || close.distance >= CLEAR || far < 0.13) break
      far = Math.max(0.12, far - (CLEAR - close.distance) - 0.01)
    }
    want.copy(pivot).addScaledVector(back, far)
    const k = ease(this.k)
    camera.position.lerp(want, k)
    camera.rotation.set(THREE.MathUtils.lerp(camera.rotation.x, pitch, k), yaw, camera.rotation.z * (1 - k))
    camera.fov = THREE.MathUtils.lerp(camera.fov, FOV, k)
    this.sight()
  }

  /** 画面の真ん中に見えている所を、猫の目から見た向きに直す。 */
  private sight(): void {
    const { camera, cat, col, aim, eye, from } = this
    if (this.k < 0.5) {
      cat.aimed = null
      return
    }
    camera.updateMatrixWorld()
    camera.getWorldDirection(aim)
    cat.eye(eye)
    // 猫より手前にある物は、狙わない
    const near = Math.max(0, this.back.subVectors(eye, camera.position).dot(aim)) + 0.05
    from.copy(camera.position).addScaledVector(aim, near)
    const hit = col.raycast(from, aim, SIGHT)
    from.addScaledVector(aim, hit ? hit.distance : SIGHT)
    cat.aimed = (cat.aimed ?? new THREE.Vector3()).subVectors(from, eye).normalize()
  }
}
