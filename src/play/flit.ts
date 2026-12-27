import { Vector3 } from 'three'
import type { Collider } from '../core/collider'
import { approach } from '../core/math'
import type { Threat } from './flock'

const { max, min, sin, cos, exp, PI, atan2, hypot } = Math
const DOWN = new Vector3(0, -1, 0)
const v = new Vector3(),
  w = new Vector3()

/** 蝶 1 匹の動き。花から花へ、上下にゆれながら渡り歩く。描画には触れない。 */
export class Flit {
  readonly pos = new Vector3()
  readonly vel = new Vector3()
  yaw = 0
  pitch = 0
  /** 翼の角度。0 で水平、+で上、π/2 で閉じる。 */
  wing = 1.4
  resting = true
  private clock: number
  private goal = 0
  private phase = 0
  private glide = 0
  private wobble = 0
  private readonly hop = new Vector3()

  /** flowers は止まれる花の、てっぺんの位置。 */
  constructor(
    private readonly col: Collider,
    readonly flowers: Vector3[],
    private readonly rnd: () => number,
  ) {
    this.goal = (rnd() * flowers.length) | 0
    this.pos.copy(flowers[this.goal])
    this.yaw = rnd() * 6
    this.clock = 1 + rnd() * 5
  }

  update(dt: number, cat: Threat): void {
    const d = this.pos.distanceTo(cat.pos),
      scare = cat.asleep ? 0.15 : 0.32 + cat.speed * 0.22
    this.clock -= dt
    if (this.resting) {
      // 止まると翼を立てて閉じ、ときどきゆっくり開く
      const open = max(0, sin(this.clock * 1.9)) ** 3
      this.wing = approach(this.wing, 1.46 - open * 0.75, 7, dt)
      this.pitch = approach(this.pitch, 0.18, 6, dt)
      if (this.clock <= 0 || d < scare) {
        this.resting = false
        this.next(d < scare ? cat.pos : null)
        this.vel.set(0, d < scare ? 1.1 : 0.6, 0)
        this.clock = 12 + this.rnd() * 10
      }
      return
    }
    if (d < scare + 0.15) {
      v.subVectors(this.pos, cat.pos).setY(0).normalize()
      this.vel.addScaledVector(v, dt * 9)
      this.vel.y += dt * 7
      if (this.rnd() < dt * 4) this.next(cat.pos)
    }
    const to = this.flowers[this.goal],
      flat = hypot(to.x - this.pos.x, to.z - this.pos.z),
      near = flat < 0.5
    // まっすぐ飛ばない: 半秒ごとに気まぐれに向きを変える
    this.wobble -= dt
    if (this.wobble <= 0) {
      this.wobble = 0.16 + this.rnd() * 0.38
      const a = this.rnd() * 2 * PI,
        k = near ? 0.25 : 1.25
      this.hop.set(cos(a) * k, (this.rnd() - 0.42) * (near ? 0.5 : 2.0), sin(a) * k)
    }
    v.set(to.x - this.pos.x, 0, to.z - this.pos.z)
      .normalize()
      .multiplyScalar(near ? flat * 1.6 : 0.85)
    v.y = (to.y + (near ? 0 : 0.35 + 0.25 * sin(this.phase * 0.07)) - this.pos.y) * (near ? 2.2 : 0.9)
    v.add(this.hop)
    this.vel.lerp(v, 1 - exp(-dt * 4.2))
    // 壁や草むらに突っ込まない
    const s = this.vel.length(),
      h = s > 0.05 ? this.col.raycast(this.pos, w.copy(this.vel).divideScalar(s), 0.35) : null
    if (h && !near) {
      this.vel.addScaledVector(h.normal, max(0, 0.6 - this.vel.dot(h.normal)) * min(1, dt * 14))
      this.vel.y += dt * 5
    }
    const floor = this.col.raycast(this.pos, DOWN, 0.16)
    if (floor && !near) this.vel.y += dt * 6
    this.glide -= dt
    if (this.glide < -1.2 - this.rnd() * 2) this.glide = 0.1 + this.rnd() * 0.16
    const beat = this.glide <= 0
    if (beat) this.phase += dt * 2 * PI * 10.5
    this.wing = approach(this.wing, beat ? 0.35 + 1.05 * sin(this.phase) : 0.42, 60, dt)
    // 打ち下ろすたびに、体がふわっと持ち上がる
    this.pos.addScaledVector(this.vel, dt)
    this.pos.y += beat ? cos(this.phase) * dt * -0.28 : -dt * 0.18
    const want = atan2(this.vel.x, this.vel.z),
      turn = atan2(sin(want - this.yaw), cos(want - this.yaw))
    this.yaw += turn * (1 - exp(-dt * 7))
    this.pitch = approach(this.pitch, 0.5 + this.vel.y * 0.25, 6, dt)
    if (flat < 0.05 && Math.abs(this.pos.y - to.y) < 0.05 && d > scare + 0.3) {
      this.pos.copy(to)
      this.resting = true
      this.vel.set(0, 0, 0)
      this.clock = 3 + this.rnd() * 9
    } else if (this.clock <= 0) {
      this.next(null)
      this.clock = 10
    }
  }

  private next(away: Vector3 | null): void {
    let best = this.goal,
      score = -9
    for (let k = 0; k < 7; k++) {
      const i = (this.rnd() * this.flowers.length) | 0,
        f = this.flowers[i]
      if (i === this.goal) continue
      const s = -Math.abs(f.distanceTo(this.pos) - 2.4) * 0.5 + (away ? min(f.distanceTo(away), 6) : 0) + this.rnd()
      if (s > score) {
        score = s
        best = i
      }
    }
    this.goal = best
  }
}
