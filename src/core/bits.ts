/**
 * 0 か 1 かの並びを、出やすさに合わせて短く書く（算術符号）。gzip より縮むが、1 つずつ計算するので遅い。小さくて縮みにくいデータに使う。
 * 出やすさは、読み書きしながら、その場で覚えていく。読む側と書く側で同じ順に同じ計算をするので、表を添える必要はない。
 */

/** 0 の出やすさの表。場面ごとに 1 つ使う。速く覚える値と、ゆっくり覚える値の、平均を使う。 */
export class Odds {
  private readonly quick: Uint16Array
  private readonly slow: Uint16Array
  constructor(size: number) {
    this.quick = new Uint16Array(size).fill(1 << 15)
    this.slow = new Uint16Array(size).fill(1 << 15)
  }
  /** 0 の出やすさ（1〜4095。4096 で必ず 0）。 */
  zero(i: number): number {
    return Math.min(Math.max((this.quick[i] + this.slow[i]) >> 5, 1), 4095)
  }
  learn(i: number, bit: number): void {
    const to = bit ? 0 : 65535
    this.quick[i] += (to - this.quick[i]) >> 5
    this.slow[i] += (to - this.slow[i]) >> 7
  }
}

/** 0 か 1 かを 1 つ進める。書く側は bit を渡し、読む側は渡さない。どちらも、その値を返す。 */
export interface Bits {
  next(odds: Odds, i: number, bit?: number): number
}

export class Reader implements Bits {
  private range = 0xffffffff
  private code = 0
  private at = 0
  private readonly bytes: Uint8Array
  constructor(bytes: Uint8Array) {
    this.bytes = bytes
    for (let i = 0; i < 5; i++) this.shift()
  }
  private shift(): void {
    this.code = ((this.code << 8) | (this.bytes[this.at++] ?? 0)) >>> 0
  }
  next(odds: Odds, i: number): number {
    const edge = (this.range >>> 12) * odds.zero(i),
      bit = this.code < edge ? 0 : 1
    if (bit) {
      this.code -= edge
      this.range -= edge
    } else this.range = edge
    for (; this.range < 1 << 24; this.range = (this.range << 8) >>> 0) this.shift()
    odds.learn(i, bit)
    return bit
  }
}

export class Writer implements Bits {
  private readonly bytes: number[] = []
  private low = 0
  private range = 0xffffffff
  /** 桁上がりで変わるかもしれないので、まだ書いていないバイトと、その後に続く 255 の数。 */
  private held = 0
  private full = 0
  private shift(): void {
    if (this.low < 0xff000000 || this.low >= 2 ** 32) {
      const carry = this.low >= 2 ** 32 ? 1 : 0
      this.bytes.push((this.held + carry) & 255)
      for (; this.full; this.full--) this.bytes.push((255 + carry) & 255)
      this.held = (this.low >>> 24) & 255
    } else this.full++
    this.low = (this.low & 0xffffff) * 256
  }
  next(odds: Odds, i: number, bit: number): number {
    const edge = (this.range >>> 12) * odds.zero(i)
    if (bit) {
      this.low += edge
      this.range -= edge
    } else this.range = edge
    for (; this.range < 1 << 24; this.range = (this.range << 8) >>> 0) this.shift()
    odds.learn(i, bit)
    return bit
  }
  /** 書き終える。 */
  end(): Uint8Array {
    for (let i = 0; i < 5; i++) this.shift()
    return Uint8Array.from(this.bytes)
  }
}
