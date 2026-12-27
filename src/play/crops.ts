import { Vector2, Vector3 } from 'three'
import { clamp } from '../core/math'
import type { Collider } from '../core/collider'
import { STAGES } from './cabbage'
import { Mend } from './mend'

/** 畑に踏み込む猫。fall は、このコマで着地したときの落ちる速さ（着地していなければ 0）。 */
export interface Tread {
  pos: Vector3
  vel: Vector3
  fall: number
  grounded: boolean
}
/** power は 0〜1 の勢い、gain は進んだ段の数、dir は力の向き（水平）。 */
export interface CropEvent {
  crop: Cabbage
  gain: number
  power: number
  dir: Vector3
}

/** 傷みがこの値に届くと、次の段階へ進む。 */
const LIMITS = [0.25, 0.95, 1.9]
/** 前足や体の太さ（m）。 */
const FOOT = 0.05
/** 1 段つぶれるのにかかる時間（秒）。 */
const CRUSH = 0.075

/** 歩く・走る速さ（m/s）から、踏んだときの傷み。忍び足で少しへこみ、全力ならひと踏みでつぶれる。 */
export const trample = (speed: number): number => 0.22 + 0.135 * speed
/** 着地の速さ（m/s）から、傷み。軽く跳び乗ればつぶれ、塀から飛び降りれば、ばらばらになる。 */
export const stomp = (fall: number): number => 0.5 + 0.37 * fall
/** 前足ではたいたときの傷み。 */
export const SWAT = 0.5
export const stageOf = (harm: number): number => LIMITS.filter((v) => harm >= v).length

/** キャベツ 1 つ。 */
export class Cabbage {
  harm = 0
  /** 描く段階。stage へ、短い間に追いつく。 */
  shown = 0
  /** ぶつかられて傾く量（m）と、その速さ。ばねのように揺れて戻る。 */
  readonly lean = new Vector2()
  private readonly sway = new Vector2()
  /** 猫が上にいる。1 回踏むごとに 1 度だけ傷むようにする。 */
  under = false
  readonly mend = new Mend()

  constructor(
    readonly pos: Vector3,
    readonly size: number,
    /** 南北に畝の肩が落ちている畑なら true。平らな台の上なら false。 */
    readonly ridge: boolean,
    /** 東へ 1 m 進むと上がる高さ。 */
    readonly slope: number,
  ) {}

  get stage(): number {
    return Math.min(stageOf(this.harm), this.most)
  }
  /** 台の上では、かけらが台からはみ出して浮かないよう、つぶれた所で止める。 */
  private get most(): number {
    return this.ridge ? STAGES - 1 : 2
  }
  get still(): boolean {
    return this.shown === this.stage && this.lean.lengthSq() < 1e-7 && this.sway.lengthSq() < 1e-6
  }

  shove(x: number, z: number): void {
    this.sway.set(clamp(this.sway.x + x, -1.2, 1.2), clamp(this.sway.y + z, -1.2, 1.2))
  }

  /** 揺れと、つぶれていく途中を進める。 */
  move(dt: number): void {
    this.shown = Math.min(this.stage, this.shown + dt / CRUSH)
    // つぶれるほど、ばねの力を失う
    const stiff = 620,
      damp = 15 + 14 * this.shown
    for (let left = Math.min(dt, 0.05); left > 0; left -= 1 / 240) {
      const h = Math.min(left, 1 / 240)
      this.sway.addScaledVector(this.lean, -stiff * h).multiplyScalar(Math.exp(-damp * h))
      this.lean.addScaledVector(this.sway, h)
    }
    if (this.lean.lengthSq() < 1e-7 && this.sway.lengthSq() < 1e-4) {
      this.lean.set(0, 0)
      this.sway.set(0, 0)
    }
  }

  heal(): void {
    this.harm = this.shown = 0
    this.under = false
    this.lean.set(0, 0)
    this.sway.set(0, 0)
  }
}

/** 畑と店先のキャベツ。踏む・跳び乗る・はたくと、勢いに応じてつぶれる。描画には触れない。 */
export class Crops {
  readonly list: Cabbage[]
  readonly events: CropEvent[] = []
  /** このコマで、もとに戻った株。 */
  readonly healed: Cabbage[] = []
  private readonly d = new Vector3()

  constructor(col: Collider, defs: { p: [number, number, number]; size: number }[]) {
    const down = new Vector3(0, -1, 0),
      level = (x: number, y: number, z: number) => col.raycast(new Vector3(x, y + 0.3, z), down, 0.6)
    this.list = defs.map(({ p: [x, y, z], size }) => {
      const at = level(x, y, z),
        east = level(x + 0.15, y, z)?.point.y ?? y,
        west = level(x - 0.15, y, z)?.point.y ?? y,
        ridge = at?.tag === 'soil',
        top = ridge ? at.point.y : y
      return new Cabbage(new Vector3(x, top - 0.004, z), size, ridge, ridge ? (east - west) / 0.3 : 0)
    })
  }

  update(dt: number, cat: Tread, lost: (p: Vector3, mend: Mend) => boolean): void {
    this.events.length = this.healed.length = 0
    for (const c of this.list) {
      this.step(c, cat)
      if (!c.still) c.move(dt)
      if (c.harm > 0 && lost(c.pos, c.mend)) {
        c.heal()
        this.healed.push(c)
      }
    }
  }

  private step(c: Cabbage, cat: Tread): void {
    const { d } = this
    d.subVectors(cat.pos, c.pos)
    const flat = Math.hypot(d.x, d.z),
      height = c.size * (c.stage > 1 ? 0.7 : 1.7)
    if (flat > c.size * 2.2 + FOOT || d.y > height || d.y < -0.25) {
      c.under = false
      return
    }
    const speed = Math.hypot(cat.vel.x, cat.vel.z)
    // 外葉に触れるだけでも、葉は揺れる
    if (speed > 0.2 && c.stage < 2) c.shove(cat.vel.x * 0.09, cat.vel.z * 0.09)
    if (flat > c.size * 0.95 + FOOT) {
      if (flat > c.size * 1.25 + FOOT) c.under = false
      return
    }
    if (cat.fall > 1.2) this.hurt(c, stomp(cat.fall), cat.vel)
    else if (!c.under && speed > 0.15) this.hurt(c, trample(speed), cat.vel)
    c.under = true
  }

  /** 前足ではたく。at から dir へ reach だけ伸ばす。当たったら true。 */
  swat(at: Vector3, dir: Vector3, reach: number): boolean {
    let hit = false
    for (const c of this.list) {
      const mid = this.d.copy(c.pos).setY(c.pos.y + c.size * (c.stage > 1 ? 0.3 : 0.85)),
        t = clamp(mid.clone().sub(at).dot(dir), 0, reach),
        gap = mid.distanceTo(at.clone().addScaledVector(dir, t))
      if (gap > c.size * 1.05 + FOOT) continue
      this.hurt(c, SWAT, dir.clone().multiplyScalar(2.5))
      hit = true
    }
    return hit
  }

  private hurt(c: Cabbage, harm: number, push: Vector3): void {
    const before = c.stage
    c.harm = Math.min(c.harm + harm, 2.4)
    const dir = new Vector3(push.x, 0, push.z),
      v = dir.length()
    if (v > 1e-3) dir.divideScalar(v)
    c.shove(dir.x * Math.min(1, 0.25 + v * 0.2), dir.z * Math.min(1, 0.25 + v * 0.2))
    this.events.push({ crop: c, gain: c.stage - before, power: clamp(harm / 1.6, 0.15, 1), dir })
  }
}
