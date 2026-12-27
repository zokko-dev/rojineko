import { Quaternion, Vector3 } from 'three'
import { Body, type Physics, type Stuff } from './body'

/** 本の、半分の大きさ（m）。厚み・高さ・奥行き。 */
export const BOOK = { x: 0.0125, y: 0.094, z: 0.064 }
const STUFF: Stuff = { mass: 0.24, friction: 0.62, bounce: 0.05, roll: 5, tag: 'book' }
/** 落とせる冊数。使い切ると、古い本から使い回す。 */
const ROOM = 16

/** 古本屋の表の棚から、1 冊ずつ落ちる本。棚の本は絵なので、落ちる分だけをここで作る。描画には触れない。 */
export class Books {
  readonly list: { body: Body; out: boolean }[]
  dirty = true
  private next = 0

  constructor(private readonly world: Physics) {
    this.list = Array.from({ length: ROOM }, () => ({ body: new Body({ kind: 'box', ...BOOK }, STUFF), out: false }))
  }

  /** 棚の at から、手前（out）へ 1 冊引き出して落とす。 */
  pull(at: Vector3, out: Vector3, random: () => number): void {
    const b = this.list[this.next++ % ROOM],
      { body } = b
    if (b.out) this.world.remove(body)
    b.out = true
    body.pos.copy(at).addScaledVector(out, BOOK.z + 0.01)
    // 背を手前に向けて立っている
    body.rot.setFromUnitVectors(new Vector3(0, 0, 1), out).multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 0.12))
    body.vel.copy(out).multiplyScalar(0.55 + 0.3 * random())
    // 頭から倒れ込みながら、ひねって落ちる。立ったまま着地しないようにする
    const twist = random() < 0.5 ? -1 : 1
    body.ang.set(out.z * 5.5 + out.x * 5 * twist, 1.5 * twist, -out.x * 5.5 + out.z * 5 * twist)
    body.wake()
    this.world.add(body)
    this.dirty = true
  }

  /** 猫が遠くにいて見えない間に、片付ける。 */
  update(gone: (p: Vector3) => boolean): void {
    for (const b of this.list) {
      if (!b.out) continue
      if (!b.body.asleep) this.dirty = true
      else if (gone(b.body.pos)) {
        this.world.remove(b.body)
        b.out = false
        this.dirty = true
      }
    }
  }
}
