import type { Vector3 } from 'three'
import { approach } from '../core/math'

/** 家の出入口。at は戸のまん中、in は家の中へ向かう向き（x, z）。 */
export interface DoorDef {
  at: [number, number, number]
  in: [number, number]
}
/** 家の中の人がたてる音。step は足音で far は戸からの距離（m）、open・shut は引き戸が開く・閉まる。 */
export type Indoor = { type: 'step'; door: DoorDef; far: number } | { type: 'open' | 'shut'; door: DoorDef }

/** 物が当たる音の大きさ（ぶつかる速さ 1 m/s あたり。1 が、鉢の割れる音）。ない物は、だれも気にしない。 */
const LOUD: Record<string, number> = {
  can: 0.13,
  jouro: 0.16,
  pot: 0.12,
  vase: 0.1,
  cone: 0.11,
  paint: 0.17,
  trowel: 0.13,
  planter: 0.1,
  tub: 0.12,
}
export const loudness = (what: string, speed: number): number => Math.min(1, (LOUD[what] ?? 0) * speed)

/** これより小さい音では、何も起きない。 */
const HEARD = 0.4
/** 家の中へ届く距離（m）。大きな音ほど遠くまで届く。 */
const REACH = 9
/** 慣れが半分になるまでの、おおよその秒数。鳥と、家の人。 */
const FORGET = 110,
  FORGIVE = 200
/** 人が続けて出てくるまでに、あける秒数。 */
const APART = 45

/** 人の動きの段取り。 */
type Scene = 'none' | 'wait' | 'come' | 'watch' | 'go'

/**
 * 大きな音をたてた後の静けさと、家の中の人の気配。音にも描画にも触れない。
 * 鳥と虫が黙り、家の近くなら足音が近づいて、引き戸が少し開いて止まる。じっとしていれば、やがて戸が閉まり、足音は遠ざかる。
 * 同じことを続けると慣れるので、起きる見込みはだんだん下がり、しばらく静かにしていると元に戻る。
 */
export class Hush {
  /** 鳥や虫の声が消えている度合い（0〜1）。 */
  level = 0
  scene: Scene = 'none'
  /** このコマで、家の中の人がたてた音。 */
  readonly stirs: Indoor[] = []
  private hold = 0
  private bored = 0
  private weary = 0
  private apart = 0
  private door: DoorDef | null = null
  private left = 0
  private steps = 0
  private far = 0
  /** 見られている間に、猫が静かにしていた秒数。 */
  private calm = 0

  constructor(
    private readonly doors: DoorDef[],
    private readonly rnd: () => number,
  ) {}

  /** p で、power（0〜1）の大きさの音がした。 */
  loud(p: Vector3, power: number): void {
    if (power < HEARD) return
    // 見られている最中にまた音をたてたら、立ち去るのが遅くなる
    if (this.scene === 'watch' || this.scene === 'come') {
      this.calm = 0
      this.hold = Math.max(this.hold, 2)
      return
    }
    if (this.rnd() > 1.5 * power * Math.exp(-0.75 * this.bored)) return
    this.bored++
    this.hold = Math.max(this.hold, 0.7 + 1.3 * power + 0.5 * this.rnd())
    if (this.scene !== 'none' || this.apart > 0) return
    let near = REACH * (0.55 + 0.45 * power),
      door: DoorDef | null = null
    for (const d of this.doors) {
      const r = Math.hypot(p.x - d.at[0], p.y - d.at[1], p.z - d.at[2])
      if (r < near) {
        near = r
        door = d
      }
    }
    if (!door || this.rnd() > 1.4 * Math.exp(-0.8 * this.weary)) return
    this.weary++
    this.door = door
    this.scene = 'wait'
    this.left = 1.1 + 0.9 * this.rnd()
  }

  /** speed は猫の速さ（m/s）。 */
  update(dt: number, speed: number): void {
    this.stirs.length = 0
    this.bored *= 0.5 ** (dt / FORGET)
    this.weary *= 0.5 ** (dt / FORGIVE)
    this.apart -= dt
    this.hold -= dt
    const quiet = this.hold > 0 || this.scene !== 'none'
    // ふっと止み、ゆっくり戻る
    this.level = approach(this.level, quiet ? 1 : 0, quiet ? 9 : 0.45, dt)
    if (this.level < 0.004) this.level = 0
    if (this.scene === 'none') return
    const door = this.door!
    this.left -= dt
    if (this.scene === 'watch') {
      this.calm = speed < 0.3 ? this.calm + dt : Math.max(0, this.calm - 0.5 * dt)
      // 動き回っていても、いつまでも立ってはいない
      if (this.calm < 4 && this.left > -7) return
      this.stirs.push({ type: 'shut', door })
      this.scene = 'go'
      this.left = 0.9
      this.steps = 6 + Math.floor(3 * this.rnd())
      this.far = 0.7
      return
    }
    if (this.left > 0) return
    if (this.scene === 'wait') {
      this.scene = 'come'
      this.steps = 5 + Math.floor(3 * this.rnd())
      this.far = 0.6 + 0.62 * this.steps
    }
    if (this.steps > 0) {
      this.stirs.push({ type: 'step', door, far: this.far })
      this.steps--
      this.far += this.scene === 'come' ? -0.62 : 0.62
      this.left = (this.scene === 'come' ? 0.44 : 0.54) + 0.05 * this.rnd()
      return
    }
    if (this.scene === 'come') {
      this.stirs.push({ type: 'open', door })
      this.scene = 'watch'
      this.left = 2.5 + 2 * this.rnd()
      this.calm = 0
    } else {
      this.scene = 'none'
      this.apart = APART
      this.hold = 0.6
    }
  }
}
