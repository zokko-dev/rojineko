/** 足の裏に付く物。 */
export type Grime = 'paint' | 'mud'
/** 足を置いた所。paint はペンキの中、earth は土、lawn は草で隠れて跡の見えない所。 */
export type Under = 'paint' | 'earth' | 'lawn' | 'hard'

/** これより薄い跡は付けない。 */
const FAINT = 0.04

/**
 * 足の裏の汚れ。ペンキを踏むとたっぷり付き、1 歩ごとに薄れて、25 歩ほどで消える。
 * 土の上を歩くと少しずつ泥が付き、硬い所に出てから十数歩、だんだん薄い跡になる。描画には触れない。
 */
export class Feet {
  paint = 0
  mud = 0

  /** 1 歩。戻り値は、そこに付く跡の種類と濃さ（0〜1）。付かなければ null。 */
  step(under: Under): { grime: Grime; amount: number } | null {
    if (under === 'paint') {
      this.paint = 1
      this.mud = 0
      return null
    }
    const { paint, mud } = this
    // 土や草の上では、ペンキは早く落ちる
    this.paint = Math.max(0, paint * (under === 'hard' ? 0.93 : 0.9) - 0.012)
    if (under === 'earth') this.mud = Math.min(1, mud + 0.22)
    else this.mud *= under === 'lawn' ? 0.9 : 0.83
    if (under === 'lawn') return null
    if (paint > FAINT) return { grime: 'paint', amount: paint }
    if (under === 'hard' && mud > 2 * FAINT) return { grime: 'mud', amount: mud * 0.95 }
    return null
  }
}
