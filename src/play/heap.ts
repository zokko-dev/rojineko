import { Vector3, type Vector4 } from 'three'
import { ease } from '../core/math'
import type { Ball, Cloth } from './cloth'
import type { Fold } from './folds'

/** 着地した布が作り置きの形へ移る時間と、はたかれて別の形へ移る時間（秒）。 */
const LAND = 0.5,
  TOSS = 0.42
/** 床からすぐ浮かせる高さ（m）。 */
const THICK = 0.003
/** 踏まれ方を覚える升目の、幅（m）と数。 */
const CELL = 0.016,
  N = 96
/** 床の高さを調べる升目の、幅（m）と数。 */
const GROUND = 0.075,
  M = 33
/** 布が乗り上げる段差の高さ（m）と、低い所へ垂れるときの、いちばん急な傾き。 */
const LEDGE = 0.05,
  STEEP = 2
/** 足を離した後に戻る割合。残りは、踏まれたままつぶれている。 */
const SPRING = 0.35
/** 踏まれて寄るしわの、いちばん高い所（m）。 */
const WRINKLE = 0.016

/**
 * 床に落ちて丸まった、1 枚の布。
 * 落ちてくる間の粗い計算（cloth.ts）から、細かく作り置きした形へなめらかに移り、踏まれた所は、重なりの順を保ったままつぶれる。描画には触れない。
 */
export class Heap {
  readonly nx: number
  readonly ny: number
  /** 点の位置と向き（x・y・z の順）。 */
  readonly pos: Float32Array
  readonly nor: Float32Array
  /** 点ごとの、表と裏の暗がりと、細かいしわの強さ。 */
  readonly shade: Float32Array
  private readonly folds: Fold[]
  private fold: Fold | null = null
  /** 移り始めの形と、移る先の形。 */
  private readonly from: Float32Array
  private readonly goal: Float32Array
  private readonly shadeFrom: Float32Array
  private readonly shadeGoal: Float32Array
  /** 点ごとの、動き出す遅れ（0〜1）。 */
  private readonly late: Float32Array
  /** 移りぐあい（0〜1）と、かかる時間。 */
  private t = 1
  private span = LAND
  private lift = 0
  /** 落ちてくる間の粗い布。移り終えたら手放す。 */
  private falling: Cloth | null = null
  /** 広がりのまん中。升目は、ここを中心に並ぶ。 */
  readonly mid = new Vector3()
  /** 床の升目のまん中。 */
  private readonly origin = new Vector3()
  private readonly ground = new Float32Array(M * M)
  /** 升目ごとの、布のいちばん上の高さ、つぶれ方（1 で元のまま）、足が離れても残るつぶれ方、寄ったしわ、横へのずれ。 */
  private readonly top = new Float32Array(N * N)
  private readonly now = new Float32Array(N * N).fill(1)
  private readonly kept = new Float32Array(N * N).fill(1)
  private readonly crease = new Float32Array(N * N)
  private readonly slide = new Float32Array(N * N * 2)
  /** 動きがおさまってからの時間（秒）。 */
  private quiet = 0

  /** folds は、使ってよい形。大きさの近い物だけを使う。level は、その場所の床の高さ。 */
  constructor(
    folds: Fold[],
    private readonly width: number,
    private readonly height: number,
    private readonly level: (x: number, y: number, z: number) => number,
  ) {
    const apart = (f: Fold) => Math.abs(Math.log(width / f.width)) + Math.abs(Math.log(height / f.height)),
      best = Math.min(...folds.map(apart))
    this.folds = folds.filter((f) => apart(f) < best + 1e-3)
    const { nx, ny } = this.folds[0],
      n = nx * ny
    this.nx = nx
    this.ny = ny
    this.pos = new Float32Array(n * 3)
    this.nor = new Float32Array(n * 3)
    this.shade = new Float32Array(n * 3)
    this.from = new Float32Array(n * 3)
    this.goal = new Float32Array(n * 3)
    this.shadeFrom = new Float32Array(n * 2)
    this.shadeGoal = new Float32Array(n * 2)
    this.late = new Float32Array(n)
  }

  get asleep(): boolean {
    return this.quiet > 0.25
  }
  wake(): void {
    this.quiet = 0
  }

  /** 落ちてきた布を引き継ぐ。 */
  land(cloth: Cloth): void {
    this.falling = cloth
    this.resample(cloth)
    this.aim(new Vector3(), null)
    // 先に床に着いた低い所から、形が決まっていく
    let high = 1e-3
    for (let k = 1; k < this.from.length; k += 3) high = Math.max(high, this.from[k] - this.mid.y)
    for (let k = 0; k < this.late.length; k++) this.late[k] = 0.4 * Math.max(0, (this.from[k * 3 + 1] - this.mid.y) / high)
    this.begin(LAND, 0)
  }

  /** はたかれた。at から順に跳ね、dir の向きへ少しずれて、別の形に丸まる。 */
  swat(at: Vector3, dir: Vector3): void {
    this.falling = null
    this.from.set(this.pos)
    for (let k = 0; k < this.late.length; k++) for (let c = 0; c < 2; c++) this.shadeFrom[k * 2 + c] = this.shade[k * 3 + c]
    this.aim(new Vector3(dir.x, 0, dir.z).setLength(0.11), this.fold)
    for (let k = 0; k < this.late.length; k++)
      this.late[k] = 0.45 * Math.min(1, Math.hypot(this.from[k * 3] - at.x, this.from[k * 3 + 2] - at.z) / 0.8)
    this.begin(TOSS, 0.07)
  }

  private begin(span: number, lift: number): void {
    this.t = 0
    this.span = span
    this.lift = lift
    this.now.fill(1)
    this.kept.fill(1)
    this.crease.fill(0)
    this.slide.fill(0)
    this.wake()
    this.shape()
  }

  /** 移る先を決める。いまの布にいちばん近い形と向きを選ぶ。裏返しに見た形も、同じ布の別の形として使う。not は使わない形。 */
  private aim(shift: Vector3, not: Fold | null): void {
    const { from, mid, nx, ny } = this,
      n = nx * ny
    mid.set(0, 0, 0)
    for (let k = 0; k < n * 3; k += 3) mid.set(mid.x + from[k], mid.y, mid.z + from[k + 2])
    mid.divideScalar(n)
    let best = Infinity,
      use = this.folds[0],
      turn = 0,
      flip = 1
    for (const f of this.folds) {
      if (f === not && this.folds.length > 1) continue
      for (const m of [1, -1]) {
        // 点どうしの隔たりがいちばん小さくなる、水平の向き
        let c = 0,
          s = 0,
          size = 0
        for (let k = 0; k < n * 3; k += 3 * 7) {
          const x = f.pos[k],
            z = f.pos[k + 2] * m,
            X = from[k] - mid.x,
            Z = from[k + 2] - mid.z
          c += x * X + z * Z
          s += z * X - x * Z
          size += x * x + z * z
        }
        const miss = size - 2 * Math.hypot(c, s)
        if (miss < best) [best, use, turn, flip] = [miss, f, Math.atan2(s, c), m]
      }
    }
    this.fold = use
    const { goal, shadeGoal, top } = this,
      scale = Math.sqrt((this.width * this.height) / (use.width * use.height)),
      cos = Math.cos(turn) * scale,
      sin = Math.sin(turn) * scale,
      spots: [number, number][] = []
    for (let k = 0; k < n * 3; k += 3 * 97) {
      const x = use.pos[k],
        z = use.pos[k + 2] * flip
      spots.push([cos * x + sin * z, cos * z - sin * x])
    }
    let high = -Infinity
    for (let k = 1; k < n * 3; k += 3) high = Math.max(high, from[k])
    mid.add(shift)
    this.survey(high)
    this.settle(spots)
    top.fill(0)
    for (let k = 0; k < n; k++) {
      const x = use.pos[k * 3],
        z = use.pos[k * 3 + 2] * flip,
        wx = mid.x + cos * x + sin * z,
        wz = mid.z - sin * x + cos * z,
        h = use.pos[k * 3 + 1] * scale + THICK
      goal[k * 3] = wx
      goal[k * 3 + 1] = this.floor(wx, wz) + h
      goal[k * 3 + 2] = wz
      // 裏返しに見た形では、布の表と裏も入れ替わる
      shadeGoal[k * 2] = use.shade[k * 2 + (flip < 0 ? 1 : 0)]
      shadeGoal[k * 2 + 1] = use.shade[k * 2 + (flip < 0 ? 0 : 1)]
      const i = this.cell(wx, wz)
      if (i >= 0) top[i] = Math.max(top[i], h)
    }
    // 点の間の升目にも、となりの高さを移す
    const was = top.slice()
    for (let i = N; i < N * (N - 1); i++) top[i] = Math.max(was[i], was[i - 1], was[i + 1], was[i - N], was[i + N])
  }

  /** まん中のまわりの、床の高さを調べる。high は、調べ始める高さ。 */
  private survey(high: number): void {
    const { ground, mid } = this
    this.origin.copy(mid)
    for (let j = 0; j < M; j++)
      for (let i = 0; i < M; i++)
        ground[j * M + i] = this.level(mid.x + (i - (M - 1) / 2) * GROUND, high, mid.z + (j - (M - 1) / 2) * GROUND)
  }

  /** 石や段差を避けて、平らな所へまん中をずらす。残った出っ張りには、布は乗り上げず、わきへ寄る。spots は、まん中から見た布の点（x・z）。 */
  private settle(spots: [number, number][]): void {
    const { ground, mid, origin } = this
    let best = Infinity,
      base = 0
    for (let j = -4; j <= 4; j++)
      for (let i = -4; i <= 4; i++) {
        const x = origin.x + i * 0.12,
          z = origin.z + j * 0.12,
          under = spots.map(([a, b]) => this.floor(x + a, z + b)).sort((a, b) => a - b),
          level = under[under.length >> 1],
          rough = under.reduce((sum, h) => sum + Math.min(0.3, Math.abs(h - level)), 0) / under.length + 0.05 * Math.hypot(i, j) * 0.12
        if (rough < best) {
          best = rough
          base = level
          mid.set(x, level, z)
        }
      }
    // 高い所には乗せず、低い所へは、急になり過ぎないように垂らす
    for (let o = 0; o < M * M; o++) ground[o] = Math.min(ground[o], base + LEDGE)
    const drop = STEEP * GROUND
    for (let pass = 0; pass < 2; pass++)
      for (let q = 0; q < M * M; q++) {
        const o = pass ? M * M - 1 - q : q,
          i = o % M,
          j = Math.floor(o / M)
        if (i > 0) ground[o] = Math.max(ground[o], ground[o - 1] - drop)
        if (i + 1 < M) ground[o] = Math.max(ground[o], ground[o + 1] - drop)
        if (j > 0) ground[o] = Math.max(ground[o], ground[o - M] - drop)
        if (j + 1 < M) ground[o] = Math.max(ground[o], ground[o + M] - drop)
      }
  }

  private floor(x: number, z: number): number {
    const { ground, origin } = this,
      a = Math.min(M - 1.001, Math.max(0, (x - origin.x) / GROUND + (M - 1) / 2)),
      b = Math.min(M - 1.001, Math.max(0, (z - origin.z) / GROUND + (M - 1) / 2)),
      i = Math.floor(a),
      j = Math.floor(b),
      o = j * M + i,
      p = a - i,
      q = b - j
    return (ground[o] * (1 - p) + ground[o + 1] * p) * (1 - q) + (ground[o + M] * (1 - p) + ground[o + M + 1] * p) * q
  }

  private cell(x: number, z: number): number {
    const i = Math.round((x - this.mid.x) / CELL + N / 2),
      j = Math.round((z - this.mid.z) / CELL + N / 2)
    return i < 1 || j < 1 || i > N - 3 || j > N - 3 ? -1 : j * N + i
  }

  /** 粗い布の点の間をなめらかにつないで、移り始めの形にする。 */
  private resample({ pos, nx: cx, ny: cy }: Cloth): void {
    const { nx, ny, from } = this,
      weights = (n: number, c: number) =>
        Array.from({ length: n }, (_, i) => {
          const a = (i / (n - 1)) * (c - 1),
            o = Math.min(c - 2, Math.floor(a)),
            t = a - o,
            at = [-1, 0, 1, 2].map((d) => Math.min(c - 1, Math.max(0, o + d))),
            w = [-t * (1 - t) ** 2, 2 - 5 * t * t + 3 * t ** 3, t + 4 * t * t - 3 * t ** 3, -t * t * (1 - t)].map((v) => v / 2)
          return { at, w }
        }),
      U = weights(nx, cx),
      V = weights(ny, cy),
      row = new Float32Array(nx * cy * 3)
    for (let j = 0; j < cy; j++)
      for (let i = 0; i < nx; i++) {
        const { at, w } = U[i]
        for (let c = 0; c < 3; c++) {
          let v = 0
          for (let q = 0; q < 4; q++) v += w[q] * pos[(j * cx + at[q]) * 3 + c]
          row[(j * nx + i) * 3 + c] = v
        }
      }
    for (let j = 0; j < ny; j++) {
      const { at, w } = V[j],
        [a, b, c, d] = at.map((q) => q * nx * 3)
      for (let i = 0; i < nx * 3; i++) from[j * nx * 3 + i] = w[0] * row[a + i] + w[1] * row[b + i] + w[2] * row[c + i] + w[3] * row[d + i]
    }
  }

  /** 足を置いた。まわりの布が足の下へ引き込まれ、足から放射状にしわが寄る。 */
  tread(at: Vector3): void {
    if (this.t < 1) return
    const { mid, crease, slide } = this,
      turn = at.x * 91 + at.z * 57
    for (let j = 1; j < N - 1; j++)
      for (let i = 1; i < N - 1; i++) {
        const dx = mid.x + (i - N / 2) * CELL - at.x,
          dz = mid.z + (j - N / 2) * CELL - at.z,
          d = Math.hypot(dx, dz)
        if (d > 0.17 || d < 1e-4) continue
        const o = j * N + i,
          near = ease((0.17 - d) / 0.1) * ease((d - 0.02) / 0.03),
          ray = Math.abs(Math.sin(Math.atan2(dz, dx) * 4.5 + turn + 14 * d))
        crease[o] = Math.min(0.9, Math.max(-0.5, crease[o] * 0.6 + near * (0.75 * (1 - ray) ** 2 - 0.12)))
        for (const [c, v] of [
          [0, dx],
          [1, dz],
        ]) {
          const s = slide[o * 2 + c] - (v / d) * near * 0.009
          slide[o * 2 + c] = Math.min(0.03, Math.max(-0.03, s))
        }
      }
    this.wake()
  }

  /** 1 コマ進める。balls は猫の体。 */
  step(dt: number, balls: Ball[]): void {
    let busy = false
    if (this.t < 1) {
      this.t = Math.min(1, this.t + dt / this.span)
      if (this.falling) {
        this.falling.step(dt, balls)
        this.resample(this.falling)
      }
      if (this.t === 1) this.falling = null
      busy = true
    }
    if (this.press(dt, balls)) busy = true
    this.quiet = busy ? 0 : this.quiet + dt
    if (busy) this.shape()
  }

  /** 猫の体の下をつぶす。形が変わったら true。 */
  private press(dt: number, balls: Ball[]): boolean {
    const { mid, top, now, kept } = this,
      down = 1 - Math.exp(-34 * dt),
      up = 1 - Math.exp(-5 * dt),
      near = balls.filter(({ c, r }) => Math.hypot(c.x - mid.x, c.z - mid.z) < (N / 2) * CELL + r && Math.abs(c.y - mid.y) < 0.6)
    let moved = 0
    for (let j = 1; j < N - 1; j++)
      for (let i = 1; i < N - 1; i++) {
        const o = j * N + i
        if (top[o] <= 0.012) continue
        let room = Infinity
        const x = mid.x + (i - N / 2) * CELL,
          z = mid.z + (j - N / 2) * CELL
        for (const { c, r } of near) {
          const d = Math.hypot(x - c.x, z - c.z),
            R = r + 0.004
          if (d > R + 0.16) continue
          // 球の下はその底まで、まわりは、なだらかに
          room = Math.min(room, d < R * 0.96 ? c.y - Math.sqrt(R * R - d * d) : c.y - R * 0.28 + (d - R * 0.96) * 1.1)
        }
        const fit = room === Infinity ? 1 : Math.min(1, Math.max(0.05, (room - this.floor(x, z)) / top[o]))
        kept[o] = Math.min(kept[o], fit + (1 - fit) * SPRING)
        const goal = Math.min(fit, kept[o]),
          step = (goal - now[o]) * (goal < now[o] ? down : up)
        now[o] += step
        moved = Math.max(moved, Math.abs(step) * top[o])
      }
    return moved > 0.0002
  }

  /** 点の位置と向きを求める。 */
  private shape(): void {
    const { from, goal, pos, shade, shadeFrom, shadeGoal, late, t, mid, now, crease, slide } = this,
      n = late.length,
      done = t >= 1
    for (let k = 0; k < n; k++) {
      const o = k * 3,
        w = done ? 1 : ease(Math.min(1, Math.max(0, (t - late[k]) / 0.55))),
        x = from[o] + (goal[o] - from[o]) * w,
        z = from[o + 2] + (goal[o + 2] - from[o + 2]) * w,
        y = from[o + 1] + (goal[o + 1] - from[o + 1]) * w + (done ? 0 : this.lift * Math.sin(Math.PI * w)),
        a = Math.min(N - 2.001, Math.max(1, (x - mid.x) / CELL + N / 2)),
        b = Math.min(N - 2.001, Math.max(1, (z - mid.z) / CELL + N / 2)),
        i = Math.floor(a),
        j = Math.floor(b),
        p = a - i,
        q = b - j,
        c = j * N + i,
        w0 = (1 - p) * (1 - q),
        w1 = p * (1 - q),
        w2 = (1 - p) * q,
        w3 = p * q,
        flat = now[c] * w0 + now[c + 1] * w1 + now[c + N] * w2 + now[c + N + 1] * w3,
        fold = crease[c] * w0 + crease[c + 1] * w1 + crease[c + N] * w2 + crease[c + N + 1] * w3,
        low = this.floor(x, z),
        e = c * 2
      pos[o] = x + slide[e] * w0 + slide[e + 2] * w1 + slide[e + N * 2] * w2 + slide[e + N * 2 + 2] * w3
      const h = Math.max(0, y - low) * flat
      pos[o + 1] = low + h + fold * Math.min(h, WRINKLE)
      pos[o + 2] = z + slide[e + 1] * w0 + slide[e + 3] * w1 + slide[e + N * 2 + 1] * w2 + slide[e + N * 2 + 3] * w3
      if (done) {
        shade[o] = shadeGoal[k * 2]
        shade[o + 1] = shadeGoal[k * 2 + 1]
        shade[o + 2] = 1
      } else {
        shade[o] = shadeFrom[k * 2] + (shadeGoal[k * 2] - shadeFrom[k * 2]) * w
        shade[o + 1] = shadeFrom[k * 2 + 1] + (shadeGoal[k * 2 + 1] - shadeFrom[k * 2 + 1]) * w
        shade[o + 2] = this.falling ? w : 1
      }
    }
    this.face()
  }

  private face(): void {
    const { nx, ny, pos, nor } = this
    for (let j = 0; j < ny; j++) {
      const up = (j > 0 ? -nx : 0) * 3,
        down = (j + 1 < ny ? nx : 0) * 3
      for (let i = 0; i < nx; i++) {
        const o = (j * nx + i) * 3,
          l = o - (i > 0 ? 3 : 0),
          r = o + (i + 1 < nx ? 3 : 0),
          ax = pos[r] - pos[l],
          ay = pos[r + 1] - pos[l + 1],
          az = pos[r + 2] - pos[l + 2],
          bx = pos[o + down] - pos[o + up],
          by = pos[o + down + 1] - pos[o + up + 1],
          bz = pos[o + down + 2] - pos[o + up + 2],
          x = by * az - bz * ay,
          y = bz * ax - bx * az,
          z = bx * ay - by * ax,
          s = 1 / (Math.sqrt(x * x + y * y + z * z) || 1)
        nor[o] = x * s
        nor[o + 1] = y * s
        nor[o + 2] = z * s
      }
    }
  }

  /** p にいちばん近い点までの距離。 */
  distance(p: Vector3): number {
    const { pos } = this
    let best = Infinity
    for (let k = 0; k < pos.length; k += 6) best = Math.min(best, (pos[k] - p.x) ** 2 + (pos[k + 1] - p.y) ** 2 + (pos[k + 2] - p.z) ** 2)
    return Math.sqrt(best)
  }

  /** 広がりのまん中を out に書く。戻り値は、いちばん高い点の高さ。 */
  middle(out: Vector3): number {
    let top = -Infinity
    for (let k = 1; k < this.pos.length; k += 3) top = Math.max(top, this.pos[k])
    out.copy(this.mid)
    return top
  }

  /** 広がりを、長い向きに 3 つに分けて囲む円。x・y・z がまん中、w が半径（m）。 */
  spread(out: Vector4[]): void {
    const { pos, mid } = this
    let xx = 0,
      zz = 0,
      xz = 0
    for (let k = 0; k < pos.length; k += 3 * 23) {
      const x = pos[k] - mid.x,
        z = pos[k + 2] - mid.z
      xx += x * x
      zz += z * z
      xz += x * z
    }
    const a = 0.5 * Math.atan2(2 * xz, xx - zz),
      far = Math.sqrt((xx + zz) / (pos.length / 69)) * 0.55
    for (let i = 0; i < 3; i++) {
      const spots: Vector3[] = [],
        at = new Vector3()
      for (let k = 0; k < pos.length; k += 3 * 23) {
        const d = (pos[k] - mid.x) * Math.cos(a) + (pos[k + 2] - mid.z) * Math.sin(a)
        if (i === (d < -far ? 0 : d > far ? 2 : 1)) spots.push(new Vector3(pos[k], mid.y, pos[k + 2]))
      }
      for (const p of spots) at.addScaledVector(p, 1 / spots.length)
      const reach = spots.map((p) => p.distanceTo(at)).sort((p, q) => p - q)
      out[i].set(at.x, at.y, at.z, reach[Math.floor(reach.length * 0.9)] ?? 0)
    }
  }

  /** at の真上から見て、いちばん上の布の高さ。布がなければ null。 */
  over(at: Vector3, slack = 0.018): number | null {
    const { pos } = this
    let top: number | null = null
    for (let k = 0; k < pos.length; k += 3)
      if (Math.abs(pos[k] - at.x) < slack && Math.abs(pos[k + 2] - at.z) < slack && (top === null || pos[k + 1] > top)) top = pos[k + 1]
    return top
  }
}
