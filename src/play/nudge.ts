import { Vector3 } from 'three'
import type { Collider } from '../core/collider'
import type { Tag } from '../core/ground'
import { step } from '../core/math'
import type { Body, Physics, Pusher } from './body'

const { max, min, hypot } = Math
/** 前足の先の丸みと、肩から届く長さ、楽に押せる長さ（m）。 */
const PAW = 0.014,
  FAR = 0.34,
  EASY = 0.24,
  /** 伸び上がって高くなる分。 */
  TIPTOE = 0.16
/** 物へ伸ばすときと、物を押すときの、前足の速さ（m/s）。 */
const GO = 0.42,
  PUSH = 0.085
/** 前足がこれより深く（m）食い込んだら、物が動くのを待つ。 */
const DEEP = 0.004
/** 何もない所へ伸ばした前足を、引っ込めるまでの秒数。 */
const IDLE = 0.55
/** 落ちるまでの余りがこれ（m）を切ると、物がぐらつき始める。 */
export const EDGE = 0.03
const DOWN = new Vector3(0, -1, 0),
  UP = new Vector3(0, 1, 0)

/** 物の、いちばん低い所と高い所。 */
function span(b: Body): [number, number] {
  const { shape: s, pos } = b
  if (s.kind === 'ball') return [pos.y - s.r, pos.y + s.r]
  let lo = Infinity,
    hi = -Infinity
  for (const p of b.pts) {
    const y = pos.y + v1.copy(p).applyQuaternion(b.rot).y
    lo = min(lo, y)
    hi = max(hi, y)
  }
  return [lo, hi]
}
const v1 = new Vector3(),
  v2 = new Vector3(),
  n0 = new Vector3()

/** 重心の真下から dir の向きへ、下の支えがどこまで続くか（m）。far まで続いていれば Infinity、もう支えがなければ 0。 */
export function margin(col: Collider, b: Body, dir: Vector3, far = 0.12): number {
  const [lo] = span(b)
  for (let s = 0; s <= far; s += 0.004) if (!col.raycast(v1.set(b.pos.x + dir.x * s, lo + 0.03, b.pos.z + dir.z * s), DOWN, 0.045)) return s
  return Infinity
}

/**
 * 前足でそっと押す。物を縁まで少しずつずらし、落とす。描画には触れない。
 * 物を動かすのは物理（body.ts）で、ここは前足の先の動きだけを決める。離せば、物はその場で止まる。
 */
export class Nudge {
  /** 前足の先と、押す向き（水平）。 */
  readonly tip = new Vector3()
  readonly dir = new Vector3()
  /** 前足を伸ばしているか。 */
  out = false
  /** 押している物。何もない所へ伸ばしたときは null。 */
  body: Body | null = null
  /** 物が落ちるまでの余り（m）。縁が近くになければ Infinity。 */
  left = Infinity
  /** 物がずれている速さ（m/s）と、こすれている面。 */
  slide = 0
  under: Tag = 'wood'
  /** 前足が伸びきりそう。体ごとにじり寄らないと、この先は押せない。 */
  strain = false
  /** このコマで、浮いた底が面に戻って鳴った。 */
  knock = false
  private t = 0
  /** 物を落とした後、前足を止めている。 */
  private stay = false
  /** 物が傾いたままになっている秒数。 */
  private tilt = 0
  private beat = 0
  private rest = 0
  private back = -1
  private readonly pusher: Pusher = { c: this.tip, r: PAW, v: new Vector3(), mass: 0.9 }

  constructor(
    private readonly world: Physics,
    private readonly col: Collider,
    private readonly rnd: () => number,
  ) {}

  /** 肩。cat は足もとの位置、low は体の沈み込み（0〜1）。 */
  private shoulder(cat: Vector3, look: Vector3, low: number): Vector3 {
    const l = hypot(look.x, look.z) || 1
    // 見上げているときは、伸び上がって高い所から足を出す
    return new Vector3(
      cat.x + (look.x / l) * 0.06,
      cat.y + 0.17 - low * 0.05 + TIPTOE * step(0.2, 0.45, look.y),
      cat.z + (look.z / l) * 0.06,
    )
  }

  /** これ以上寄ると、顔や胸が物に当たるか。 */
  private close(cat: Vector3, b: Body): boolean {
    return [0.14, 0.23].some((y) => b.distance(v1.set(cat.x + this.dir.x * 0.14, cat.y + y, cat.z + this.dir.z * 0.14), n0) < 0.025)
  }

  /** 見ている先で、前足の届く物。 */
  private find(eye: Vector3, look: Vector3, from: Vector3): Body | null {
    let best = 0.09,
      found: Body | null = null
    for (const b of this.world.bodies) {
      if (b.shape.kind === 'hull' || b.pos.distanceTo(from) > FAR + b.reach || b.distance(from, n0) > FAR) continue
      for (let s = 0.06; s < 0.62; s += 0.02) {
        const d = max(0, b.distance(v2.copy(eye).addScaledVector(look, s), n0)) + s * 0.03
        if (d < best && !this.col.blocked(from, b.pos)) {
          best = d
          found = b
        }
      }
    }
    return found
  }

  /** 伸ばし始める。eye は目の位置、look は見ている向き。 */
  begin(cat: Vector3, eye: Vector3, look: Vector3, low: number): void {
    const from = this.shoulder(cat, look, low)
    this.out = true
    this.stay = false
    this.t = this.tilt = this.beat = this.rest = 0
    this.back = -1
    this.left = Infinity
    this.body = this.find(eye, look, from)
    this.dir.set(look.x, 0, look.z).normalize()
    this.tip.copy(from).addScaledVector(this.dir, 0.06)
  }
  end(): void {
    this.out = this.strain = false
    this.body = null
    this.slide = 0
    this.left = Infinity
    this.pusher.v.set(0, 0, 0)
  }

  /** 前足を進める。戻り値は、物を押す球。押していなければ null。 */
  update(dt: number, cat: Vector3, look: Vector3, low: number): Pusher | null {
    if (!this.out) return null
    this.t += dt
    const from = this.shoulder(cat, look, low),
      b = this.body!
    if (b && (!this.world.bodies.includes(b) || b.pos.distanceTo(from) > FAR + 0.12)) {
      // 物が落ちた。前足を出したまま、ひと呼吸だけ止まる
      this.body = null
      this.strain = false
      this.slide = 0
      this.left = Infinity
      this.t = IDLE - 0.45
      this.stay = true
    }
    if (!this.body) {
      if (this.t >= IDLE) this.end()
      if (this.stay || !this.out) return null
      // 何もない。前足を少し出して、引っ込める
      const reach = 0.07 + 0.12 * Math.sin(Math.PI * min(1, this.t / IDLE))
      this.tip.copy(from).addScaledVector(look, reach)
      return null
    }
    // 物の重心を通るように押す。まん中を外すと、回るだけで進まない
    this.dir.set(b.pos.x - from.x, 0, b.pos.z - from.z).normalize()
    v1.set(look.x, 0, look.z).normalize()
    this.dir.lerp(v1, 0.35).normalize()
    const [lo, hi] = span(b),
      // 低い所を押す。高いと、縁まで行く前に倒れてしまう
      y = min(lo + (b.shape.kind === 'ball' ? 0.5 * (hi - lo) : max(0.2 * (hi - lo), PAW)), cat.y + 0.3),
      touch = v2.set(b.pos.x, y, b.pos.z).addScaledVector(this.dir, -b.reach - 0.03)
    for (let k = 0; k < 4; k++) touch.addScaledVector(this.dir, max(0, b.distance(touch, n0)))
    // 前足の先の球が、ちょうど触れる所
    touch.addScaledVector(this.dir, -PAW)
    const gap = v1.subVectors(touch, this.tip),
      ahead = gap.dot(this.dir),
      off = gap.length(),
      v = this.pusher.v.set(0, 0, 0)
    if (off > 0.006 && ahead > -DEEP) {
      // まだ触れていない
      this.tip.addScaledVector(gap, min(1, (min(GO, 0.05 + off * 5) * dt) / off))
    } else {
      // 触れている。高さと左右は物に合わせ、前へは、押しては休む
      this.tip.addScaledVector(gap.addScaledVector(this.dir, -ahead), min(1, dt * 12))
      const near = this.left < EDGE,
        ball = b.shape.kind === 'ball'
      if ((this.beat -= dt) <= 0) {
        if (this.rest > 0) {
          this.beat = this.rest
          this.rest = 0
        } else {
          this.beat = (near ? 0.16 : 0.24) + 0.2 * this.rnd()
          this.rest = (ball ? 0.06 : near ? 0.3 : 0.1) + (ball ? 0.1 : 0.22) * this.rnd()
        }
      }
      // 縁まで行く前に傾いてきたら、戻るのを待つ。倒れてしまった物は、そのまま押す。
      // 待っても戻らないのは、縁に掛かって前足にもたれているときなので、そのまま押し出す
      const up = v1.copy(UP).applyQuaternion(b.rot).y,
        steady = ball || this.left < 0.012 || up > 0.9965 || up < 0.8
      this.tilt = steady ? 0 : this.tilt + dt
      const moving = (steady || this.tilt > 0.5) && this.rest > 0 && this.tip.distanceTo(from) < FAR
      if (moving) {
        const s = PUSH * (near ? 0.45 : 1) * (0.75 + 0.5 * this.rnd())
        v.copy(this.dir).multiplyScalar(s)
        if (-ahead < DEEP) this.tip.addScaledVector(this.dir, s * dt)
      }
    }
    this.strain = this.tip.distanceTo(from) > EASY && !this.close(cat, b)
    return this.pusher
  }

  /** 物理を進めた後に呼ぶ。縁までの余りを測り、余りが少なければ、押すたびに物をぐらつかせる。 */
  after(dt: number): void {
    this.knock = false
    const b = this.body
    if (!this.out || !b) return
    this.slide = b.touching && !b.asleep ? hypot(b.vel.x, b.vel.z) : 0
    if (b.shape.kind === 'ball' && b.pos.distanceTo(this.tip) < b.reach + PAW + 0.012) {
      // 丸い物は、前足の先で抱えるように、横へ逃がさない
      const side = v1.crossVectors(this.dir, UP),
        k = 1 - Math.exp(-14 * dt)
      b.vel.addScaledVector(side, -b.vel.dot(side) * k)
      b.ang.addScaledVector(this.dir, -b.ang.dot(this.dir) * k)
    }
    const was = this.left
    this.left = margin(this.col, b, this.dir)
    if (this.back > 0 && (this.back -= dt) <= 0) this.knock = this.left > 0
    const up = v1.copy(UP).applyQuaternion(b.rot).y
    if (was >= EDGE && this.left < EDGE) this.under = this.col.raycast(v2.copy(b.pos), DOWN, b.reach + 0.05)?.tag ?? 'wood'
    if (this.left >= EDGE || this.left <= 0.001 || this.back > 0 || this.rest > 0 || up < 0.9965 || b.shape.kind === 'ball') return
    // 底の先を支えに、前へ少し傾く。重心が縁を越えない角度までなので、離していれば必ず戻る
    const [lo] = span(b),
      tall = b.pos.y - lo,
      lean = min(0.06, (0.55 * this.left) / tall),
      inertia = 1.4 * (tall * tall + this.left * this.left) + 0.0004,
      pull = (9.81 * this.left) / inertia,
      spin = Math.sqrt(2 * pull * lean) * (0.7 + 0.3 * this.rnd()),
      axis = new Vector3().crossVectors(UP, this.dir)
    b.wake()
    b.ang.addScaledVector(axis, spin)
    b.vel.add(axis.multiplyScalar(spin).cross(v2.copy(this.dir).multiplyScalar(-this.left).setY(tall)))
    this.back = (2 * spin) / pull + 0.05
  }
}
