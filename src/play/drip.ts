import { clamp, ease } from '../core/math'

/** 上げる・垂らす・振る・休む・もう一度振る・下ろす、の区切り（秒）。 */
const LIFT = 0.34,
  HANG = 0.72,
  FIRST = 1.12,
  REST = 1.38,
  SECOND = 1.74,
  DOWN = 2.05
/** 振る速さ（回/秒）。 */
const BEAT = 9.5
/** 立ち止まってから上げるまでと、反対の足に替えるまでの秒数。 */
const WAIT = 0.65,
  SWAP = 0.3
/** これより乾いていれば、振らない（0〜1）。 */
const BOTHERED = 0.3

/**
 * 濡れた前足を振るしぐさ。乾いた所で立ち止まると、片足を上げ、少し垂らしてから、2 回に分けて振る。まだ濡れていれば、反対の足も振る。
 * 動き出したら、すぐにやめる。描画には触れない。
 */
export class Drip {
  /** 上げている足（0 左、1 右）。上げていなければ -1。 */
  leg = -1
  /** 足を上げている度合い（0〜1）。 */
  up = 0
  /** 振っている足先の向き（-1〜1）。 */
  swing = 0
  private t = 0
  private wait = WAIT
  private next = 0

  /** すぐにやめて、足を下ろす。はたくときは、前足を譲る。 */
  stop(): void {
    this.leg = -1
    this.up = this.swing = 0
    this.wait = WAIT
  }

  /** wet は足の濡れ具合（0〜1）、calm は乾いた所で立ち止まっているか。戻り値は、しずくが落ちる（drop）、しぶきが飛ぶ（spray）、振り終えた（done）。 */
  update(dt: number, wet: number, calm: boolean): 'drop' | 'spray' | 'done' | null {
    if (!calm) {
      this.stop()
      return null
    }
    if (this.leg < 0) {
      if (wet < BOTHERED || (this.wait -= dt) > 0) return null
      this.leg = this.next
      this.next = 1 - this.next
      this.t = 0
    }
    const was = this.t,
      t = (this.t += dt),
      passed = (at: number) => was < at && t >= at,
      shaking = (t > HANG && t < FIRST) || (t > REST && t < SECOND)
    this.up = ease(t / LIFT) * (1 - ease((t - SECOND - 0.05) / (DOWN - SECOND - 0.05)))
    const from = t < REST ? HANG : REST,
      to = t < REST ? FIRST : SECOND,
      beat = (at: number) => Math.floor((at - from) * BEAT * 2)
    // 振り始めと振り終わりは小さく
    this.swing = shaking ? Math.sin((t - from) * BEAT * Math.PI * 2) * clamp(Math.min(t - from, to - t) * 14, 0, 1) : 0
    if (t >= DOWN) {
      this.leg = -1
      this.up = this.swing = 0
      this.wait = SWAP
      return 'done'
    }
    if (shaking && was > from && beat(t) !== beat(was)) return 'spray'
    return passed(LIFT + 0.08) || passed(LIFT + 0.27) || passed(FIRST + 0.12) ? 'drop' : null
  }
}
