/**
 * 筋を付けた砂利の区画。rect は x0・x1・z0・z1（m）、y は面の高さ。
 * stones は、まわりに輪の筋を付ける石の、まん中（x・z）と、半分の大きさ（m）。
 */
export interface RakeDef {
  rect: [number, number, number, number]
  y: number
  stones: [x: number, z: number, w: number, d: number][]
}
/** 升目の一辺（m）。 */
const CELL = 0.02
/** 平らな高さを表す値。 */
const LEVEL = 128

/**
 * 掃き清めた砂利の、乱れぐあい。描画には触れない。
 * data は、升目ごとに [筋の残り, 砂利の高さ]。筋の残りは 255 が掃いたまま、高さは 128 が平ら。
 */
export class Furrows {
  readonly cols: number
  readonly rows: number
  readonly data: Uint8Array
  /** 掃いた後に、踏まれたか。 */
  messy = false

  constructor(private readonly def: RakeDef) {
    const [x0, x1, z0, z1] = def.rect
    this.cols = Math.round((x1 - x0) / CELL)
    this.rows = Math.round((z1 - z0) / CELL)
    this.data = new Uint8Array(this.cols * this.rows * 2)
    this.sweep()
  }

  /** 掃き直す。 */
  sweep(): void {
    for (let i = 0; i < this.data.length; i += 2) {
      this.data[i] = 255
      this.data[i + 1] = LEVEL
    }
    this.messy = false
  }

  /** その場所の、筋の残り（0〜1）。区画の外は 0。 */
  order(x: number, z: number): number {
    const i = Math.floor((x - this.def.rect[0]) / CELL),
      j = Math.floor((z - this.def.rect[2]) / CELL)
    return i < 0 || j < 0 || i >= this.cols || j >= this.rows ? 0 : this.data[(j * this.cols + i) * 2] / 255
  }

  /**
   * 猫が x・z を通った。4 本の足が次々に着くので、少し進むたびに、左右交互に踏む。
   * 踏んだら、その場所と、砂利を蹴り上げた勢い（0〜1）を返す。
   */
  pass(x: number, z: number, yaw: number, speed: number): { x: number; z: number; run: number } | null {
    const moved = Math.hypot(x - this.lastX, z - this.lastZ)
    if (moved < 0.12 + 0.015 * speed) return null
    this.lastX = x
    this.lastZ = z
    // 離れた所から来たときは、はじめの 1 歩を数えるだけにする
    if (moved > 0.6) return null
    this.side = -this.side
    const at = {
      x: x + Math.cos(yaw) * 0.028 * this.side,
      z: z - Math.sin(yaw) * 0.028 * this.side,
      run: Math.min(1, Math.max(0, (speed - 2.4) / 3.6)),
    }
    this.tread(at.x, at.z, yaw, speed)
    return at
  }
  private lastX = Infinity
  private lastZ = Infinity
  private side = 1

  /** 足が離れた。歩くと足の形だけつぶれ、走ると砂利を後ろへ蹴り出して、大きく崩れる。yaw は進む向き、speed は速さ（m/s）。 */
  tread(x: number, z: number, yaw: number, speed: number): void {
    const run = Math.min(1, Math.max(0, (speed - 2.4) / 3.6)),
      wide = 0.05 + 0.08 * run,
      long = 0.06 + 0.16 * run,
      // 走るほど、荒れた所のまん中が後ろへずれる
      back = 0.07 * run,
      [fx, fz] = [-Math.sin(yaw), -Math.cos(yaw)],
      cx = x - fx * back - this.def.rect[0],
      cz = z - fz * back - this.def.rect[2],
      far = long * 1.7
    this.messy = true
    for (let j = Math.max(0, Math.floor((cz - far) / CELL)); j < Math.min(this.rows, (cz + far) / CELL); j++)
      for (let i = Math.max(0, Math.floor((cx - far) / CELL)); i < Math.min(this.cols, (cx + far) / CELL); i++) {
        const dx = (i + 0.5) * CELL - cx,
          dz = (j + 0.5) * CELL - cz,
          a = (dx * fx + dz * fz) / long,
          b = (dx * -fz + dz * fx) / wide,
          e = Math.hypot(a, b) + 0.22 * Math.sin(i * 12.9 + j * 78.2) * (0.6 + run)
        if (e > 1.6) continue
        const k = (j * this.cols + i) * 2,
          flat = Math.min(1, (1.6 - e) * 1.7),
          // まん中が沈み、押しのけた分が縁（走ったときは後ろ側）に寄る
          push = e < 0.9 ? -70 - 20 * run : (1.6 - e) * (62 + 60 * run) * (1 - 0.6 * run * Math.sign(a))
        this.data[k] = Math.max(0, this.data[k] - 255 * flat)
        this.data[k + 1] = Math.min(255, Math.max(0, this.data[k + 1] + (LEVEL + push - this.data[k + 1]) * flat))
      }
  }
}
