import type { Cat, CatEvent } from './cat'
import { approach, ease, lerp } from './math'
import { Spring } from './spring'

/** 目の位置と傾きの、体からのずれ。長さは m、角度は rad。 */
export interface HeadPose {
  x: number
  y: number
  z: number
  pitch: number
  roll: number
}

const TAU = Math.PI * 2
/** 1 秒を何回に刻んで、ばねを計算するか。 */
const RATE = 200

/**
 * 歩き・走り・跳躍に合わせて頭がどう動くか。
 * 手本は、猫の首輪に付けたカメラの実写: 歩くと約 1.5 回/秒で左右に揺れ、着地では一瞬で深く沈んで 0.3〜0.4 秒で戻り、止まると完全に静止する。
 */
export class Head {
  private readonly dip = new Spring(RATE)
  private readonly nod = new Spring(RATE)
  private readonly tip = new Spring(RATE)
  private readonly shift = new Spring(RATE)
  private walk = 0
  private lead = 1
  private low = 0

  event(e: CatEvent): void {
    if (e.type === 'land') {
      const k = Math.min(e.speed, 7)
      if (e.part === 'fore') {
        this.dip.v -= 0.16 + k * 0.2
        this.nod.v -= 0.5 + k * 0.42
        this.tip.v += this.lead * k * 0.1
      } else {
        this.dip.v += k * 0.05
        this.nod.v += k * 0.2
      }
    } else if (e.type === 'leap') {
      this.lead = -this.lead
      this.nod.v += 1.1 * e.power
      this.tip.v += this.lead * 0.22
    } else if (e.type === 'grab') {
      this.dip.v -= 0.42
      this.nod.v -= 0.7
      this.tip.v += this.lead * 0.45
    } else if (e.type === 'climb') {
      this.lead = -this.lead
      this.tip.v += this.lead * 0.55
      this.dip.v += 0.22
    } else if (e.type === 'bump') {
      this.dip.v -= 0.3
      this.nod.v -= 1.2
    }
  }

  /**
   * amount は揺れの強さ。0 なら、歩き・走り・着地・傾きによる画面の揺れをすべて止める。
   * そのとき目の高さは、体を低くしたときだけ、ゆっくり変わる。
   */
  update(dt: number, cat: Cat, now: number, amount: number, low = 0): HeadPose {
    this.low = approach(this.low, low ? 1 : 0, 5, dt)
    if (amount <= 0) {
      for (const s of [this.dip, this.nod, this.tip, this.shift]) s.x = s.v = 0
      this.walk = 0
      return { x: 0, y: -0.062 * this.low, z: 0, pitch: 0, roll: 0 }
    }
    const sp = cat.speed,
      ground = cat.mode === 'ground',
      run = ease((sp - 3.6) / 3),
      g = cat.gait * TAU
    this.walk = approach(this.walk, ground ? Math.min(1, sp / 0.8) : 0, 7, dt)
    const w = this.walk
    // 歩き: 一歩ごとに重みが左右へ移る。走り: 背中がしなり、前半身が大きく上下する
    const swayX = Math.sin(g) * lerp(0.0085, 0.003, run) * w,
      bobY = (Math.cos(g * 2 + 0.5) * 0.0035 * (1 - run) + Math.sin(g + 0.9) * 0.024 * run) * w,
      surge = Math.sin(g + 2.1) * 0.014 * run * w
    const walkRoll = Math.sin(g + 0.4) * lerp(0.021, 0.012, run) * w,
      walkPitch = (Math.sin(g * 2 + 1.2) * 0.005 * (1 - run) + Math.cos(g + 1.0) * 0.052 * run) * w
    // 跳躍: 溜めで頭を下げて引き、押し出しで前へ、下りでは着く所を見る
    let nod = 0.07 * cat.brace,
      back = -0.012 * cat.brace
    if (cat.mode === 'climb') {
      nod = 0.03 * Math.sin(g * 2)
      this.tip.v += Math.sin(g) * 0.55 * Math.min(1, Math.abs(cat.vel.y) * 2) * dt * 6
    } // 引き上げるたびに、体が左右へ振れる
    if (cat.mode === 'gather') {
      const k = ease(cat.phase)
      nod = -0.05 * k
      back = -0.026 * k
    } else if (cat.mode === 'push') {
      nod = 0.05
      back = 0.03
    } else if (cat.mode === 'air') nod = Math.min(0.06, Math.max(-0.16, cat.vel.y * 0.024))
    else if (cat.mode === 'haul') back = -0.03 * (1 - ease((cat.phase - 0.4) / 0.5))
    if (cat.mode === 'haul') nod = -0.1 * ease(cat.phase / 0.6) * (1 - ease((cat.phase - 0.75) / 0.25))
    const dip = this.dip.to(0, 15, 0.62, dt),
      pitch = this.nod.to(nod, 15, 0.7, dt),
      roll = this.tip.to(0, 11, 0.45, dt),
      z = this.shift.to(back, 18, 0.8, dt)
    // 細い足場での釣り合い、静かな呼吸
    const wob = cat.narrow * (Math.sin(now * 2.3) + 0.6 * Math.sin(now * 3.9 + 1)) * (0.35 + 0.65 * w),
      breath = Math.sin(now * 2.6) * 0.0011 * (1 - w)
    return {
      x: (swayX + wob * 0.0028) * amount,
      y: Math.max(-0.13, dip * amount) + (bobY + breath) * amount - cat.crouch * 0.078,
      z: z + surge * amount,
      pitch: (walkPitch + pitch * 0.9) * amount,
      roll: (walkRoll + roll + wob * 0.0075) * amount,
    }
  }
}
