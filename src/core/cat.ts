import { Vector3 } from 'three'
import type { Collider, Hit } from './collider'
import type { Tag } from './ground'
import { G, HANG, POWER, ballistic, findLeap, fit, surge, tryLeap, type Leap, type LeapLimits } from './leap'
import { approach, ease } from './math'
import { BODY_R, CAP_H, EYE, STEP_UP } from './size'

export { BODY_R, EYE }

export interface Input {
  x: number
  y: number
  sprint: boolean
  jump: boolean
  sneak: boolean
}
export type CatEvent =
  | { type: 'step'; tag: Tag; strength: number; foot: number }
  | { type: 'leap'; power: number }
  /** part: 前足が先につき、少し遅れて後ろ足がつく。 */
  | { type: 'land'; tag: Tag; speed: number; part: 'fore' | 'hind' }
  | { type: 'grab'; tag: Tag }
  | { type: 'climb'; tag: Tag }
  | { type: 'bump'; speed: number }
export interface Limit {
  x0: number
  x1: number
  z0: number
  z1: number
}
/**
 * ground 地面 / gather 跳ぶ前の溜め / push 後ろ足で押し出す間 / air 空中 / haul 縁に前足をかけて体を引き上げる / climb 幹に爪を立てて登る / scramble 壁を勢いで駆け上がる
 */
export type Mode = 'ground' | 'gather' | 'push' | 'air' | 'haul' | 'climb' | 'scramble'

const DOWN = new Vector3(0, -1, 0)
const SNEAK = 0.75,
  TROT = 2.8,
  SPRINT = 7.0,
  FLOW_BONUS = 2.4
const PUSH = 0.09
/** 遠い跳び先へ、小走りで近づく速さ。 */
const RUN_UP = 2.6

/** 屋根の上で、跳ばずによじ登れる段差の高さ。棟や、重なった屋根の端に使う。 */
const CLAMBER = 0.5
const ROOF = new Set<Tag>(['tile', 'tin'])

/** 構えてから足が離れるまで（約 0.15 秒）に進む距離。 */
const lead = (speed: number): number => 0.15 * speed
/** 踏み切るのにちょうどよい、跳び先までの水平の距離。rise は上がる高さ。走っているほど手前から跳ぶ。 */
const takeOff = (rise: number, speed: number): number => 0.55 + 0.18 * Math.abs(rise) + 0.15 * Math.max(0, speed - RUN_UP)

/** 幹を登るとき、左右の前足が 1 回ずつかけ替わる間に上がる高さ。 */
export const CLIMB_STRIDE = 0.4

/** 一巡り（前後 4 本が 1 回ずつ着く間）に進む距離。速いほど伸びる。 */
export const strideOf = (speed: number): number => 0.3 + 0.26 * speed

/** 猫の動き。描画には触れない。長さは m、時間は秒。 */
export class Cat {
  readonly pos = new Vector3()
  readonly vel = new Vector3()
  yaw = 0
  pitch = 0
  aimed: Vector3 | null = null
  grounded = true
  readonly groundNormal = new Vector3(0, 1, 0)
  groundTag: Tag = 'asphalt'
  mode: Mode = 'ground'
  /** 0〜1。止まらずに走り続けるほど上がり、最高速が伸びる。 */
  flow = 0
  /** 歩みの位相。1 で前後の足が一巡する。 */
  gait = 0
  leap: Leap | null = null
  /** 足が離れてからの時間（秒）。 */
  airTime = 0
  /** 体の沈み込み（0〜1）。溜め・忍び足・着地で変わる。 */
  crouch = 0
  aim: Leap | null = null
  /** gather・push・haul の進み（0〜1）。 */
  phase = 0
  /** 塀の上のような細い足場にいる度合い（0〜1）。 */
  narrow = 0
  /** 目の前の壁に気づいて身構えている度合い（0〜1）。 */
  brace = 0
  events: CatEvent[] = []
  private gatherTime = 0
  private buffer = 0
  private coyote = 0
  private jumpHeld = false
  private climbLeft = 0
  private hind = -1
  private hindSpeed = 0
  /** 着地の直後、足が効くまでの残り時間。 */
  private settle = 0
  /** 登っている面の向き（外向き）と、体の中心から面までの距離。 */
  readonly climbNormal = new Vector3()
  climbGap = BODY_R
  private lean = 0
  /** 登り始めた高さ。根の張り出しを、登り切った縁と取り違えないために使う。 */
  private climbFrom = 0
  private held = 0
  private readonly from = new Vector3()
  private readonly to = new Vector3()
  private readonly v0 = new Vector3()
  /** 近づいてから跳ぶ跳び先。spot は踏み切る所、time は残りの時間。 */
  private bound: { leap: Leap; spot: Vector3; time: number } | null = null
  private aimClock = 0
  private narrowClock = 0
  private wallClock = 0
  private clamberClock = 0
  /** 引き上げた後に残す速度。 */
  private readonly carry = new Vector3()
  /** 進む先の壁までの距離。なければ無限大。 */
  private wall = Infinity
  private readonly ledge = new Vector3()
  /** 最後に足がついていた場所。町の外へ落ちたときに戻る。 */
  private readonly safe = new Vector3()

  constructor(
    private readonly col: Collider,
    private readonly limit: Limit,
  ) {}

  get speed(): number {
    return Math.hypot(this.vel.x, this.vel.z)
  }
  /** 走り続けるほど伸びる、平地での全力の速さ。 */
  get sprintSpeed(): number {
    return SPRINT + FLOW_BONUS * this.flow
  }
  /** 四つ足で立っているか（跳ぶ前の溜めを含む）。 */
  get onFoot(): boolean {
    return this.mode === 'ground' || this.mode === 'gather'
  }
  /** 狙っている跳び先のうち、高さが違うもの。平らな地面の先を見ているだけなら null。 */
  get goal(): Leap | null {
    return this.aim && Math.abs(this.aim.target.y - this.pos.y) > 0.32 ? this.aim : null
  }
  /** よじ登って着く所。mode が haul の間だけ意味がある。 */
  get ledgeTop(): Vector3 {
    return this.to
  }
  get limits(): LeapLimits {
    // 見ている向きの速さだけが、助走として効く
    const along = -this.vel.x * Math.sin(this.yaw) - this.vel.z * Math.cos(this.yaw)
    return { speed: Math.max(0, along), power: POWER }
  }
  eye(out: Vector3): Vector3 {
    return out.set(this.pos.x, this.pos.y + EYE, this.pos.z)
  }
  /** 見ている向き。後ろからの視点では、画面の真ん中に見えている所への向き（aimed）。 */
  look(out: Vector3): Vector3 {
    if (this.aimed) return out.copy(this.aimed)
    const c = Math.cos(this.pitch)
    return out.set(-Math.sin(this.yaw) * c, Math.sin(this.pitch), -Math.cos(this.yaw) * c)
  }

  place(x: number, y: number, z: number, yaw: number): void {
    this.pos.set(x, y, z)
    this.vel.set(0, 0, 0)
    this.yaw = yaw
    this.pitch = 0
    const g = this.ground(0.5, 3)
    if (g) this.pos.y = g.point.y
    this.mode = 'ground'
    this.grounded = true
    this.leap = this.bound = null
    this.hind = -1
  }

  step(dt: number, inp: Input): void {
    if (inp.jump && !this.jumpHeld) this.buffer = 0.16
    this.jumpHeld = inp.jump
    this.buffer -= dt
    this.aimClock -= dt
    this.settle -= dt
    if (this.aimClock <= 0) {
      this.aimClock = 1 / 30
      this.aim =
        this.bound?.leap ??
        (this.mode === 'ground' || this.mode === 'climb'
          ? findLeap(this.col, this.pos, this.eye(new Vector3()), this.look(new Vector3()), this.limits)
          : null)
    }
    if (this.hind > 0 && (this.hind -= dt) <= 0)
      this.events.push({ type: 'land', tag: this.groundTag, speed: this.hindSpeed, part: 'hind' })
    const before = this.pos.clone()
    if (this.mode === 'haul') this.stepHaul(dt)
    else if (this.mode === 'climb') this.stepClimb(dt, inp)
    else if (this.mode === 'scramble') this.stepScramble(dt, inp)
    else if (this.mode === 'air') this.stepAir(dt, inp)
    else if (this.mode === 'push') this.stepPush(dt)
    else this.stepGround(dt, inp)
    // 近づく途中で棟をよじ登ることもある
    if (this.mode !== 'ground' && this.mode !== 'haul') this.bound = null
    this.guard(before)
    const L = this.limit
    this.pos.x = Math.min(Math.max(this.pos.x, L.x0), L.x1)
    this.pos.z = Math.min(Math.max(this.pos.z, L.z0), L.z1)
    if (this.pos.y < -2.5) this.rescue()
    const busy = this.speed > 4.6 || this.mode !== 'ground'
    this.flow = Math.min(1, Math.max(0, this.flow + dt * (busy ? 0.06 : this.speed > 2.4 ? -0.05 : -0.3)))
    const want = this.mode === 'gather' ? 1 : this.mode === 'push' ? 0 : inp.sneak && this.mode === 'ground' ? 0.8 : 0
    this.crouch = approach(this.crouch, want, this.mode === 'push' ? 34 : want > this.crouch ? 11 : 6, dt)
  }

  /** 最後に足がついていた場所へ戻す。 */
  private rescue(): void {
    this.pos.copy(this.safe)
    this.vel.set(0, 0, 0)
    this.mode = 'ground'
    this.grounded = true
    this.leap = this.bound = null
  }

  /**
   * 1 歩の間に、体が壁や屋根を横切っていないかを確かめる。横切っていたら、その 1 歩をなかったことにする。
   * 押し出しの計算だけに頼ると、体の中心が壁を越えたときに、反対側（家の中）へ押し出してしまう。
   */
  private guard(before: Vector3): void {
    const a = new Vector3(),
      b = new Vector3()
    for (const h of [STEP_UP + 0.02, 0.3]) {
      a.copy(before)
      b.copy(this.pos)
      a.y += h
      b.y += h
      // 進む向きへ 3 cm 先まで見る。体の中心が、壁の面にちょうど重なるのも防ぐ
      const d = a.distanceTo(b)
      if (d < 1e-7) continue
      b.addScaledVector(b.clone().sub(a), 0.03 / d)
      if (!this.col.blocked(a, b)) continue
      this.pos.copy(before)
      // 幹のふくらみに当たったら、少し外へ逃げて登り続ける
      if (this.mode === 'climb') {
        this.vel.y *= 0.6
        b.copy(before).addScaledVector(this.climbNormal, 0.012)
        a.copy(before)
        a.y += h
        b.y += h
        if (!this.col.blocked(a, b)) this.pos.addScaledVector(this.climbNormal, 0.012)
      }
      // 同じ所で阻まれ続けたら、くさびのような隙間にはまっている。直前の足場へ戻す
      this.held += 2
      if (this.held > 90) {
        this.held = 0
        this.rescue()
        return
      }
      this.vel.x = this.vel.z = 0
      this.vel.y = Math.min(this.vel.y, 0)
      this.leap = null
      if (this.mode !== 'ground' && this.mode !== 'gather' && this.mode !== 'climb') {
        this.mode = 'air'
        this.grounded = false
        this.climbLeft = 0
      }
      return
    }
    this.held = Math.max(0, this.held - 1)
  }

  private wish(inp: Input, out: Vector3): number {
    const s = Math.sin(this.yaw),
      c = Math.cos(this.yaw)
    out.set(inp.x * c - inp.y * s, 0, -inp.x * s - inp.y * c)
    const m = out.length()
    if (m < 0.05) return 0
    out.divideScalar(m)
    return Math.min(m, 1)
  }

  /** 真下と、まわり 4 点の足場のうち一番高いもの。 */
  private ground(up: number, down: number): Hit | null {
    let best: Hit | null = null
    const o = new Vector3()
    for (let i = 0; i < 5; i++) {
      const a = (i * Math.PI) / 2
      o.set(this.pos.x + (i ? Math.cos(a) * 0.085 : 0), this.pos.y + up, this.pos.z + (i ? Math.sin(a) * 0.085 : 0))
      const h = this.col.raycast(o, DOWN, up + down)
      if (!h || h.normal.y < 0.5) continue
      // 坂では外側の点ほど高さがずれるので、中心の高さに直す
      h.point.y -= (h.normal.x * (this.pos.x - h.point.x) + h.normal.z * (this.pos.z - h.point.z)) / h.normal.y
      if (!best || h.point.y > best.point.y + 1e-4) best = h
    }
    return best
  }

  private collide(low: number): Vector3 | null {
    const out = new Vector3(),
      n = this.col.pushOut(new Vector3(this.pos.x, this.pos.y + low + BODY_R, this.pos.z), CAP_H, BODY_R, out)
    this.pos.add(out)
    return n
  }

  // ---------------------------------------------------------------- 地面と溜め
  private stepGround(dt: number, inp: Input): void {
    const w = new Vector3()
    let m = this.wish(inp, w)
    if (this.mode === 'ground' && !this.bound && this.trunk(dt, w, m)) return
    if (this.mode === 'ground' && !this.bound && this.buffer > 0 && this.settle < 0.12) this.spring()
    if (this.bound && this.near(dt, inp, w)) m = 1
    if (this.mode === 'ground' && m > 0.3 && this.clamber(dt, w)) return
    if (this.mode === 'gather') {
      this.phase += dt / this.gatherTime
      if (this.phase >= 1) {
        this.pushOff(w, m)
        return
      }
    }
    const holding = this.mode === 'gather',
      run = holding && this.speed > 2.2
    // 枝の上では、足場を確かめながらゆっくり進む
    const branch = this.groundTag === 'bark',
      top = holding
        ? run
          ? this.speed
          : 0
        : this.bound && !inp.sprint
          ? Math.max(RUN_UP, Math.min(this.speed, TROT))
          : inp.sneak
            ? SNEAK
            : inp.sprint
              ? branch
                ? 2.4
                : this.sprintSpeed
              : m < 0.6 || branch
                ? 1.1
                : TROT
    // 壁の手前では、ぶつかる前に自分で速さを落とす
    this.feel(dt)
    const safe = holding ? top : Math.min(top, Math.sqrt(2 * 13 * Math.max(0, this.wall - 0.16)) + 0.5)
    const v = new Vector3(this.vel.x, 0, this.vel.z),
      target = (run ? v.clone().normalize() : w.clone()).multiplyScalar(safe * (holding ? 1 : m)),
      diff = target.sub(v),
      d = diff.length()
    // 踏み出しは力強く、着地の直後や急な切り返しでは足が流れる
    const accel = (holding ? 14 : safe < this.speed ? 19 : m > 0 ? (inp.sprint ? 13 : 10) : 11) * (this.settle > 0 ? 0.35 : 1)
    if (d > 1e-5) v.addScaledVector(diff, Math.min(1, (accel * dt) / d))
    this.vel.set(v.x, 0, v.z)
    this.steady(dt)
    const before = this.pos.clone()
    this.pos.addScaledVector(this.vel, dt)
    const n = this.collide(STEP_UP)
    if (n && Math.abs(n.y) < 0.6) {
      const into = this.vel.x * n.x + this.vel.z * n.z
      if (into < 0) {
        if (into < -4) {
          this.events.push({ type: 'bump', speed: -into })
          this.flow *= 0.5
          this.settle = 0.2
        }
        this.vel.x -= n.x * into
        this.vel.z -= n.z * into
      }
    }
    let g = this.ground(STEP_UP + 0.06, 0.3)
    // 全力で走っていなければ、高い縁の手前で止まる
    if (!g && (!inp.sprint || holding) && this.speed < TROT + 0.6 && !this.ground(0.05, branch ? 0.45 : 1.1)) {
      const now = this.pos.clone()
      this.pos.set(now.x, before.y, before.z)
      g = this.ground(STEP_UP + 0.06, 0.3)
      if (g) this.vel.z = 0
      else {
        this.pos.set(before.x, before.y, now.z)
        g = this.ground(STEP_UP + 0.06, 0.3)
        if (g) this.vel.x = 0
        else {
          this.pos.copy(before)
          this.vel.set(0, 0, 0)
          g = this.ground(STEP_UP + 0.06, 0.3)
        }
      }
    }
    if (g) {
      this.vel.y = 0
      this.pos.y = approach(this.pos.y, g.point.y, g.point.y > this.pos.y ? 38 : 30, dt)
      if (this.pos.y < g.point.y - 0.06) this.pos.y = g.point.y - 0.06
      this.groundNormal.lerp(g.normal, 1 - Math.exp(-dt * 14)).normalize()
      this.groundTag = g.tag
      this.coyote = 0.1
      this.grounded = true
      if (g.normal.y > 0.9 && this.narrow === 0) this.safe.copy(g.point)
    } else {
      this.coyote -= dt
      if (this.coyote <= 0) {
        this.mode = 'air'
        this.grounded = false
        this.airTime = 0
        this.leap = null
        return
      }
    }
    this.walkCycle(dt)
  }

  /** 進む先に、またげない高さの壁がないか探る。斜めにかすめるだけなら気にしない。 */
  private feel(dt: number): void {
    this.wallClock -= dt
    const s = this.speed
    if (this.wallClock <= 0) {
      this.wallClock = 1 / 40
      this.wall = Infinity
      if (s > 1.2) {
        const dir = new Vector3(this.vel.x / s, 0, this.vel.z / s),
          h = this.col.raycast(new Vector3(this.pos.x, this.pos.y + 0.26, this.pos.z), dir, 0.25 + (s * s) / 26)
        if (h && h.normal.y < 0.5 && h.normal.dot(dir) < -0.6 && h.tag !== 'bark') this.wall = h.distance
      }
    } else this.wall -= s * dt
    const near = this.wall < Infinity ? Math.min(1, Math.max(0, 1 - (this.wall - 0.15) / (0.2 + s * 0.12))) : 0
    this.brace = approach(this.brace, near, 12, dt)
  }

  /** 細い足場では、体の重みが自然に真ん中へ寄る。 */
  private steady(dt: number): void {
    this.narrowClock -= dt
    if (this.narrowClock <= 0) {
      this.narrowClock = 0.05
      const s = this.speed,
        dir = s > 0.3 ? new Vector3(this.vel.x / s, 0, this.vel.z / s) : new Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)),
        side = new Vector3(-dir.z, 0, dir.x),
        o = new Vector3()
      const edge = (k: number) => {
        for (let d = 0.03; d < 0.26; d += 0.03) {
          o.copy(this.pos).addScaledVector(side, d * k)
          o.y += 0.12
          const h = this.col.raycast(o, DOWN, 0.4)
          if (!h || h.normal.y < 0.5) return d - 0.015
        }
        return 1
      }
      const a = edge(1),
        b = edge(-1)
      if (a < 0.26 && b < 0.26) {
        this.ledge.copy(side).multiplyScalar((a - b) / 2)
        this.narrow = Math.min(1, this.narrow + 0.25)
      } else {
        this.ledge.set(0, 0, 0)
        this.narrow = Math.max(0, this.narrow - 0.25)
      }
    }
    if (this.narrow > 0.4) {
      this.pos.x += this.ledge.x * dt * 5
      this.pos.z += this.ledge.z * dt * 5
      this.ledge.multiplyScalar(1 - dt * 5)
    }
  }

  private walkCycle(dt: number): void {
    const s = this.speed
    if (s < 0.06) return
    const old = this.gait
    this.gait = (this.gait + (s / strideOf(s)) * dt) % 1
    const falls = s > 4.6 ? [0, 0.13, 0.5, 0.63] : s > 1.7 ? [0, 0.5, 0.5, 0] : [0, 0.5, 0.75, 0.25]
    falls.forEach((f, foot) => {
      const crossed = old <= this.gait ? (f === 0 ? false : old < f && f <= this.gait) : f > old || f <= this.gait
      if (crossed) this.events.push({ type: 'step', tag: this.groundTag, strength: Math.min(1, 0.14 + s / 9.5), foot })
    })
  }

  /** 跳ぶボタンが押された。遠い跳び先へは、まず近づく。 */
  private spring(): void {
    this.buffer = 0
    const L = findLeap(this.col, this.pos, this.eye(new Vector3()), this.look(new Vector3()), this.limits)
    // 塀に沿って走りながらなら、壁に向かって進路を変えずにそのまま跳ぶ。
    this.bound = L && !L.inward ? this.approachTo(L) : null
    if (!this.bound) this.gather(L)
  }

  /** 高さの違う跳び先 L へ、地続きに歩いて近づける踏み切り点を探す。いまの所から跳べばよいなら null。 */
  private approachTo(L: Leap): { leap: Leap; spot: Vector3; time: number } | null {
    const rise = L.target.y - this.pos.y
    if (Math.abs(rise) <= 0.32) return null
    const speed = Math.max(this.speed, RUN_UP),
      run = Math.round(lead(speed) * 10),
      way = new Vector3(L.target.x - this.pos.x, 0, L.target.z - this.pos.z),
      far = way.length() - takeOff(rise, speed)
    if (far < 0.3 + run * 0.1) return null
    way.normalize()
    // 段差・切れ目・壁に当たる手前まで、足もとをたどる
    const walk = [this.pos.clone()],
      a = new Vector3(),
      b = new Vector3()
    for (let d = 0.1; d <= far; d += 0.1) {
      const last = walk[walk.length - 1],
        g = this.col.raycast(a.set(this.pos.x + way.x * d, last.y + STEP_UP + 0.06, this.pos.z + way.z * d), DOWN, STEP_UP + 0.3)
      if (!g || g.normal.y < 0.6) break
      if (
        this.col.blocked(
          a.copy(last).setY(last.y + 0.24),
          b
            .copy(g.point)
            .addScaledVector(way, BODY_R)
            .setY(g.point.y + 0.24),
        )
      )
        break
      walk.push(g.point.clone())
    }
    for (let i = walk.length - 1; i >= run + 3; i -= 2)
      if (tryLeap(this.col, walk[i], L.target, L.normal, L.tag, { speed, power: POWER }))
        return { leap: L, spot: walk[i - run], time: 0.5 + (i * 0.1) / 1.6 }
    return null
  }

  /** 踏み切り点へ向かう。w に進む向きを入れ、向かっている間は true。後ろや横へ動かせば、やめる。 */
  private near(dt: number, inp: Input, w: Vector3): boolean {
    const { leap: L, spot } = this.bound!,
      rise = L.target.y - this.pos.y
    this.buffer = 0
    if (inp.y < -0.3 || (Math.abs(inp.x) > 0.5 && inp.y < 0.3)) {
      this.bound = null
      return false
    }
    this.bound!.time -= dt
    w.set(L.target.x - this.pos.x, 0, L.target.z - this.pos.z)
    const left = Math.hypot(spot.x - this.pos.x, spot.z - this.pos.z),
      flat = w.length(),
      lim = { speed: this.speed, power: POWER },
      there = left < 0.06 + this.speed * 0.05 || this.bound!.time <= 0
    w.divideScalar(Math.max(flat, 1e-4))
    if (!there && flat > takeOff(rise, this.speed) + lead(this.speed)) return true
    const leap = tryLeap(this.col, this.pos, L.target, L.normal, L.tag, lim)
    if (!leap && !there) return true
    this.bound = null
    this.gather(leap)
    return false
  }

  private gather(leap: Leap | null): void {
    this.buffer = 0
    this.leap = leap
    this.aim = null
    this.mode = 'gather'
    this.phase = 0
    const rise = this.leap ? Math.max(0, this.leap.target.y - this.pos.y) : 0,
      far = this.leap ? Math.hypot(this.leap.target.x - this.pos.x, this.leap.target.z - this.pos.z) : 0
    // 立ち止まっていれば、距離を測ってから沈み込む。走っていれば一歩の間に踏み切る
    this.gatherTime = this.speed > 2.2 ? 0.1 : this.leap ? 0.24 + 0.09 * rise + 0.03 * far : 0.14
  }

  /** 溜めの終わり。今の場所から改めて軌道を引き、後ろ足で押し出し始める。 */
  private pushOff(w: Vector3, m: number): void {
    let L = this.leap
    if (L) L = tryLeap(this.col, this.pos, L.target, L.normal, L.tag, this.limits, L.inward) ?? (this.speed > 2.2 ? L : null)
    this.leap = L
    this.from.copy(this.pos)
    this.v0.copy(this.vel)
    const v = new Vector3()
    if (L) {
      // 押し出す間にも体は進む。その先を踏み切り点として解き直す
      const apex = L.velocity.y ** 2 / (2 * G) + this.pos.y,
        left = L.velocity.y - G * L.time,
        p = this.pos.clone()
      v.copy(L.velocity)
      for (let i = 0; i < 4; i++) {
        p.copy(this.from)
          .addScaledVector(this.v0, PUSH / 2)
          .addScaledVector(v, PUSH / 2)
        const b = left > 0 && L.kind === 'grab' ? surge(p, L.end, left) : ballistic(p, L.end, Math.max(apex, p.y + 0.01))
        v.copy(b.velocity)
        L.time = b.time
      }
      L.velocity.copy(v)
    } else {
      const s = Math.max(this.speed, m > 0 ? 2.2 : 0)
      v.set(m > 0 ? w.x * s : this.vel.x, 2.7, m > 0 ? w.z * s : this.vel.z)
    }
    this.to.copy(v)
    this.mode = 'push'
    this.phase = 0
    this.events.push({ type: 'leap', power: Math.min(1, v.length() / POWER) })
  }

  private stepPush(dt: number): void {
    const t = Math.min(1, this.phase + dt / PUSH),
      a = (this.phase + t) / 2
    this.vel.lerpVectors(this.v0, this.to, a)
    this.pos.addScaledVector(this.vel, (t - this.phase) * PUSH)
    this.phase = t
    const n = this.collide(0.06)
    if (n && Math.abs(n.y) < 0.6) {
      // 壁ぎわで踏み切ったら、壁へ向かう分の勢いは消える
      const into = this.to.x * n.x + this.to.z * n.z
      if (into < 0) {
        this.to.x -= n.x * into
        this.to.z -= n.z * into
        if (this.leap?.kind === 'land') this.leap = null
      }
    }
    if (t >= 1) {
      this.vel.copy(this.to)
      this.mode = 'air'
      this.grounded = false
      this.airTime = 0
      this.climbLeft = -1
    }
  }

  // ---------------------------------------------------------------- 空中と着地
  private stepAir(dt: number, inp: Input): void {
    this.airTime += dt
    const w = new Vector3(),
      m = this.wish(inp, w)
    if (!this.leap) {
      this.vel.x += w.x * m * 2.2 * dt
      this.vel.z += w.z * m * 2.2 * dt
    } // 空中では、ほとんど向きを変えられない
    this.pos.addScaledVector(this.vel, dt)
    this.pos.y -= 0.5 * G * dt * dt
    this.vel.y = Math.max(this.vel.y - G * dt, -14)
    const L = this.leap
    if (L?.kind === 'grab' && this.airTime >= L.time - dt * 0.5) {
      this.startHaul(L.end, L.target, L.tag)
      return
    }
    if (this.vel.y <= 0) {
      const g = this.ground(0.14, 0.02 - this.vel.y * dt)
      if (g && this.pos.y <= g.point.y + 0.012) {
        this.land(g, w, m)
        return
      }
    }
    const n = this.collide(0.06)
    if (n) {
      if (n.y < -0.5 && this.vel.y > 0) this.vel.y = 0
      if (Math.abs(n.y) < 0.6) {
        const into = this.vel.x * n.x + this.vel.z * n.z
        // 縁に届く寸前で体が触れたら、その場で前足をかける
        if (L?.kind === 'grab' && this.pos.distanceTo(L.end) < 0.32) {
          this.startHaul(this.pos, L.target, L.tag)
          return
        }
        if (this.reachLedge(n)) return
        if (m > 0 && w.dot(n) < -0.3 && this.vel.y > -5 && this.climbLeft !== 0) {
          this.cling(n)
          return
        }
        if (into < 0) {
          this.vel.x -= n.x * into
          this.vel.z -= n.z * into
          this.leap = null
        }
      }
    }
  }

  private land(g: Hit, w: Vector3, m: number): void {
    const fall = -this.vel.y,
      s = this.speed
    this.pos.y = g.point.y
    this.mode = 'ground'
    this.grounded = true
    this.coyote = 0.1
    this.climbLeft = -1
    this.groundTag = g.tag
    this.groundNormal.copy(g.normal)
    this.leap = null
    // 前足で受け、背中がたわみ、後ろ足が追いつく。高いほど勢いを吸う時間が長い
    const keep = m > 0 && s > 0.5 ? 0.62 + 0.3 * Math.max(0, (w.x * this.vel.x + w.z * this.vel.z) / s) : 0.3
    this.vel.set(this.vel.x * keep, 0, this.vel.z * keep)
    this.settle = 0.1 + Math.min(0.34, fall * 0.045)
    this.hind = 0.07 + 0.012 * Math.min(fall, 5)
    this.hindSpeed = fall * 0.7
    this.crouch = Math.max(this.crouch, Math.min(1, fall / 7))
    this.events.push({ type: 'land', tag: g.tag, speed: fall, part: 'fore' })
  }

  // ---------------------------------------------------------------- 縁に前足をかけて上がる
  /** 目の前の縁が前足の届く高さなら、かけて上がる。 */
  private reachLedge(n: Vector3): boolean {
    const d = Math.hypot(n.x, n.z) || 1,
      nx = n.x / d,
      nz = n.z / d,
      o = new Vector3(this.pos.x - nx * 0.19, this.pos.y + 0.52, this.pos.z - nz * 0.19)
    // 縁の上が空いていること。塀の向こう側の地面を縁と取り違えない
    // 体から縁の高さまでの間に、軒などの屋根がかぶさっていないこと
    const over = new Vector3(this.pos.x, o.y, this.pos.z)
    if (this.col.blocked(new Vector3(this.pos.x, this.pos.y + 0.15, this.pos.z), over) || this.col.blocked(over, o)) return false
    const h = this.col.raycast(o, DOWN, 0.5)
    if (!h || h.normal.y < 0.6 || h.point.y < this.pos.y + 0.1) return false
    if (this.col.blocked(new Vector3(h.point.x, h.point.y + 0.04, h.point.z), new Vector3(h.point.x, h.point.y + 0.32, h.point.z)))
      return false
    const place = fit(this.col, h.point)
    if (!place) return false
    this.startHaul(this.pos, place, h.tag)
    return true
  }

  /** 屋根の上で、歩いていく先の棟や低い段に前足をかけ、そのままよじ登る。 */
  private clamber(dt: number, w: Vector3): boolean {
    this.clamberClock -= dt
    if (this.clamberClock > 0 || !ROOF.has(this.groundTag)) return false
    this.clamberClock = 1 / 40
    const top = this.pos.y + CLAMBER + 0.05,
      o = new Vector3(),
      down = (d: number) => this.col.raycast(o.set(this.pos.x + w.x * d, top, this.pos.z + w.z * d), DOWN, CLAMBER + 0.3)
    // 斜面と見分けるため、足もとから先へたどり、急に高くなる所を探す
    let last = this.pos.y
    for (let d = 0.04; d < 0.25; d += 0.04) {
      const h = down(d)
      if (!h) return false
      if (h.point.y - last < 0.09) {
        last = h.point.y
        continue
      }
      // 縁のすぐ上ではなく、少し奥へ乗る
      const inner = down(d + 0.07),
        g = inner && Math.abs(inner.point.y - h.point.y) < 0.07 ? inner : h,
        rise = g.point.y - this.pos.y
      if (rise < 0.15 || rise > CLAMBER || g.normal.y < 0.6 || !ROOF.has(g.tag)) return false
      const over = new Vector3(this.pos.x, g.point.y + 0.24, this.pos.z)
      if (this.col.blocked(o.copy(this.pos).setY(this.pos.y + 0.15), over) || this.col.blocked(over, o.copy(g.point).setY(over.y)))
        return false
      const place = fit(this.col, g.point)
      if (!place) return false
      const speed = this.speed
      this.startHaul(this.pos, place, g.tag)
      this.carry.setLength(Math.max(0.9, speed * 0.7))
      return true
    }
    return false
  }

  private startHaul(from: Vector3, to: Vector3, tag: Tag): void {
    this.mode = 'haul'
    // 斜めに塀へ跳んだら、反対側へ踏み抜かないよう塀に沿った勢いだけを残す。
    if (this.leap?.inward) this.carry.copy(this.vel).setY(0).projectOnPlane(this.leap.inward).clampLength(0, 0.9)
    else this.carry.subVectors(to, from).setY(0).setLength(0.9)
    this.phase = 0
    this.from.copy(from)
    this.pos.copy(from)
    this.to.copy(to)
    this.leap = null
    this.groundTag = tag
    this.vel.set(0, 0, 0)
    this.events.push({ type: 'grab', tag })
  }

  private stepHaul(dt: number): void {
    const rise = Math.max(this.to.y - this.from.y, 0.05),
      T = 0.17 + 0.72 * Math.min(rise, HANG + 0.1),
      old = this.phase
    this.phase = Math.min(1, old + dt / T)
    const t = this.phase
    // はじめは勢いの残りで持ち上がり、いったん重くなり、後ろ足が壁を蹴って一気に上がる
    const up = t < 0.42 ? 0.36 * (1 - (1 - t / 0.42) ** 2) : 0.36 + 0.64 * ease((t - 0.36) / 0.5),
      fwd = ease((t - 0.45) / 0.55)
    this.pos.set(
      this.from.x + (this.to.x - this.from.x) * fwd,
      this.from.y + rise * Math.min(1, up),
      this.from.z + (this.to.z - this.from.z) * fwd,
    )
    for (const k of [0.3, 0.46]) if (old < k && t >= k) this.events.push({ type: 'climb', tag: this.groundTag })
    if (t >= 1) {
      this.vel.copy(this.carry)
      this.pos.copy(this.to)
      this.mode = 'ground'
      this.grounded = true
      this.coyote = 0.1
      this.climbLeft = -1
      this.settle = 0.1
      this.events.push({ type: 'land', tag: this.groundTag, speed: 1.1, part: 'hind' })
    }
  }

  // ---------------------------------------------------------------- 幹を登る
  /** 幹に正面から向かい、体が触れたら、前足をかけて立ち上がる。跳びつきはしない。 */
  private trunk(dt: number, w: Vector3, m: number): boolean {
    const dir = m > 0 ? w : new Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)),
      asked = this.buffer > 0
    // 胸の高さで、いちばん近い幹を探す。曲がった幹でも、触れた所の向きが分かる
    let out: Vector3 | null = null,
      gap = 0
    for (const y of [0.3, 0.2]) {
      const o = new Vector3(this.pos.x, this.pos.y + y, this.pos.z),
        q = this.col.nearest(o, asked ? 0.42 : BODY_R + 0.06)
      if (q?.tag !== 'bark') continue
      const d = o.sub(q.point).setY(0)
      if (d.length() < 0.02 || d.normalize().dot(dir) > -0.34) continue
      out = d
      gap = q.distance
      break
    }
    if (!out) {
      this.lean = Math.max(0, this.lean - dt)
      return false
    }
    // 前へ進み続けて 0.12 秒ほど触れているか、近くで跳ぶボタンを押したとき
    this.lean = m > 0 ? this.lean + dt : 0
    if (this.lean < 0.12 && !asked) return false
    this.buffer = 0
    this.lean = 0
    this.hug(out, gap)
    return true
  }

  private hug(n: Vector3, gap: number): void {
    this.mode = 'climb'
    this.climbNormal.copy(n).setY(0).normalize()
    this.climbGap = gap
    this.climbFrom = this.pos.y
    this.leap = null
    this.grounded = false
    this.gait = 0
    this.phase = 0
    this.vel.set(0, 0, 0)
    this.events.push({ type: 'grab', tag: 'bark' })
  }

  /** 空中で面に触れた。幹なら爪でとまり、壁なら勢いの残りで駆け上がる。 */
  private cling(n: Vector3): void {
    const h = this.col.raycast(new Vector3(this.pos.x, this.pos.y + 0.2, this.pos.z), new Vector3(-n.x, 0, -n.z).normalize(), 0.35)
    if (h?.tag === 'bark') {
      this.hug(h.normal, h.distance)
      this.phase = 1
      return
    }
    this.mode = 'scramble'
    this.climbLeft = 0.34
    this.climbNormal.copy(n).setY(0).normalize()
    this.leap = null
    this.vel.set(0, Math.max(2.2, Math.min(this.vel.y, 3.4)), 0)
    this.events.push({ type: 'climb', tag: h?.tag ?? this.groundTag })
  }

  /** 前足を左右交互にかけ替えて登る。前で上へ、後ろで下へ、左右で幹を回る。何もしなければ、その場にとまっている。 */
  private stepClimb(dt: number, inp: Input): void {
    const n = this.climbNormal,
      side = new Vector3(n.z, 0, -n.x),
      old = this.gait
    // はじめの 0.3 秒は、後ろ足で立ち上がって前足をかける
    this.phase = Math.min(1, this.phase + dt / 0.3)
    if (this.buffer > 0) {
      this.leapOff()
      return
    }
    // 幹が細くなって支えられない所まで来たら、それより上へは行かない
    const above = inp.y > 0 ? this.col.nearest(new Vector3(this.pos.x, this.pos.y + 0.4, this.pos.z), 0.34) : null,
      topped = inp.y > 0 && above?.tag !== 'bark'
    const up = this.phase < 1 || topped ? 0 : inp.y,
      g = (this.gait * 2) % 1
    // 片方の足をかけ替える間は止まりかけ、かかった足で引くときに、ぐっと上がる
    const pull = up > 0 ? 0.3 + 1.05 * Math.sin(Math.PI * ease((g - 0.12) / 0.88)) : -0.55
    const want = up === 0 ? 0 : pull * Math.abs(up) * (inp.sprint && up > 0 ? 1.35 : 1)
    this.vel.y += (want - this.vel.y) * Math.min(1, dt * 14)
    this.pos.y += this.vel.y * dt
    this.gait = (this.gait + (this.vel.y * dt) / CLIMB_STRIDE + 1) % 1
    if (Math.floor(old * 2) !== Math.floor(this.gait * 2) && Math.abs(this.vel.y) > 0.05) this.events.push({ type: 'climb', tag: 'bark' })
    if (inp.x && this.phase >= 1) this.pos.addScaledVector(side, -inp.x * 0.42 * dt)
    // いちばん近い幹の面に沿い続ける。角でも向きがなめらかに変わる
    const o = new Vector3(this.pos.x, this.pos.y + 0.2, this.pos.z),
      near = this.col.nearest(o, 0.4)
    let hit = near?.tag === 'bark' ? near : null
    if (!hit) {
      const h = this.col.raycast(o, n.clone().negate(), 0.4)
      if (h?.tag === 'bark') hit = h
    }
    if (hit) {
      const d = new Vector3().subVectors(o, hit.point).setY(0),
        gap = d.length()
      if (gap > 1e-3) n.lerp(d.divideScalar(gap), 1 - Math.exp(-dt * 12)).normalize()
      this.climbGap = gap
      // 体は幹に沿わせる
      this.pos.addScaledVector(n, (BODY_R + 0.01 - gap) * Math.min(1, dt * 12))
    }
    const high = this.pos.y - this.climbFrom > 0.45
    if (inp.y > 0 && high && this.reachLedge(n)) return
    if (!hit) {
      this.mode = 'air'
      this.climbLeft = 0
      this.airTime = 0
      return
    }
    // 下まで来たか、枝の上に出たら、四つ足で立つ
    if (this.vel.y < 0 || up > 0) {
      const g0 = this.ground(0.12, 0.03)
      if (g0 && (this.vel.y < 0 || (high && g0.tag === 'bark' && g0.normal.y > 0.72))) {
        this.pos.y = g0.point.y
        this.mode = 'ground'
        this.grounded = true
        this.coyote = 0.1
        this.groundTag = g0.tag
        this.vel.set(n.x * 0.5, 0, n.z * 0.5)
        this.events.push({ type: 'land', tag: g0.tag, speed: 0.6, part: 'hind' })
      }
    }
  }

  /** 幹を蹴って、見ている場所へ跳び移る。狙う所がなければ、幹から離れて下りる。 */
  private leapOff(): void {
    this.buffer = 0
    const n = this.climbNormal,
      start = this.pos.clone()
    this.pos.addScaledVector(n, 0.03)
    this.leap = findLeap(this.col, this.pos, this.eye(new Vector3()), this.look(new Vector3()), { speed: 0, power: 5 })
    this.vel.set(0, 0, 0)
    this.climbLeft = 0
    this.from.copy(this.pos)
    if (this.leap) {
      this.pushOff(new Vector3(), 0)
      return
    }
    this.pos.copy(start)
    this.vel.set(n.x * 1.7, 1.4, n.z * 1.7)
    this.mode = 'air'
    this.airTime = 0
    this.events.push({ type: 'leap', power: 0.4 })
  }

  /** 壁を、残った勢いの分だけ駆け上がる。 */
  private stepScramble(dt: number, inp: Input): void {
    const n = this.climbNormal,
      w = new Vector3()
    this.climbLeft -= dt
    this.vel.y -= G * 0.75 * dt
    this.pos.y += this.vel.y * dt
    this.pos.addScaledVector(n, -0.02)
    this.collide(0.06)
    this.gait = (this.gait + dt * 1.9) % 1
    if (this.reachLedge(n)) return
    const wall = this.col.raycast(new Vector3(this.pos.x, this.pos.y + 0.2, this.pos.z), n.clone().negate(), 0.3)
    if (this.climbLeft <= 0 || this.vel.y < 0.2 || this.wish(inp, w) === 0 || !wall) {
      this.mode = 'air'
      this.climbLeft = 0
      this.airTime = 0
    }
  }
}
