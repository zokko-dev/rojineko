/**
 * 作り置きの、床に落ちて丸まった布の形。形を作るのは pipeline/folds.py、配る形に縮めるのは pipeline/parcel.mjs。
 * となりの点から次の点を予想し、予想から外れた量だけを、出やすさに合わせた長さで書く（bits.ts）。中身は 1 ビットも変わらない。
 */
import { Odds, Reader, Writer, type Bits } from '../core/bits.ts'

/** 点は nx × ny の格子で、まん中が原点、y が床からの高さ。 */
export interface Fold {
  nx: number
  ny: number
  /** 広げたときの幅と丈（m）。 */
  width: number
  height: number
  pos: Float32Array
  /** 点ごとの、表の側と裏の側の暗がり（0 が開けた所、1 が折り目の奥）。 */
  shade: Float32Array
}

/** 点ごとの値の数。x・y・z（0.25 mm 刻み）と、DARK 番目からの、表と裏の暗がり（0〜255）。 */
const LANES = 5,
  DARK = 3
/** 予想に使う、先に読んだ点までの行と列の隔たり。 */
const NEAR = [
  [-1, 0],
  [0, -1],
  [-1, -1],
  [-1, 1],
  [-2, 0],
  [0, -2],
  [-2, -1],
  [-1, -2],
  [-2, 1],
  [-1, 2],
  [-2, 2],
  [-2, -2],
]
/**
 * 値ごとの、予想の重み（64 分の 1）。はじめの 11 個は、NEAR の 2 番目からの点と、1 番目の点との差に掛ける。
 * 残りは、同じ点の先に読んだ値に掛ける。x・y・z では、その値が平らな面からどれだけ外れたか、暗がりでは、表の側と NEAR のはじめの 3 点との差。
 * 配っている形から、最小二乗で求めた。形が変わっても、縮み方が少し変わるだけで、正しく戻る。
 */
const WEIGHTS = [
  [88, -87, 11, -3, -31, 11, 26, -18, 1, 4, 0],
  [90, -90, 8, -16, -33, 29, 31, -13, 3, 3, -9, 0],
  [91, -85, 13, -7, -32, 19, 26, -18, 0, 4, -4, 0, -1],
  [66, -12, 11, -6, -15, 1, -4, -7, 5, 0, 5],
  [62, -14, 13, -1, -12, -2, -3, -8, 4, -1, 4, 2, 3, -2],
]
/** まわりの外れ方を分ける段の数と、外れた量の桁の数の上限。 */
const LEVELS = 32,
  DIGITS = 20

/** 予想から外れた量の書き方。値の種類（lane）と、まわりの外れ方（level）ごとに、出やすさを覚える。 */
class Misses {
  private readonly length = new Odds(LANES * LEVELS * DIGITS)
  private readonly digit = new Odds(LANES * DIGITS * DIGITS)
  private readonly sign = new Odds(LANES)

  /** 外れた量を 1 つ読む。書くときは off を渡す。 */
  next(bits: Bits, lane: number, level: number, off = 0): number {
    const size = Math.abs(off),
      count = 32 - Math.clz32(size)
    // 2 進数の桁の数を「まだあるか」の繰り返しで、続けて、いちばん上の 1 より下の桁を順に書く
    let digits = 0
    while (digits < DIGITS - 1 && bits.next(this.length, (lane * LEVELS + level) * DIGITS + digits, +(digits < count))) digits++
    if (!digits) return 0
    let value = 1
    for (let d = digits - 2; d >= 0; d--) {
      const place = digits - 2 - d // 上の 2 桁は偏りが大きいので、前の桁によっても分ける
      value =
        value * 2 +
        bits.next(this.digit, (lane * DIGITS + digits) * DIGITS + (place === 1 ? DIGITS - 2 + (value & 1) : place), (size >> d) & 1)
    }
    return bits.next(this.sign, lane, +(off < 0)) ? -value : value
  }
}

/** 布 1 枚分の、点ごとの値。v は LANES 個ずつ並ぶ。known なら書き、そうでなければ読んで v に入れる。左上から順に、先に読んだ点から予想し、外れた量だけを書く。 */
function walk(bits: Bits, misses: Misses, nx: number, v: Int32Array, known: boolean): void {
  /** 外れた量の大きさ。 */
  const missed = new Int32Array(v.length),
    near = new Int32Array(NEAR.length),
    of = (list: Int32Array, n: number, lane: number) => (near[n] < 0 ? 0 : list[near[n] + lane])
  for (let i = 0; i < v.length; i += LANES) {
    const x = (i / LANES) % nx,
      y = (i / LANES - x) / nx,
      before = x ? i - LANES : i - nx * LANES
    // 端の外は、いちばん近い端の点で代える。それもまだ読んでいなければ、左（左の端では上）の点を使う
    NEAR.forEach(([dy, dx], n) => {
      const j = (Math.max(y + dy, 0) * nx + Math.min(Math.max(x + dx, 0), nx - 1)) * LANES
      near[n] = j < i ? j : before
    })
    let spread = 0 // 同じ点の、先に読んだ値の外れ方
    for (let k = 0; k < LANES; k++) {
      if (k === DARK) spread = 0
      const guess = predict(v, i, k, of),
        busy =
          1 +
          4 * (of(missed, 0, k) + of(missed, 1, k)) +
          2 * (of(missed, 2, k) + of(missed, 3, k) + spread) +
          of(missed, 4, k) +
          of(missed, 5, k),
        high = 31 - Math.clz32(busy),
        level = Math.min(high * 2 + (high ? (busy >> (high - 1)) & 1 : 0), LEVELS - 1), // 1.5 倍ほどごとに 1 段
        off = misses.next(bits, k, level, known ? v[i + k] - guess : 0)
      v[i + k] = guess + off
      missed[i + k] = Math.abs(off)
      spread += missed[i + k]
    }
  }
}

/** 点 i の k 番目の値の予想。of(v, n, k) は、NEAR の n 番目の点の値。 */
function predict(v: Int32Array, i: number, k: number, of: (list: Int32Array, n: number, lane: number) => number): number {
  const w = WEIGHTS[k],
    base = of(v, 0, k)
  let sum = 32,
    at = 0
  for (let n = 1; n < NEAR.length; n++) sum += w[at++] * (of(v, n, k) - base)
  if (k < DARK) for (let j = 0; j < k; j++) sum += w[at++] * (v[i + j] - of(v, 0, j) - of(v, 1, j) + of(v, 2, j))
  else for (let n = 0; at < w.length; n++) sum += w[at++] * (v[i + DARK] - of(v, n, DARK))
  const guess = base + (sum >> 6)
  return k < DARK ? guess : Math.min(Math.max(guess, 0), 255)
}

/** 見出し。並びは [数, 0, 0, 0]、形ごとに [nx, ny, 幅, 丈]（4 バイトの小数）。 */
function sizes(data: ArrayBuffer): number[][] {
  const [count] = new Float32Array(data, 0, 1)
  return Array.from({ length: count }, (_, f) => [...new Float32Array(data, 16 + f * 16, 4)])
}

/** 配る形に縮める。data は pipeline/folds.py が書く folds.bin で、見出しの後に、点ごとの x・y・z（2 バイトずつ）と暗がり 2 つ（1 バイトずつ）が並ぶ。 */
export function packFolds(data: ArrayBuffer): Uint8Array {
  const list = sizes(data),
    head = 16 + list.length * 16,
    bits = new Writer(),
    misses = new Misses()
  let at = head
  for (const [nx, ny] of list) {
    const n = nx * ny,
      xyz = new Int16Array(data, at, n * 4),
      dark = new Uint8Array(data, at, n * 8),
      v = Int32Array.from({ length: n * LANES }, (_, i) => {
        const k = i % LANES,
          p = (i - k) / LANES
        return k < DARK ? xyz[p * 4 + k] : dark[p * 8 + 3 + k]
      })
    walk(bits, misses, nx, v, true)
    at += n * 8
  }
  const body = bits.end(),
    out = new Uint8Array(head + body.length)
  out.set(new Uint8Array(data, 0, head))
  out.set(body, head)
  return out
}

/** 縮めた形をほどく。 */
export function openFolds(data: ArrayBuffer): Fold[] {
  const list = sizes(data),
    bits = new Reader(new Uint8Array(data, 16 + list.length * 16)),
    misses = new Misses()
  return list.map(([nx, ny, width, height]) => {
    const n = nx * ny,
      v = new Int32Array(n * LANES),
      pos = new Float32Array(n * 3),
      shade = new Float32Array(n * 2)
    walk(bits, misses, nx, v, false)
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < 3; c++) pos[i * 3 + c] = v[i * LANES + c] / 4000
      for (let c = 0; c < 2; c++) shade[i * 2 + c] = v[i * LANES + DARK + c] / 255
    }
    return { nx, ny, width, height, pos, shade }
  })
}
