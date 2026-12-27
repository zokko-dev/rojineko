import * as THREE from 'three/webgpu'
import type { Cat, CatEvent } from '../core/cat'
import { Head } from '../core/head'
import { approach } from '../core/math'
import { EYE } from '../core/size'

/** ふだんの縦の画角（度）。 */
export const FOV = 74
/** 体の中心から、目までの前への距離。 */
export const AHEAD = 0.052

/** 猫の目。歩き・跳躍・木登りに合わせて、カメラの位置・向き・画角を決める。 */
export class Eyes {
  /** 目の高さの元になる、足もとの高さ。段差の小刻みな上下をならしてある。 */
  y: number
  /** 全力で走っている度合い（0〜1）。 */
  rush = 0
  private readonly head = new Head()
  private fov = FOV
  private roll = 0
  /** 0 は目、1 は首輪に付けたカメラ。 */
  private collar = 0
  /** 幹を登っている度合い（0〜1）。 */
  private bark = 0
  /** 壁に体がつくほど近くで爪をとぐとき、顔を引く距離（m）。首輪のカメラは、引くと胸の毛の中に入るので動かさない。 */
  private back = 0

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    private readonly cat: Cat,
  ) {
    this.y = cat.pos.y
  }

  event(e: CatEvent): void {
    this.head.event(e)
  }

  /** now はゲームの時刻（秒）、body は動きの計算の合間を補った体の位置、turn はこのコマで左右に首を振った角度。 */
  update(
    dt: number,
    now: number,
    body: THREE.Vector3,
    turn: number,
    sneak: boolean,
    { shake, collar: worn }: { shake: boolean; collar: boolean },
    scratchAt?: THREE.Vector3,
  ): void {
    const { camera, cat } = this,
      { onFoot, mode } = cat,
      sn = Math.sin(cat.yaw),
      cs = Math.cos(cat.yaw)
    this.rush = THREE.MathUtils.smoothstep(cat.speed, 4.5, 10)
    // 揺れを切っているときは、段差や登りの小刻みな上下もならす
    this.y = approach(this.y, body.y, onFoot ? (shake ? 18 : 11) : shake || mode === 'air' || mode === 'push' ? Infinity : 13, dt)
    if (Math.abs(this.y - body.y) > 0.25) this.y = body.y
    this.collar = approach(this.collar, worn ? 1 : 0, 6, dt)
    this.bark = approach(this.bark, mode === 'climb' ? 1 : 0, 7, dt)
    const gap = scratchAt ? Math.hypot(scratchAt.x - body.x, scratchAt.z - body.z) : Infinity
    this.back = approach(this.back, THREE.MathUtils.clamp(0.2 - gap, 0, 0.09), 14, dt)

    // 首輪のカメラは、あごの下で体の揺れをそのまま受ける。幹を登るときは体を起こすので、顔は幹から少し離れる
    const { bark, collar } = this,
      pose = this.head.update(dt, cat, now, shake ? 1 + 1.3 * collar : 0, sneak && onFoot ? 1 : 0)
    const ahead = AHEAD * (1 - bark) + pose.z - 0.02 * collar - this.back * (1 - collar)
    camera.position.set(
      body.x - sn * ahead + cs * pose.x + cat.climbNormal.x * 0.05 * bark,
      this.y + EYE + pose.y - 0.088 * collar,
      body.z - cs * ahead - sn * pose.x + cat.climbNormal.z * 0.05 * bark,
    )

    // 曲がるときは、内側へ体を傾ける
    const side = cat.vel.x * cs - cat.vel.z * sn,
      lean = THREE.MathUtils.clamp(-side * 0.006 + (turn / Math.max(dt, 0.004)) * -0.004 * this.rush, -0.07, 0.07)
    this.roll = shake ? approach(this.roll, lean, 6, dt) : 0
    camera.rotation.set(cat.pitch + pose.pitch - 0.24 * collar, cat.yaw, this.roll + pose.roll)

    this.fov = approach(this.fov, FOV + (shake ? 5 : 0) * this.rush + 25 * collar, 3.5, dt)
    camera.fov = this.fov
  }
}
