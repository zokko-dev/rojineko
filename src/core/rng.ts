/** 種が同じなら、いつも同じ並びになる乱数。 */
export class Rng {
  private s: number
  constructor(seed: number) {
    this.s = seed
  }
  /** 0〜1。 */
  next(): number {
    this.s = (this.s * 48271) % 2147483647
    return this.s / 2147483647
  }
  span(a: number, b: number): number {
    return a + (b - a) * this.next()
  }
  /** 平均 0、標準偏差 1 の釣り鐘形。 */
  gauss(): number {
    return Math.sqrt(-2 * Math.log(this.next() + 1e-9)) * Math.cos(6.2831853 * this.next())
  }
}
