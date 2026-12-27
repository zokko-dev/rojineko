import { Vector3 } from 'three'

/** 点の間隔の目安（m）。1.5 × 1.25 m のシーツで、およそ 550 点になる。 */
const GAP = 0.062
const G = 9.81,
  SUB = 1 / 240
/** 布の厚み（m）。 */
const THICK = 0.004

/** 布に触れる球。猫の体や前足。 */
export interface Ball {
  c: Vector3
  r: number
  v: Vector3
}

/**
 * 1 枚の布。点を格子に並べ、隣との長さを保つように動かす（位置を直接直す解き方）。
 * u は幅の向き（0〜1）、v は上から下（0〜1）。上の段の何点かを、洗濯ばさみのように留めておける。描画には触れない。
 */
export class Cloth {
  readonly nx: number
  readonly ny: number
  /** 点の位置と、1 つ前の位置。x・y・z の順。 */
  readonly pos: Float32Array
  private readonly old: Float32Array
  private readonly pinned: Uint8Array
  /** 点ごとの、真下の床の高さと、それを調べた場所。 */
  private readonly floor: Float32Array
  private readonly seen: Float32Array
  private readonly links: { a: number; b: number; length: number; stiff: number }[] = []
  /** 最後に触られてからの時間（秒）。 */
  private since = 0
  /** 動きがおさまってからの時間（秒）。 */
  private quiet = 0
  /** もとの形。洗濯ばさみが全部残っている間は、少しずつここへ戻る。外れたら null にする。 */
  home: Float32Array | null
  private left = 0

  /** at は、u・v から、はじめの位置を求める。level は、その場所の真下の床の高さ。 */
  constructor(
    readonly width: number,
    readonly height: number,
    at: (u: number, v: number, out: Vector3) => Vector3,
    private readonly level: (x: number, y: number, z: number) => number,
  ) {
    const nx = (this.nx = Math.max(5, Math.round(width / GAP) + 1)),
      ny = (this.ny = Math.max(5, Math.round(height / GAP) + 1)),
      n = nx * ny,
      p = new Vector3()
    this.pos = new Float32Array(n * 3)
    this.pinned = new Uint8Array(n)
    this.floor = new Float32Array(n)
    this.seen = new Float32Array(n * 2).fill(Infinity)
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i,
          u = i / (nx - 1),
          v = j / (ny - 1)
        at(u, v, p).toArray(this.pos, k * 3)
      }
    this.old = this.pos.slice()
    this.home = this.pos.slice()
    const link = (a: number, b: number, stiff: number) => {
      const w = nx - 1,
        h = ny - 1,
        dx = (((b % nx) - (a % nx)) * width) / w,
        dy = ((Math.floor(b / nx) - Math.floor(a / nx)) * height) / h
      this.links.push({ a, b, length: Math.hypot(dx, dy), stiff })
    }
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i
        if (i + 1 < nx) link(k, k + 1, 1)
        if (j + 1 < ny) link(k, k + nx, 1)
        if (i + 1 < nx && j + 1 < ny) {
          link(k, k + nx + 1, 0.35)
          link(k + 1, k + nx, 0.35)
        }
        // 1 つ飛ばしのつながりが、折れ曲がりにくさになる
        if (i + 2 < nx) link(k, k + 2, 0.05)
        if (j + 2 < ny) link(k, k + 2 * nx, 0.05)
      }
  }

  get asleep(): boolean {
    return this.quiet > 0.7
  }
  wake(): void {
    this.quiet = this.since = 0
  }

  /** 上の段の点を、u の位置で留める。 */
  pin(u: number): void {
    this.pinned[Math.round(u * (this.nx - 1))] = 1
  }
  /** u の位置の留めを外す。 */
  release(u: number): void {
    this.pinned[Math.round(u * (this.nx - 1))] = 0
    this.home = null
    this.wake()
  }

  /** p から半径 r（m）の中の点を、v（m/s）の向きへはじく。 */
  flick(p: Vector3, r: number, v: Vector3): void {
    for (let k = 0; k < this.pos.length / 3; k++) {
      const d = Math.hypot(this.pos[k * 3] - p.x, this.pos[k * 3 + 1] - p.y, this.pos[k * 3 + 2] - p.z)
      if (d > r || this.pinned[k]) continue
      const w = (1 - (d / r) ** 2) * SUB
      this.old[k * 3] -= v.x * w
      this.old[k * 3 + 1] -= v.y * w
      this.old[k * 3 + 2] -= v.z * w
    }
    this.wake()
  }

  /** p にいちばん近い点までの距離。 */
  distance(p: Vector3): number {
    let best = Infinity
    for (let k = 0; k < this.pos.length; k += 3)
      best = Math.min(best, (this.pos[k] - p.x) ** 2 + (this.pos[k + 1] - p.y) ** 2 + (this.pos[k + 2] - p.z) ** 2)
    return Math.sqrt(best)
  }

  /** 床からの高さの平均（m）。 */
  aloft(): number {
    let sum = 0
    for (let k = 0; k < this.floor.length; k++) sum += this.pos[k * 3 + 1] - this.floor[k]
    return sum / this.floor.length
  }

  /** いちばん高い点の高さと、広がりのまん中。 */
  middle(out: Vector3): number {
    let top = -Infinity
    out.set(0, 0, 0)
    for (let k = 0; k < this.pos.length; k += 3) {
      out.x += this.pos[k]
      out.y += this.pos[k + 1]
      out.z += this.pos[k + 2]
      top = Math.max(top, this.pos[k + 1])
    }
    out.divideScalar(this.pos.length / 3)
    return top
  }

  step(dt: number, balls: Ball[]): void {
    this.left = Math.min(this.left + dt, 0.05)
    this.feel()
    this.since += dt
    let fast = 0
    while (this.left >= SUB) {
      this.left -= SUB
      fast = this.sub(balls)
    }
    // わずかに震え続けることがある。時間がたつほど大目に見る
    this.quiet = fast < 0.05 + 0.05 * Math.max(0, this.since - 2.5) ** 2 ? this.quiet + dt : 0
  }

  /** 床の高さを調べ直す。前に調べた所から 4 cm 以上ずれた点だけでよい。 */
  private feel(): void {
    const { pos, seen, floor } = this
    for (let k = 0; k < floor.length; k++) {
      const x = pos[k * 3],
        z = pos[k * 3 + 2]
      if (Math.abs(x - seen[k * 2]) < 0.04 && Math.abs(z - seen[k * 2 + 1]) < 0.04) continue
      seen[k * 2] = x
      seen[k * 2 + 1] = z
      floor[k] = this.level(x, pos[k * 3 + 1], z)
    }
  }

  /** 1 刻み進める。戻り値は、いちばん速い点の速さ（m/s）。 */
  private sub(balls: Ball[]): number {
    const { pos, old, pinned, floor, home } = this,
      n = pinned.length
    // 空気の重さで、落ちる速さも揺れも、すぐにおさまる
    const keep = Math.exp(-1.7 * SUB)
    let fast = 0
    for (let k = 0; k < n; k++) {
      if (pinned[k]) continue
      const i = k * 3
      let vx = (pos[i] - old[i]) * keep,
        vy = (pos[i + 1] - old[i + 1]) * keep - G * SUB * SUB,
        vz = (pos[i + 2] - old[i + 2]) * keep
      const v = Math.hypot(vx, vy, vz) / SUB
      if (v > 6) {
        vx *= 6 / v
        vy *= 6 / v
        vz *= 6 / v
      }
      old[i] = pos[i]
      old[i + 1] = pos[i + 1]
      old[i + 2] = pos[i + 2]
      pos[i] += vx
      pos[i + 1] += vy
      pos[i + 2] += vz
    }
    for (const { a, b, length, stiff } of this.links) {
      const i = a * 3,
        j = b * 3,
        dx = pos[j] - pos[i],
        dy = pos[j + 1] - pos[i + 1],
        dz = pos[j + 2] - pos[i + 2],
        L = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6,
        wa = pinned[a] ? 0 : 1,
        wb = pinned[b] ? 0 : 1
      if (!wa && !wb) continue
      // 縮むのは、布がたるんでしわになるだけなので、弱くしか戻さない
      const s = ((L - length) / L) * (L < length ? stiff * 0.45 : stiff) * (1 / (wa + wb))
      if (wa) {
        pos[i] += dx * s
        pos[i + 1] += dy * s
        pos[i + 2] += dz * s
      }
      if (wb) {
        pos[j] -= dx * s
        pos[j + 1] -= dy * s
        pos[j + 2] -= dz * s
      }
    }
    if (home) for (let i = 0; i < pos.length; i++) pos[i] += (home[i] - pos[i]) * 0.0035
    for (let k = 0; k < n; k++) {
      if (pinned[k]) continue
      const i = k * 3
      for (const { c, r, v } of balls) {
        const dx = pos[i] - c.x,
          dy = pos[i + 1] - c.y,
          dz = pos[i + 2] - c.z,
          d = Math.sqrt(dx * dx + dy * dy + dz * dz)
        if (d >= r + THICK || d < 1e-6) continue
        const out = (r + THICK - d) / d
        pos[i] += dx * out
        pos[i + 1] += dy * out
        pos[i + 2] += dz * out
        // 触れた所は、猫と一緒に引きずられる
        old[i] += (pos[i] - v.x * SUB - old[i]) * 0.35
        old[i + 2] += (pos[i + 2] - v.z * SUB - old[i + 2]) * 0.35
      }
      const low = floor[k] + THICK
      if (pos[i + 1] < low) {
        pos[i + 1] += (low - pos[i + 1]) * 0.5
        // 床とのこすれで、横へはほとんど滑らない
        old[i] += (pos[i] - old[i]) * 0.34
        old[i + 1] = pos[i + 1]
        old[i + 2] += (pos[i + 2] - old[i + 2]) * 0.34
      }
      fast = Math.max(fast, Math.abs(pos[i] - old[i]) + Math.abs(pos[i + 1] - old[i + 1]) + Math.abs(pos[i + 2] - old[i + 2]))
    }
    return fast / SUB
  }
}
