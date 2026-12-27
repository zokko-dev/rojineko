import { Quaternion, Vector3 } from 'three'
import type { WorldInfo } from '../render/assets'
import { Body, type Physics, type Stuff } from './body'
import { Mend } from './mend'

/** 湯桶 1 つの、口と底の半径と、高さの半分（m）。伏せて積むので、広い口が下になる。 */
export const PAIL = { r0: 0.098, r1: 0.088, h: 0.0545 }
/** 下の段の数。1 つずつ減らして、三角に積む。 */
const BASE = 4
const STUFF: Stuff = { mass: 0.42, friction: 0.34, bounce: 0.22, roll: 0.7, tag: 'pail', kick: 1.25 }

/** 銭湯の前に、きれいな三角に積まれた湯桶。1 つをはたくと、上の桶も一緒に崩れる。描画には触れない。 */
export class Pails {
  readonly list: { body: Body; home: Vector3; turn: Quaternion }[] = []
  /** 並びか位置が変わった。描く側が、送り終えたら false に戻す。 */
  dirty = true
  private readonly mend = new Mend()
  private fallen = false
  /** 最後に勢いよく動いてからの秒数。 */
  private calm = 0
  /** 次によろけさせるまでの秒数と、手前の向き。 */
  private shaken = 0
  private readonly front = new Vector3()

  constructor(
    private readonly world: Physics,
    defs: WorldInfo['loose']['pails'],
    private readonly random: () => number,
  ) {
    for (const { p, d } of defs) {
      this.front.set(-d[2], 0, d[0])
      const at = new Vector3(...p),
        along = new Vector3(...d),
        gap = PAIL.r0 * 2 + 0.005
      for (let row = 0; row < BASE; row++)
        for (let i = 0; i < BASE - row; i++) {
          const body = new Body({ kind: 'cone', ...PAIL }, STUFF)
          body.pos.copy(at).addScaledVector(along, (i - (BASE - row - 1) / 2) * gap)
          body.pos.y += PAIL.h + row * (PAIL.h * 2 + 0.001)
          body.rot.setFromAxisAngle(new Vector3(0, 1, 0), i * 1.7 + row * 2.3)
          this.world.add(body)
          this.list.push({ body, home: body.pos.clone(), turn: body.rot.clone() })
        }
    }
  }

  update(dt: number, lost: (p: Vector3, mend: Mend) => boolean): void {
    const moving = this.list.filter(({ body }) => !body.asleep)
    if (moving.length) {
      this.dirty = this.fallen = true
      this.calm = moving.some(({ body }) => body.vel.lengthSq() > 0.6) ? 0 : this.calm + dt
      // 重なり合った丸い物は、細かく揺れ続けやすい。崩れ終わったら、こすれを強めて止める
      if (this.calm > 0.8)
        for (const { body } of moving)
          if (body.touching || body.leaning) {
            const k = Math.exp(-6 * dt)
            body.vel.multiplyScalar(k)
            body.ang.multiplyScalar(k)
            if (this.calm > 3) body.sleep()
          }
      this.shaken -= dt
      const hit = moving.find(({ body }) => body.vel.lengthSq() > 0.8)
      if (hit && this.shaken <= 0) {
        // 1 つを強くはたくと、その上に積まれた桶もよろけて、手前へ崩れる
        this.shaken = 0.6
        const v = hit.body.vel
        for (const { body } of this.list) {
          const high = body.pos.y - hit.body.pos.y,
            flat = Math.hypot(body.pos.x - hit.body.pos.x, body.pos.z - hit.body.pos.z)
          if (high < PAIL.h || flat > high + PAIL.r0) continue
          const s = () => this.random() - 0.5
          body.wake()
          body.vel.add(
            new Vector3(v.x * 0.35 + s() * 1.2 + this.front.x * 1.5, 0.5 * this.random(), v.z * 0.35 + s() * 1.2 + this.front.z * 1.5),
          )
          body.ang.add(new Vector3(s() * 12, s() * 4, s() * 12))
        }
      }
      // 支えを失った桶を起こす。眠っている物は、下が抜けても落ちないため
      for (const { body: low } of moving)
        for (const { body } of this.list)
          if (body.asleep && body.pos.y > low.pos.y + PAIL.h && body.pos.distanceTo(low.pos) < 0.3 && low.vel.lengthSq() > 0.02) body.wake()
    }
    if (!this.fallen || !lost(this.list[0].home, this.mend)) return
    this.fallen = false
    this.dirty = true
    for (const { body, home, turn } of this.list) {
      body.pos.copy(home)
      body.rot.copy(turn)
      body.sleep()
    }
  }
}
