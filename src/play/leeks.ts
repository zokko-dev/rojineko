import { Vector2, Vector3 } from 'three'
import type { Collider } from '../core/collider'
import type { Tread } from './crops'
import { Mend } from './mend'

/** 倒れて、もう起き上がらなくなる、猫の速さ（m/s）と、葉がちぎれる速さ。 */
const FLATTEN = 3.6,
  SEVER = 5.6
/** 株に触れたとみなす距離（m）。 */
const TOUCH = 0.13

/** ねぎ 1 株。 */
export class Leek {
  /** しなる向きと角度（ラジアン）。 */
  readonly bend = new Vector2()
  private readonly swing = new Vector2()
  /** 折れて、起き上がらなくなった向きと角度。立っていれば長さ 0。 */
  readonly fallen = new Vector2()
  /** 葉先がちぎれて落ちた度合い（0〜1）。 */
  cut = 0
  severed = false
  readonly mend = new Mend()

  constructor(
    readonly pos: Vector3,
    /** 葉ごとの、株元からのずれ x・z と、葉先までの高さ（m）。 */
    readonly leaves: [number, number, number][],
  ) {}

  get harmed(): boolean {
    return this.severed || this.fallen.lengthSq() > 0
  }
  get still(): boolean {
    return this.bend.distanceToSquared(this.fallen) < 1e-5 && this.swing.lengthSq() < 1e-4 && (!this.severed || this.cut >= 1)
  }

  /** x・z の向きへ、速さ speed で押される。 */
  push(x: number, z: number, speed: number): void {
    const to = Math.min(1.42, 0.35 + speed * 0.19)
    this.swing.set(x, z).multiplyScalar(to * 16)
    if (speed > FLATTEN) this.fallen.set(x, z).multiplyScalar(to)
    if (speed > SEVER) this.severed = true
  }

  move(dt: number): void {
    // 折れた株はその場に寝たまま、立っている株はしなって戻る
    const damp = this.fallen.lengthSq() ? 26 : 5.5
    for (let left = Math.min(dt, 0.05); left > 0; left -= 1 / 240) {
      const h = Math.min(left, 1 / 240)
      this.swing.x += (this.fallen.x - this.bend.x) * 170 * h
      this.swing.y += (this.fallen.y - this.bend.y) * 170 * h
      this.swing.multiplyScalar(Math.exp(-damp * h))
      this.bend.addScaledVector(this.swing, h)
    }
    if (this.bend.length() > 1.5) this.bend.setLength(1.5)
    if (this.bend.distanceToSquared(this.fallen) < 1e-5 && this.swing.lengthSq() < 0.002) {
      this.bend.copy(this.fallen)
      this.swing.set(0, 0)
    }
    if (this.severed) this.cut = Math.min(1, this.cut + dt / 0.35)
  }

  heal(): void {
    for (const v of [this.bend, this.swing, this.fallen]) v.set(0, 0)
    this.cut = 0
    this.severed = false
  }
}

/** 畑のねぎ。そばを通るとしなり、走り抜けると折れて倒れ、全力だと葉がちぎれる。描画には触れない。 */
export class Leeks {
  readonly list: Leek[]
  /** このコマで折れた・ちぎれた株。 */
  readonly events: { leek: Leek; severed: boolean }[] = []

  constructor(col: Collider, defs: { p: [number, number, number]; leaves: [number, number, number][] }[]) {
    this.list = defs.map(({ p: [x, y, z], leaves }) => {
      const h = col.raycast(new Vector3(x, y + 0.3, z), new Vector3(0, -1, 0), 0.6)
      return new Leek(
        new Vector3(x, (h?.point.y ?? y) - 0.01, z),
        // 素材の y は北が＋なので、z に直す
        leaves.map(([a, b, top]) => [a, -b, top - y]),
      )
    })
  }

  private hit(l: Leek, x: number, z: number, speed: number): void {
    const before = l.harmed,
      cut = l.severed
    l.push(x, z, speed)
    if (l.harmed !== before || l.severed !== cut) this.events.push({ leek: l, severed: l.severed })
  }

  update(dt: number, cat: Tread, lost: (p: Vector3, mend: Mend) => boolean): void {
    this.events.length = 0
    const speed = Math.hypot(cat.vel.x, cat.vel.z)
    for (const l of this.list) {
      const dx = l.pos.x - cat.pos.x,
        dz = l.pos.z - cat.pos.z
      if (speed > 0.25 && dx * dx + dz * dz < TOUCH ** 2 && Math.abs(cat.pos.y - l.pos.y) < 0.35)
        this.hit(l, cat.vel.x / speed, cat.vel.z / speed, speed)
      if (!l.still) l.move(dt)
      if (l.harmed && lost(l.pos, l.mend)) l.heal()
    }
  }

  /** 前足ではたく。1 回で大きくしなり、続けると折れる。当たったら true。 */
  swat(at: Vector3, dir: Vector3, reach: number): boolean {
    let hit = false
    for (const l of this.list) {
      const t = Math.min(reach, Math.max(0, (l.pos.x - at.x) * dir.x + (l.pos.z - at.z) * dir.z)),
        flat = Math.hypot(at.x + dir.x * t - l.pos.x, at.z + dir.z * t - l.pos.z)
      if (flat > 0.1 || Math.abs(at.y + dir.y * t - l.pos.y - 0.15) > 0.3) continue
      const h = Math.hypot(dir.x, dir.z) || 1
      this.hit(l, dir.x / h, dir.z / h, l.bend.length() > 0.3 ? 4 : 3)
      hit = true
    }
    return hit
  }
}
