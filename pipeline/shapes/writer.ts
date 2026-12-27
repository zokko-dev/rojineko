import { Coder } from '../../src/props/coder.ts'

/** 書く側の符号。読む側と同じ見積もりを使い、want をそのまま書く。 */
export class Writer extends Coder {
  private readonly out: number[] = []
  private low = 0
  /** ここまでに書いた量（ビット）。値の種類の番号ごとに数える。 */
  readonly spent: number[] = []
  private kind = 0

  constructor() {
    super(new Uint8Array(4))
  }
  override seen(...a: Parameters<Coder['seen']>): void {
    this.kind = a[0]
    super.seen(...a)
  }
  protected override settle(p: number, want: number): number {
    const { range } = this,
      part = (range[1] >>> 16) * p
    this.spent[this.kind] = (this.spent[this.kind] ?? 0) - Math.log2(want ? p / 65536 : 1 - p / 65536)
    if (want) range[1] = part
    else {
      this.low += part
      range[1] -= part
    }
    while (range[1] < 0x1000000) {
      range[1] <<= 8
      this.push()
    }
    return want
  }
  private push(): void {
    const { out } = this
    if (this.low >= 2 ** 32) {
      let k = out.length - 1
      while (out[k] === 255) out[k--] = 0
      out[k]++
      this.low -= 2 ** 32
    }
    out.push(Math.floor(this.low / 2 ** 24))
    this.low = (this.low % 2 ** 24) * 256
  }
  finish(): Uint8Array {
    for (let i = 0; i < 4; i++) this.push()
    return Uint8Array.from(this.out)
  }
}
