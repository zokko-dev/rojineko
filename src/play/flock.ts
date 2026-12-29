import { Quaternion, Vector3 } from 'three'
import type { Collider } from '../core/collider'
import { approach, clamp, ease, lerp } from '../core/math'
import { Rng } from '../core/rng'

type V3 = [number, number, number]
/** 降りられる場所。ground は円の中、edge は塀や縁の上の線、wire は垂れた電線。高さは真下の面に合わせる（wire 以外）。 */
export type PerchDef = { kind: 'ground'; at: V3; r: number } | { kind: 'edge'; a: V3; b: V3 } | { kind: 'wire'; a: V3; b: V3; sag: number }
export interface FlockDef {
  name: string
  count: number
  perches: PerchDef[]
}
/** 鳥から見た猫。 */
export interface Threat {
  pos: Vector3
  speed: number
  crouch: number
  asleep: boolean
  /** 草むらに隠れている度合い（0〜1）。省くと、丸見え。 */
  hidden?: number
}
export type BirdEvent = { type: 'flutter' | 'chirp' | 'alarm'; pos: Vector3; power: number }

export interface Pose {
  headYaw: number
  headPitch: number
  headRoll: number
  lean: number
  low: number
  open: number
  flap: number
  lag: number
  tuck: number
  tail: number
  fluff: number
}

const { max, min, sin, cos, exp, PI, abs, hypot, atan2 } = Math
const wrap = (a: number) => atan2(sin(a), cos(a))
const DOWN = new Vector3(0, -1, 0),
  UP = new Vector3(0, 1, 0)
const qa = new Quaternion(),
  qb = new Quaternion(),
  va = new Vector3(),
  vb = new Vector3()

interface Path {
  p: Vector3[]
  len: number
  t: number
  time: number
  delay: number
  toYaw: number
  /** 羽音の大きさ 0〜1。 */ power: number
  spot: Vector3
  n: Vector3
  bound: number
}

/**
 * 猫がどれだけ怖いか。逃げる距離（m）。
 * 立って歩けば 2 m ほど、全力なら 5 m 以上、身を低くしてゆっくりなら 35 cm ほどまで寄れる。
 */
export function fleeRadius(cat: Threat): number {
  if (cat.asleep) return 0.16
  const quiet = cat.crouch > 0.4 && cat.speed < 1.3
  return (quiet ? 0.26 + cat.speed * 0.1 : 0.8 + cat.speed * 0.62) * (1 - 0.45 * (cat.hidden ?? 0))
}
/** 気づいて身構える距離（m）。草むらに伏せていれば、姿が見えないので、ずっと近くまで気づかれない。 */
export const alertRadius = (cat: Threat): number => fleeRadius(cat) * 1.7 + 0.75 * (1 - 0.7 * (cat.hidden ?? 0))

export class Bird {
  readonly pos = new Vector3()
  readonly rot = new Quaternion()
  yaw = 0
  readonly pose: Pose = { headYaw: 0, headPitch: 0, headRoll: 0, lean: 0, low: 0, open: 0, flap: 0, lag: 0, tuck: 0, tail: 0, fluff: 0 }
  /** 緊張。1 を超えると飛び立つ。 */
  fear = 0
  path: Path | null = null
  readonly bold: number
  readonly size: number
  private act: 'look' | 'peck' | 'hop' | 'preen' | 'puff' = 'look'
  private clock = 0
  private count = 0
  private beat = 0
  private wantYaw = 0
  private wantPitch = 0
  private wantRoll = 0
  private readonly from = new Vector3()
  private readonly to = new Vector3()
  private hopT = -1
  private yawTo = 0
  private yawFrom = 0
  private phase: number
  private bank = 0
  private climb = 0
  spot = new Vector3()
  n = new Vector3(0, 1, 0)

  constructor(readonly flock: Flock) {
    this.bold = 0.8 + this.rnd() * 0.45
    this.size = 0.95 + this.rnd() * 0.1
    this.clock = this.rnd() * 2
    this.phase = this.rnd() * 6
  }

  private rnd(): number {
    return this.flock.sky.rnd()
  }

  get flying(): boolean {
    return this.path !== null && this.path.delay <= 0
  }

  sit(p: Vector3, n: Vector3, yaw: number): void {
    this.pos.copy(p)
    this.spot.copy(p)
    this.n.copy(n)
    this.yaw = yaw
    this.path = null
  }

  update(dt: number, cat: Threat): void {
    if (this.path) {
      const was = this.path.delay
      this.path.delay -= dt
      if (this.path.delay <= 0) {
        if (was > 0) this.flock.say('flutter', this.pos, this.path.power)
        this.fly(dt)
        return
      }
    }
    this.perched(dt, cat)
    // 傾いた屋根でも、体は起こしておく
    qa.setFromUnitVectors(UP, va.copy(UP).lerp(this.n, 0.55).normalize())
    this.rot.setFromAxisAngle(UP, this.yaw).premultiply(qa)
  }

  // ---------------------------------------------------------------- とまっている間
  private perched(dt: number, cat: Threat): void {
    const P = this.pose,
      d = va.subVectors(cat.pos, this.pos).length(),
      Ra = alertRadius(cat) / this.bold,
      near = clamp((Ra - d) / Ra, 0, 1)
    // 見られている間に猫が動くほど緊張し、じっとしていれば落ち着く
    const rate = near > 0 && !cat.asleep ? near * (0.05 + cat.speed * (cat.crouch > 0.4 ? 0.62 : 1.5)) : 0
    this.fear = clamp(this.fear + (rate > 0.03 ? rate : -0.22 / this.bold) * dt, 0, 1.5)
    const tense = this.fear > 0.32 || (near > 0.35 && cat.speed > 1.4)
    P.open = approach(P.open, 0, 22, dt)
    P.tuck = approach(P.tuck, 0, 25, dt)
    P.flap *= exp(-dt * 20)
    P.lag *= exp(-dt * 20)
    this.clock -= dt
    if (this.hopT >= 0) this.hop(dt)
    else if (tense) {
      // 頭を上げて固まり、片目で猫を見る
      this.act = 'look'
      const bear = wrap(atan2(cat.pos.x - this.pos.x, cat.pos.z - this.pos.z) - this.yaw),
        side = bear >= 0 ? 1 : -1
      if (this.clock <= 0) {
        this.wantYaw = clamp(bear - side * 0.75 + (this.rnd() - 0.5) * 0.3, -1.5, 1.5)
        this.wantPitch = 0.2 + this.rnd() * 0.12
        this.wantRoll = (this.rnd() - 0.5) * 0.2
        this.clock = 0.25 + this.rnd() * 0.7
        if (this.rnd() < 0.3) P.tail = 0.25
      }
      this.ease(dt, -0.26 - 0.12 * this.fear, 0, 0)
    } else if (this.act === 'peck') this.peck(dt)
    else {
      if (this.clock <= 0) this.choose()
      const preen = this.act === 'preen',
        puff = this.act === 'puff'
      if (preen) {
        this.wantPitch = -0.75 + sin(this.phase + this.clock * 21) * 0.16
        this.wantRoll = 0.5 * Math.sign(this.wantYaw)
      }
      this.ease(dt, preen ? 0.12 : puff ? -0.05 : 0, puff ? 0.45 : preen ? 0.2 : 0, puff ? 1 : preen ? 0.6 : 0.12)
      if (puff && this.clock > 0.7) P.headRoll = sin(this.clock * 60) * 0.35
    }
    P.tail *= exp(-dt * 9)
  }

  private ease(dt: number, lean: number, low: number, fluff: number): void {
    // 首はすばやく止まり、体はゆっくり
    const P = this.pose
    P.headYaw = approach(P.headYaw, this.wantYaw, 34, dt)
    P.headPitch = approach(P.headPitch, this.wantPitch, 34, dt)
    P.headRoll = approach(P.headRoll, this.wantRoll, 34, dt)
    P.lean = approach(P.lean, lean, 9, dt)
    P.low = approach(P.low, low, 9, dt)
    P.fluff = approach(P.fluff, fluff, 4, dt)
  }

  private choose(): void {
    const r = this.rnd(),
      ground = this.flock.def.perches[this.flock.at].kind === 'ground'
    const start = (a: Bird['act'], t: number) => {
      this.act = a
      this.clock = t
    }
    if (r < (ground ? 0.3 : 0.1)) {
      start('peck', 0)
      this.count = 2 + ((this.rnd() * 5) | 0)
      this.beat = 0
      this.wantYaw = (this.rnd() - 0.5) * 0.4
    } else if (r < (ground ? 0.56 : 0.22)) {
      this.act = 'hop'
      this.count = 1 + ((this.rnd() * 4) | 0)
      this.leapOn()
    } else if (r < 0.62) {
      start('preen', 1.6 + this.rnd() * 2.5)
      this.wantYaw = (this.rnd() < 0.5 ? -1 : 1) * (1.9 + this.rnd() * 0.5)
    } else if (r < 0.67) {
      start('puff', 0.9 + this.rnd() * 1.5)
      this.wantYaw = 0
      this.wantPitch = 0.05
      this.wantRoll = 0
    } else {
      // 首だけを、かくっと動かす
      start('look', 0.22 + this.rnd() * this.rnd() * 2.2)
      this.wantYaw = clamp((this.rnd() - 0.5) * 2.6, -1.3, 1.3)
      this.wantPitch = (this.rnd() - 0.35) * 0.35
      this.wantRoll = this.rnd() < 0.22 ? (this.rnd() < 0.5 ? -0.5 : 0.5) : (this.rnd() - 0.5) * 0.12
      if (this.rnd() < 0.12) this.pose.tail = 0.35
      if (this.rnd() < 0.1) this.flock.say('chirp', this.pos, 0.5 + this.rnd() * 0.5)
    }
  }

  private peck(dt: number): void {
    const P = this.pose
    this.beat += dt / 0.24
    const t = this.beat % 1,
      down = t < 0.36 ? ease(t / 0.36) : 1 - ease((t - 0.36) / 0.5)
    P.lean = lerp(0.12, 0.76, down)
    P.low = lerp(0.25, 0.8, down)
    P.headPitch = lerp(-0.05, -0.62, down)
    P.headYaw = approach(P.headYaw, this.wantYaw, 30, dt)
    P.headRoll *= exp(-dt * 20)
    P.fluff *= exp(-dt * 4)
    if (this.beat >= this.count) {
      this.act = 'look'
      this.clock = 0.1 + this.rnd() * 0.4
      this.wantPitch = 0.1
      this.wantYaw = (this.rnd() - 0.5) * 1.4
    }
  }

  private leapOn(): void {
    const to = this.flock.step(this)
    if (!to) {
      this.hopT = -1
      this.act = 'look'
      this.clock = 0.2
      return
    }
    this.from.copy(this.pos)
    this.to.copy(to.p)
    this.n.copy(to.n)
    this.yawFrom = this.yaw
    this.yawTo = this.yaw + wrap(to.yaw - this.yaw)
    this.hopT = 0
  }

  private hop(dt: number): void {
    const P = this.pose
    this.hopT += dt / 0.135
    const t = min(this.hopT, 1),
      a = sin(PI * t)
    this.pos.lerpVectors(this.from, this.to, t)
    this.pos.y += a * 0.024
    this.yaw = lerp(this.yawFrom, this.yawTo, ease(t))
    P.low = t < 0.15 || t > 0.85 ? 0.55 : -0.35
    P.lean = 0.1 - 0.12 * a
    P.headPitch = 0.06 - a * 0.05
    P.headYaw *= exp(-dt * 20)
    P.headRoll *= exp(-dt * 20)
    P.tail = a * 0.12
    if (t >= 1) {
      this.spot.copy(this.pos)
      this.hopT = -1
      if (--this.count > 0) this.leapOn()
      else {
        this.act = 'look'
        this.clock = 0.15 + this.rnd() * 0.5
      }
    }
  }

  // ---------------------------------------------------------------- 飛ぶ
  /** 道のり p に沿って飛ぶ。 */
  launch(path: Path): void {
    this.path = path
    this.hopT = -1
    this.spot.copy(path.spot)
  }

  private fly(dt: number): void {
    const f = this.path!,
      P = this.pose
    f.t += dt
    const u = clamp(f.t / f.time, 0, 1)
    va.copy(this.pos)
    along(f.p, progress(u), this.pos)
    vb.subVectors(this.pos, va)
    const flat = hypot(vb.x, vb.z)
    const yaw = flat > 1e-5 ? atan2(vb.x, vb.z) : this.yaw,
      flare = ease((u - 0.72) / 0.2),
      up = clamp(atan2(vb.y, max(flat, 1e-5)), -0.7, 0.95)
    const turn = wrap((flare > 0.6 ? f.toYaw : yaw) - this.yaw)
    this.yaw += turn * (1 - exp(-dt * 16))
    this.bank = approach(this.bank, clamp((turn / max(dt, 0.004)) * 0.1, -0.8, 0.8) * (1 - flare), 9, dt)
    this.climb = approach(this.climb, lerp(up * 0.75 + 0.12, 0.75, flare), 14, dt)
    // 羽ばたきと、翼をたたんで弾のように飛ぶ間（波形の飛び方）を繰り返す
    const cruise = u > 0.25 && u < 0.72 && f.len > 7,
      glide = cruise && sin(f.t * 9 + f.bound) > 0.62,
      hz = u < 0.2 ? 21 : flare > 0 ? 23 : 15.5
    this.phase += dt * hz * 2 * PI
    const amp = glide ? 0 : lerp(1.05, 0.8, clamp(u * 3, 0, 1))
    P.flap = sin(this.phase) * amp + 0.18
    P.lag = sin(this.phase - 0.75) * amp * 1.15 + 0.12
    P.open = approach(P.open, glide ? 0.12 : 0.9 + 0.1 * cos(this.phase + 0.4), glide ? 24 : 45, dt)
    P.tuck = approach(P.tuck, flare > 0.15 || u < 0.06 ? 0 : 1, 13, dt)
    P.lean = approach(P.lean, 0.42, 12, dt)
    P.low = approach(P.low, 0, 45, dt)
    P.fluff *= exp(-dt * 10)
    P.headPitch = approach(P.headPitch, -this.climb * 0.55 - 0.1, 12, dt)
    P.headYaw *= exp(-dt * 9)
    P.headRoll = approach(P.headRoll, -this.bank * 0.7, 12, dt)
    P.tail = flare * -0.5
    this.rot
      .setFromAxisAngle(UP, this.yaw)
      .multiply(qb.setFromAxisAngle(va.set(1, 0, 0), -this.climb))
      .multiply(qa.setFromAxisAngle(va.set(0, 0, 1), -this.bank))
    if (u >= 1) {
      this.pos.copy(f.spot)
      this.n.copy(f.n)
      this.path = null
      this.act = 'look'
      this.clock = 0.2 + this.rnd() * 0.6
      this.wantPitch = 0.12
      this.wantYaw = 0
      this.climb = this.bank = 0
      this.yaw = f.toYaw
      this.fear = min(this.fear, 0.25)
      this.pose.tail = 0.4
    }
  }
}

/** はじめに勢いをつけ、最後は翼を立てて止まる速さで進んだときの、道のりの割合。 */
const progress = (u: number) =>
  (u < 0.15 ? 0.25 * u + 2.5 * u * u : u < 0.8 ? 0.09375 + (u - 0.15) : 0.74375 + (u - 0.8) - 2.125 * (u - 0.8) ** 2) / 0.85875
/** 折れ線に沿った位置。w は 0〜1。 */
function along(p: Vector3[], w: number, out: Vector3): Vector3 {
  const x = w * (p.length - 1),
    i = min(p.length - 2, Math.floor(x))
  return out.lerpVectors(p[i], p[i + 1], x - i)
}

/** ひとつの群れ。みんなで同じ場所に降り、1 羽が逃げれば続いて逃げる。 */
export class Flock {
  readonly birds: Bird[] = []
  at = 0
  /** この場所にとどまる残りの時間。 */
  stay: number
  constructor(
    readonly def: FlockDef,
    readonly sky: Sky,
  ) {
    this.stay = 25 + this.rnd() * 40
    for (let i = 0; i < def.count; i++) {
      const b = new Bird(this),
        s = sky.place(def.perches[0], this.birds)
      if (!s) continue
      b.sit(s.p, s.n, s.yaw)
      this.birds.push(b)
    }
  }

  private rnd(): number {
    return this.sky.rnd()
  }
  get airborne(): boolean {
    return this.birds.some((b) => b.path)
  }
  /** pos は鳥の位置そのもの。飛んでいく間も、音が鳥を追えるように写さずに渡す。 */
  say(type: BirdEvent['type'], pos: Vector3, power: number): void {
    this.sky.events.push({ type, pos, power })
  }

  /** いまの場所の中で、少しだけ跳ねる先。 */
  step(b: Bird): { p: Vector3; n: Vector3; yaw: number } | null {
    const def = this.def.perches[this.at]
    for (let k = 0; k < 5; k++) {
      const s = this.sky.near(def, b)
      if (s && this.birds.every((o) => o === b || o.spot.distanceToSquared(s.p) > 0.017)) return s
    }
    return null
  }

  update(dt: number, cat: Threat): void {
    let scared: Bird | null = null
    for (const b of this.birds) {
      b.update(dt, cat)
      if (b.path) continue
      const d = b.pos.distanceTo(cat.pos)
      if (d < fleeRadius(cat) / b.bold || b.fear > 1) scared = !scared || d < scared.pos.distanceTo(cat.pos) ? b : scared
    }
    if (scared) {
      this.flee(scared.pos, cat)
      return
    }
    if (this.airborne) return
    this.stay -= dt
    if (this.stay <= 0) this.wander(cat)
  }

  /** 物音に驚く。 */
  startle(p: Vector3, reach: number, cat: Threat): void {
    if (this.airborne) return
    let best = Infinity
    for (const b of this.birds) {
      const d = b.pos.distanceTo(p)
      best = min(best, d)
      if (d < reach * 1.8) b.fear = min(1.4, b.fear + 0.55 * (1 - d / (reach * 1.8)))
    }
    if (best < reach) this.flee(p, cat)
  }

  private flee(from: Vector3, cat: Threat): void {
    const here = this.birds[0].pos
    this.go(this.pick(cat, 5.5), cat, (b) => 0.02 + b.pos.distanceTo(from) * 0.07 + this.rnd() * 0.13, true)
    this.say('alarm', here, 0.9)
    this.stay = 16 + this.rnd() * 22
  }

  private wander(cat: Threat): void {
    const to = this.pick(cat, cat.asleep ? 0.9 : cat.speed < 0.1 ? 3.2 : 5)
    if (to === this.at) {
      this.stay = 8 + this.rnd() * 10
      return
    }
    let first = true
    this.go(
      to,
      cat,
      () => {
        const d = first ? 0 : 0.15 + this.rnd() * 1.6
        first = false
        return d
      },
      false,
    )
    this.stay = 28 + this.rnd() * 50
  }

  /** 猫から離れていて、ほかの群れのいない場所。前のほうに書いた場所ほど好む。 */
  private pick(cat: Threat, safe: number): number {
    let best = this.at,
      score = -Infinity
    this.def.perches.forEach((p, i) => {
      if (i === this.at) return
      const c = center(p, va),
        d = c.distanceTo(cat.pos)
      const s =
        min(d, 14) * 0.12 -
        i * 0.22 +
        this.rnd() * 1.1 -
        (d < safe ? 6 : 0) -
        (this.sky.taken(c, this) ? 3 : 0) +
        (p.kind === 'ground' ? 0 : clamp((c.y - cat.pos.y) * 0.18, 0, 0.7))
      if (s > score) {
        score = s
        best = i
      }
    })
    return score < -3 ? this.at : best
  }

  private go(to: number, cat: Threat, delay: (b: Bird) => number, scared: boolean): void {
    const spots: { spot: Vector3 }[] = []
    this.at = to
    for (const b of this.birds) {
      const s = this.sky.place(this.def.perches[to], spots)
      if (!s) continue
      spots.push({ spot: s.p })
      const away = scared ? va.subVectors(b.pos, cat.pos).setY(0).normalize().clone() : new Vector3(),
        p = this.sky.route(b.pos, s.p, away)
      let len = 0
      for (let i = 1; i < p.length; i++) len += p[i].distanceTo(p[i - 1])
      b.launch({
        p,
        len,
        t: 0,
        time: len / (scared ? 7.8 : 6.4) + 0.42,
        delay: max(delay(b), 1e-3),
        toYaw: s.yaw,
        power: scared ? 1 : 0.4,
        spot: s.p,
        n: s.n,
        bound: this.rnd() * 6,
      })
    }
  }
}

const center = (p: PerchDef, out: Vector3) =>
  p.kind === 'ground'
    ? out.fromArray(p.at)
    : out.set((p.a[0] + p.b[0]) / 2, (p.a[1] + p.b[1]) / 2 - (p.kind === 'wire' ? p.sag : 0), (p.a[2] + p.b[2]) / 2)

/** すべての群れと、降りる場所・飛ぶ道の計算。描画には触れない。 */
export class Sky {
  readonly flocks: Flock[]
  readonly events: BirdEvent[] = []
  private readonly rng = new Rng(7)
  constructor(
    private readonly col: Collider,
    defs: FlockDef[],
  ) {
    this.flocks = defs.map((d) => new Flock(d, this))
  }

  /** 0〜1 の乱数。鳥の動きは、すべてこの 1 つの並びから引く。 */
  rnd(): number {
    return this.rng.next()
  }

  get birds(): Bird[] {
    return this.flocks.flatMap((f) => f.birds)
  }
  update(dt: number, cat: Threat): void {
    for (const f of this.flocks) f.update(dt, cat)
  }
  startle(p: Vector3, reach: number, cat: Threat): void {
    for (const f of this.flocks) f.startle(p, reach, cat)
  }
  taken(c: Vector3, me: Flock): boolean {
    return this.flocks.some((f) => f !== me && center(f.def.perches[f.at], vb).distanceToSquared(c) < 2.2)
  }

  private drop(x: number, y: number, z: number): { p: Vector3; n: Vector3 } | null {
    const h = this.col.raycast(new Vector3(x, y, z), DOWN, 1.6)
    return h && h.normal.y > 0.55 && h.tag !== 'glass' ? { p: h.point, n: h.normal } : null
  }

  /** 場所の中の、空いている 1 点。 */
  place(d: PerchDef, others: { spot: Vector3 }[]): { p: Vector3; n: Vector3; yaw: number } | null {
    for (let k = 0; k < 40; k++) {
      const s = this.sample(d, this.rnd(), this.rnd() * 2 * PI, () => this.rnd())
      if (s && (k > 34 || others.every((o) => o.spot.distanceToSquared(s.p) > (k < 20 ? 0.035 : 0.014)))) return s
    }
    return null
  }

  private sample(d: PerchDef, t: number, a: number, rnd: () => number): { p: Vector3; n: Vector3; yaw: number } | null {
    if (d.kind === 'ground') {
      const r = Math.sqrt(t) * d.r,
        s = this.drop(d.at[0] + cos(a) * r, d.at[1] + 0.35, d.at[2] + sin(a) * r)
      return s && { ...s, yaw: rnd() * 2 * PI }
    }
    const x = lerp(d.a[0], d.b[0], t),
      z = lerp(d.a[2], d.b[2], t),
      y = lerp(d.a[1], d.b[1], t),
      side = atan2(d.b[2] - d.a[2], -(d.b[0] - d.a[0])) + (rnd() < 0.5 ? PI : 0) + (rnd() - 0.5) * 0.35
    if (d.kind === 'wire')
      return {
        p: new Vector3(x, y - 4 * d.sag * t * (1 - t) + 0.006, z),
        n: UP.clone(),
        yaw: atan2(d.b[2] - d.a[2], -(d.b[0] - d.a[0])) + (rnd() < 0.5 ? PI : 0),
      }
    const s = this.drop(x, y + 0.35, z)
    return s && { ...s, yaw: side }
  }

  /** いまの所から 6〜12 cm 先。 */
  near(d: PerchDef, b: Bird): { p: Vector3; n: Vector3; yaw: number } | null {
    if (d.kind === 'ground') {
      const a = b.yaw + (this.rnd() - 0.5) * 2.6,
        L = 0.05 + this.rnd() * 0.075,
        x = b.pos.x + sin(a) * L,
        z = b.pos.z + cos(a) * L
      if (hypot(x - d.at[0], z - d.at[2]) > d.r)
        return { p: b.pos.clone(), n: b.n.clone(), yaw: atan2(d.at[0] - b.pos.x, d.at[2] - b.pos.z) + (this.rnd() - 0.5) }
      const s = this.drop(x, b.pos.y + 0.1, z)
      return s && abs(s.p.y - b.pos.y) < 0.06 ? { ...s, yaw: a } : null
    }
    const L = hypot(d.b[0] - d.a[0], d.b[2] - d.a[2]),
      t = clamp(((b.pos.x - d.a[0]) * (d.b[0] - d.a[0]) + (b.pos.z - d.a[2]) * (d.b[2] - d.a[2])) / (L * L), 0, 1),
      u = clamp(t + ((this.rnd() - 0.5) * 0.16) / L, 0.01, 0.99)
    const s = this.sample(d, u, 0, () => 0.5)
    return s && { ...s, yaw: b.yaw + (this.rnd() < 0.3 ? PI : 0) }
  }

  /** 壁にぶつからない、弧を描く道。通れなければ高く越える。 */
  route(a: Vector3, b: Vector3, away: Vector3): Vector3[] {
    const d = a.distanceTo(b),
      flat = new Vector3(b.x - a.x, 0, b.z - a.z).normalize(),
      out = flat.clone().addScaledVector(away, 1.3)
    if (out.lengthSq() < 0.05) out.copy(flat)
    out.normalize()
    const side = new Vector3(-flat.z, 0, flat.x).multiplyScalar((this.rnd() - 0.5) * min(d, 10) * 0.16)
    let best: Vector3[] = []
    for (let k = 0; k < 8; k++) {
      const h = 0.35 + d * 0.05 + k * k * 0.32 + this.rnd() * 0.3,
        top = max(a.y, b.y) + h,
        p1 = a
          .clone()
          .addScaledVector(out, min(d * 0.32, 3))
          .add(side),
        p2 = b
          .clone()
          .addScaledVector(flat, -min(d * 0.25, 2.2))
          .add(side)
      p1.y = lerp(a.y, top, k ? 0.85 : 0.5)
      p2.y = lerp(b.y, top, 0.9)
      const p: Vector3[] = [],
        N = 28
      for (let i = 0; i <= N; i++) {
        const t = i / N,
          m = 1 - t
        p.push(
          new Vector3()
            .addScaledVector(a, m * m * m)
            .addScaledVector(p1, 3 * m * m * t)
            .addScaledVector(p2, 3 * m * t * t)
            .addScaledVector(b, t * t * t),
        )
      }
      best = p
      let ok = true
      for (let i = 1; i < N && ok; i++) {
        const lift = i < 3 || i > N - 3 ? 0.05 : 0
        ok = !this.col.blocked(
          va.copy(p[i]).setY(p[i].y + (i === 1 ? 0.03 : lift)),
          vb.copy(p[i + 1]).setY(p[i + 1].y + (i === N - 1 ? 0.03 : lift)),
        )
      }
      if (ok) break
    }
    // 進む速さがそろうよう、等間隔に取り直す
    const acc = [0]
    for (let i = 1; i < best.length; i++) acc.push(acc[i - 1] + best[i].distanceTo(best[i - 1]))
    const L = acc[acc.length - 1],
      q: Vector3[] = []
    for (let i = 0, j = 1; i <= 40; i++) {
      const s = (L * i) / 40
      while (j < acc.length - 1 && acc[j] < s) j++
      q.push(new Vector3().lerpVectors(best[j - 1], best[j], (s - acc[j - 1]) / max(acc[j] - acc[j - 1], 1e-6)))
    }
    q[40].copy(b)
    return q
  }
}
