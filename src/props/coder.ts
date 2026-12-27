/**
 * 数を、起こりやすさの見積もりで短く書く符号（算術符号）。小物と木の形（world/props.bin）に使う。
 * 値を 2 択の列に直し、その 1 つずつの確率を、いくつかの手がかり（すぐ前の値、まわりの大きさなど）ごとに覚えておいて混ぜる。
 * 混ぜ方も、当たり外れを見ながら直していく。書く側（pipeline/shapes/writer.ts）も、同じこのプログラムを動かす。
 * 四則だけで計算するので、どの機械でも、書く側と読む側の見積もりが必ずそろう。
 */

/** 手がかりを覚える表の大きさ（2 の何乗）と、一度に使える手がかりの数。 */
const ROOM = 20,
  MOST = 8
/** 確率（16 ビット）の上 12 ビットから、対数の目盛り ln(p / (1 − p)) へ。どの機械でも同じ値になるように、足し算で積み上げる。 */
const STRETCH = new Float32Array(4096),
  /** その逆。−12〜12 を 4096 に分ける。 */
  SQUASH = new Uint16Array(4096),
  GRID = 4096 / 24
for (let i = 2048, s = 0; i < 4096; i++) {
  const step = (a: number) => 1 / 4096 / ((a / 4096) * (1 - a / 4096))
  s += step(i + 0.25) / 2
  STRETCH[i] = s
  STRETCH[4095 - i] = -s
  s += step(i + 0.75) / 2
}
for (let i = 0; i < 4096; i++) {
  let e = 1 - (i / GRID - 12) / 4096
  for (let k = 0; k < 12; k++) e *= e
  SQUASH[i] = Math.min(Math.max(65536 / (1 + e), 16), 65520)
}
/** 見積もりを直す速さ。はじめは大きく、見るほど小さくする。 */
const LAST = 30,
  RATE = Int32Array.from({ length: LAST + 1 }, (_, n) => 65536 / (n + 1.6))

/** 2 つの数を混ぜて、手がかりの番号にする。 */
export const blend = (a: number, b: number): number => {
  const h = Math.imul(a, 0x9e3779b1) ^ Math.imul(b + 0x7f4a7c15, 0x85ebca6b)
  return Math.imul(h ^ (h >>> 15), 0xc2b2ae35)
}
/** 大きさの桁数（0 は 0、1 は 1、2〜3 は 2…）。 */
export const digits = (v: number): number => 32 - Math.clz32(v < 0 ? -v : v)

/** 中身を確かめる値（FNV-1a）。 */
export function stamp(bytes: Uint8Array): number {
  let h = 0x811c9dc5
  for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 0x01000193)
  return h >>> 0
}

export class Coder {
  private readonly clue = new Int32Array(MOST)
  private readonly slot = new Int32Array(MOST)
  private readonly lean = new Float32Array(MOST)
  private count = 0
  private readonly odds = new Uint16Array(1 << ROOM).fill(32768)
  private readonly met = new Uint8Array(1 << ROOM)
  private readonly weights = new Float32Array(1024 * MOST).fill(0.3)
  /** 読んでいる値と、いまの幅。 */
  protected readonly range = new Uint32Array([0, 0xffffffff])
  private readonly bytes: Uint8Array
  private at = 4

  constructor(bytes: Uint8Array) {
    this.bytes = bytes
    for (let i = 0; i < 4; i++) this.range[0] = (this.range[0] << 8) | bytes[i]
  }

  /** 0 か 1 を決める。p は 1 になる確率（16 ビット）。書く側は、ここを差し替えて、書きたい値 want を返す。 */
  protected settle(p: number, _want: number): number {
    const { range, bytes } = this,
      part = (range[1] >>> 16) * p,
      hit = range[0] < part ? 1 : 0
    if (hit) range[1] = part
    else {
      range[0] -= part
      range[1] -= part
    }
    while (range[1] < 0x1000000) {
      range[1] <<= 8
      range[0] = (range[0] << 8) | bytes[this.at++]
    }
    return hit
  }

  /** 手がかりを入れる。値か 2 択を 1 つ読む前に呼ぶ。kind は値の種類の番号で、ほかの手がかりと必ず組にする。 */
  seen(kind: number, a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0): void {
    const { clue } = this
    clue[0] = blend(kind, 0x77)
    clue[1] = blend(kind + 0x100, a)
    clue[2] = blend(kind + 0x200, b)
    clue[3] = blend(kind + 0x300, c)
    clue[4] = blend(kind + 0x400, d)
    clue[5] = blend(kind + 0x500, e)
    clue[6] = blend(kind + 0x600, f)
    clue[7] = blend(kind + 0x700, g)
    this.count = arguments.length
  }

  /** 2 択を 1 つ。mix は混ぜ方の番号、node は、1 つの値の中の何番めの 2 択か。want は書く側だけが使う。 */
  bit(want: number, mix: number, node: number): number {
    const { clue, slot, lean, odds, met, weights, count } = this,
      w = mix * MOST,
      turn = Math.imul(node, 0x2545f491)
    let dot = 0
    for (let i = 0; i < count; i++) {
      const k = Math.imul(clue[i] + turn, 0x9e3779b1) >>> (32 - ROOM),
        s = STRETCH[odds[k] >> 4]
      slot[i] = k
      lean[i] = s
      dot += s * weights[w + i]
    }
    const x = (dot * GRID + 2048.5) | 0,
      p = SQUASH[x < 0 ? 0 : x > 4095 ? 4095 : x],
      hit = this.settle(p, want),
      miss = ((hit << 16) - p) * (0.012 / 65536),
      goal = hit ? 65535 : 0
    for (let i = 0; i < count; i++) {
      const k = slot[i],
        n = met[k],
        o = odds[k]
      weights[w + i] += miss * lean[i]
      odds[k] = o + (((goal - o) * RATE[n]) >> 16)
      if (n < LAST) met[k] = n + 1
    }
    return hit
  }

  /** 符号の付いた整数。0 か、符号、桁数、上の 3 桁までを見積もり、残りの桁はそのまま書く。混ぜ方の番号は、mix から 13 個使う。 */
  value(want: number, mix: number): number {
    if (!this.bit(want ? 1 : 0, mix, 1)) return 0
    const minus = this.bit(want < 0 ? 1 : 0, mix + 1, 2),
      size = Math.abs(want)
    let n = 1
    while (this.bit(size >> n ? 1 : 0, mix + 2 + Math.min(n, 7), 3 + n)) n++
    let v = 1
    for (let i = n - 2; i >= 0; i--) {
      const top = n - 2 - i
      v = v * 2 + (top < 3 ? this.bit((size >> i) & 1, mix + 10 + top, 64 + n * 8 + v) : this.settle(32768, (size >> i) & 1))
    }
    return minus ? -v : v
  }
}
