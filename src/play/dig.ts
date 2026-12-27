import { Vector3 } from 'three'
import { ease } from '../core/math'
import { Mend } from './mend'

/** 掘った穴 1 つ。depth は掘れぐあい（0〜1）。 */
export interface Hole {
  at: Vector3
  normal: Vector3
  /** 掘っていた猫の向き。盛り土は、その手前にできる。 */
  yaw: number
  depth: number
  seed: number
  readonly mend: Mend
}

/** 1 かきにかかる秒数と、土に当たる時期（割合）。 */
const STROKE = 0.27,
  BITE = 0.42
/** 1 かきで掘れる分。深いほど掘りにくい。 */
const BITES = 0.13
/** 残しておく穴の数と、これより近ければ同じ穴を掘り続ける距離（m）。穴を描くのは重いので、多くはできない。 */
export const ROOM = 6
const SAME = 0.11
/** 上限を超えたとき、新しい穴を 1 かき掘るごとに、いちばん遠い穴が埋まる分。 */
const FILL = 0.2
/** 体から穴までの距離（m）。 */
export const AHEAD = 0.175

/** 土を掘る。左右の前足で、交互にかく。描画には触れない。 */
export class Dig {
  readonly holes: Hole[] = []
  /** 掘っている穴。掘っていなければ null。 */
  hole: Hole | null = null
  /** 使っている前足（0 左、1 右）と、足の裏の位置。 */
  leg = 0
  readonly paw = new Vector3()
  /** 掘っている向き（水平）。 */
  readonly dir = new Vector3(0, 0, -1)
  private t = 0
  private bitten = false
  /** 上限を超えたので、埋めている穴。 */
  private filling: Hole | null = null

  constructor(private readonly rnd: () => number) {}

  /** at を掘り始める。近くに穴があれば、その続きを掘る。 */
  begin(at: Vector3, normal: Vector3, yaw: number): void {
    let h = this.holes.find((q) => q.at.distanceTo(at) < SAME)
    if (!h) {
      h = { at: at.clone(), normal: normal.clone(), yaw, depth: 0, seed: this.rnd() * 20, mend: new Mend() }
      const far = () => this.holes.reduce((a, q) => (a.at.distanceTo(at) >= q.at.distanceTo(at) ? a : q))
      if (this.holes.length > ROOM) this.drop(this.filling ?? far())
      if (this.holes.length === ROOM) this.filling = far()
      this.holes.push(h)
    }
    // 埋めかけの穴を掘り直したら、そのまま残す
    if (h === this.filling) this.filling = null
    this.hole = h
    this.t = 0
    this.bitten = false
  }
  end(): void {
    this.hole = null
  }
  private drop(h: Hole): void {
    this.holes.splice(this.holes.indexOf(h), 1)
    if (h === this.filling) this.filling = null
  }

  /** 遠くで見えない間に、埋め戻す。lost は、その場所を戻してよいか。埋めた穴があれば true。 */
  heal(lost: (p: Vector3, mend: Mend) => boolean): boolean {
    const n = this.holes.length
    for (const h of [...this.holes]) if (lost(h.at, h.mend)) this.drop(h)
    return this.holes.length < n
  }

  /** cat は足もとの位置、yaw は向き。土をかいたコマにだけ true。 */
  update(dt: number, cat: Vector3, yaw: number): boolean {
    const h = this.hole
    if (!h) return false
    this.t += dt / STROKE
    if (this.t >= 1) {
      this.t -= 1
      this.leg = 1 - this.leg
      this.bitten = false
    }
    this.dir.set(-Math.sin(yaw), 0, -Math.cos(yaw))
    // 前へ伸ばし、土に突き立てて、手前へかく
    const { t } = this,
      side = this.leg ? 1 : -1,
      out = t < BITE ? 0.07 + 0.15 * ease(t / BITE) : 0.22 - 0.15 * ease((t - BITE) / (1 - BITE)),
      up = t < BITE ? 0.045 * Math.sin((Math.PI * t) / BITE) : -0.028 * h.depth * Math.sin((Math.PI * (t - BITE)) / (1 - BITE)),
      wide = 0.018 * side
    this.paw.set(
      cat.x - Math.sin(yaw) * out + Math.cos(yaw) * wide,
      h.at.y + up + 0.004,
      cat.z - Math.cos(yaw) * out - Math.sin(yaw) * wide,
    )
    if (this.bitten || t < BITE) return false
    this.bitten = true
    h.depth = Math.min(1, h.depth + BITES * (1 - 0.65 * h.depth))
    const old = this.filling
    if (old && (old.depth -= FILL) <= 0) this.drop(old)
    return true
  }
}
