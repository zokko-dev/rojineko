import { Matrix4, Quaternion, Vector3 } from 'three'
import type { WorldInfo } from '../render/assets'
import { Body, type Physics, type Stuff } from './body'
import { Mend } from './mend'

/** くわえられる距離（目から、m）と、口の太さ。 */
const BITE = 0.52,
  JAW = 0.085
/** くわえる所。口先からの位置（体の長さを 1 とする）。 */
export const GRIP = 0.42
/** 揺れのばねの強さと、おさまる速さ。STRIDE は 1 m 歩く間の足並み（ラジアン）。 */
const SPRING = 190,
  DAMP = 8.5,
  STRIDE = 17
const FISH: Stuff = { mass: 0.3, friction: 0.7, bounce: 0.02, roll: 4, tag: 'fish' }

/** くわえて持ち去れる魚 1 匹。matrix は、口先が原点で +x が尾、+y が上を向いた横腹。 */
export class Catch {
  readonly home = new Matrix4()
  readonly at = new Vector3()
  readonly matrix = new Matrix4()
  readonly body: Body
  /** shop は店の台、mouth は口の中、free は放した後。 */
  state: 'shop' | 'mouth' | 'free' = 'shop'
  readonly mend = new Mend()
  readonly size: number
  readonly kind: 'aji' | 'tai' | 'dry'

  constructor(def: WorldInfo['loose']['fish'][number]) {
    const x = new Vector3(...def.d),
      y = new Vector3(...def.up)
    this.size = def.size
    this.kind = def.kind
    this.home
      .makeBasis(x, y, new Vector3().crossVectors(x, y))
      .scale(new Vector3(def.size, def.size, def.size))
      .setPosition(...def.p)
    this.matrix.copy(this.home)
    this.at.set(...def.p).addScaledVector(x, def.size / 2)
    this.body = new Body({ kind: 'box', x: def.size * 0.46, y: def.size * 0.06, z: def.size * 0.12 }, FISH)
  }

  /** 体のまん中の位置。 */
  middle(out: Vector3): Vector3 {
    return this.state === 'free' ? out.copy(this.body.pos) : out.set(0.5, 0, 0).applyMatrix4(this.matrix)
  }
}

const ONE = new Vector3(1, 1, 1),
  p = new Vector3(),
  x = new Vector3(),
  y = new Vector3(),
  q = new Quaternion()

/** 魚をくわえて運ぶ。E でくわえ、もう一度 E で放す。描画には触れない。 */
export class Snatch {
  readonly list: Catch[]
  held: Catch | null = null
  /** 並びか位置が変わった。描く側が、送り終えたら false に戻す。 */
  dirty = true
  /** くわえた魚のしなり。x は横腹の向き、y は腹（下）の向き。くわえた所からの距離の 2 乗に掛ける。 */
  readonly bend = { x: 0, y: 0 }
  private readonly turn = new Quaternion()
  private readonly was = new Vector3()
  /** 尾の振れ。左右と上下の、角度と速さ。 */
  private readonly swing = { yaw: 0, yawBy: 0, dip: 0, dipBy: 0 }
  private walked = 0

  constructor(
    private readonly world: Physics,
    defs: WorldInfo['loose']['fish'],
  ) {
    this.list = defs.map((d) => new Catch(d))
  }

  /** 前足のボタンを押した。eye は目、look は見ている向き、vel は猫の速さ。くわえたか放したら、その魚を返す。 */
  press(eye: Vector3, look: Vector3, vel: Vector3): Catch | null {
    const h = this.held
    if (h) {
      this.held = null
      this.bend.x = this.bend.y = 0
      h.state = 'free'
      const { body } = h
      h.matrix.decompose(body.pos, body.rot, x)
      body.pos.copy(p.set(0.5, 0, 0).applyMatrix4(h.matrix))
      body.vel.copy(vel).addScaledVector(look, 0.5)
      body.ang.set(0, 0, 0)
      body.wake()
      this.world.add(body)
      this.dirty = true
      return h
    }
    let best: Catch | null = null,
      far = Infinity
    for (const c of this.list) {
      // 体の軸の上の 3 点のうち、口の届く先にいちばん近い所で測る
      for (const u of [0.2, 0.5, 0.75]) {
        if (c.state === 'free')
          p.set((u - 0.5) * c.size, 0, 0)
            .applyQuaternion(c.body.rot)
            .add(c.body.pos)
        else p.set(u, 0, 0).applyMatrix4(c.matrix)
        const t = Math.min(BITE, Math.max(0.05, p.sub(eye).dot(look))),
          d = p.addScaledVector(look, -t).length()
        if (d < JAW && d + t * 0.25 < far) {
          far = d + t * 0.25
          best = c
        }
      }
    }
    if (!best) return null
    if (best.state === 'free') this.world.remove(best.body)
    best.state = 'mouth'
    this.held = best
    this.dirty = true
    this.was.copy(eye)
    Object.assign(this.swing, { yaw: 0, yawBy: 0, dip: 0, dipBy: 1.6 })
    return best
  }

  /** くわえた魚の揺れ。向きを変えると尾が遅れてついてきて、歩くと足並みに合わせてはずむ。 */
  private shake(dt: number, eye: Vector3, rot: Quaternion): void {
    const s = this.swing,
      step = Math.max(dt, 1e-3),
      turned = q.copy(this.turn).conjugate().premultiply(rot),
      moved = p.subVectors(eye, this.was),
      speed = Math.min(6, Math.hypot(moved.x, moved.z) / step)
    this.turn.copy(rot)
    this.was.copy(eye)
    this.walked += speed * step
    const yaw = Math.max(-0.45, Math.min(0.45, (turned.y / step) * 0.14)),
      dip = Math.sin(this.walked * STRIDE) * Math.min(1, speed / 2.5) * 0.11 + Math.max(-0.3, Math.min(0.3, (moved.y / step) * 0.09))
    s.yawBy += ((yaw - s.yaw) * SPRING - s.yawBy * DAMP) * dt
    s.dipBy += ((dip - s.dip) * SPRING - s.dipBy * DAMP) * dt
    s.yaw += s.yawBy * dt
    s.dip += s.dipBy * dt
    // 身は重みで垂れ、揺れに遅れてしなる
    this.bend.x = -s.yaw * 0.3
    this.bend.y = 0.11 + s.dip * 0.55 + s.dipBy * 0.02
  }

  /** eye と rot はカメラの位置と向き。lost は、片付けてよい所にいるか。 */
  update(dt: number, eye: Vector3, rot: Quaternion, lost: (p: Vector3, mend: Mend) => boolean): void {
    const h = this.held
    if (h) {
      const { swing } = this
      this.shake(dt, eye, rot)
      // 口の先に、体を横にしてくわえる
      x.set(Math.cos(swing.yaw * 0.7), Math.sin(swing.yaw) * 0.35 - 0.06 - swing.dip * 0.5, -Math.sin(swing.yaw * 0.7)).normalize()
      y.set(0, 0, 1).addScaledVector(x, x.z).normalize()
      h.matrix.makeBasis(x, y, new Vector3().crossVectors(x, y)).scale(p.set(h.size, h.size, h.size))
      h.matrix.setPosition(p.set(0, -0.083, -0.14).addScaledVector(x, -GRIP * h.size))
      h.matrix.premultiply(new Matrix4().compose(eye, rot, ONE))
      this.dirty = true
    }
    for (const c of this.list) {
      if (c.state !== 'free') continue
      if (!c.body.asleep) {
        const s = p.set(c.size, c.size, c.size)
        c.matrix.compose(c.body.pos, c.body.rot, s).multiply(new Matrix4().makeTranslation(-0.5, 0, 0))
        this.dirty = true
      }
      if (lost(c.body.pos, c.mend)) {
        this.world.remove(c.body)
        c.state = 'shop'
        c.matrix.copy(c.home)
        this.dirty = true
      }
    }
  }
}
