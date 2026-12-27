import { Vector3 } from 'three'
import type { Collider } from '../core/collider'
import { approach, step } from '../core/math'

/** 昼寝の深さ。main へはまぶた・喉の音・まわりの音の遠さとして渡す。 */
export class Nap {
  /** まぶた。0 開〜1 閉。 */
  lid = 0
  /** 喉を鳴らす大きさ 0〜1。 */
  purr = 0
  /** まわりの音が遠くなる度合い 0〜1。 */
  far = 0
  sunny = false
  /** 日なたでじっとしている時間（秒）。 */
  still = 0
  private clock = 0
  private readonly p = new Vector3()

  constructor(
    private readonly col: Collider,
    private readonly sun: Vector3,
  ) {}

  get asleep(): boolean {
    return this.still > 9
  }

  /** look は 1 秒あたりの視線の動き（ラジアン）。prey は、すぐ近くに獲物がいるか（いれば眠くならない）。 */
  update(dt: number, pos: Vector3, speed: number, crouch: number, ground: boolean, look: number, prey = false): void {
    this.clock -= dt
    if (this.clock <= 0) {
      this.clock = 0.4
      this.sunny = this.warm(pos)
    }
    const calm = ground && crouch > 0.5 && speed < 0.06
    if (!calm) this.still = 0
    // 首を大きく動かすと、少し目が覚める
    else if (look > 0.5) this.still = Math.max(0, this.still - dt * (3 + look * 4))
    else if (this.sunny) {
      if (!prey || this.asleep) this.still += dt
    } else this.still = Math.max(0, this.still - dt * 0.8)
    const s = this.still,
      k = (a: number, b: number) => step(a, b, s)
    // うとうと: 重くなったまぶたが、何度か持ち上がりながら下りていく
    const doze = 0.5 - 0.5 * Math.cos((s - 4) * 1.15),
      want = calm ? k(3.5, 9) * 0.42 + k(8, 20) * 0.42 + k(4, 7) * (1 - k(13, 20)) * doze * 0.24 : 0
    this.lid = approach(this.lid, want, want > this.lid ? 1.7 : calm ? 1.2 : 5.5, dt)
    this.purr = approach(this.purr, calm ? k(2.6, 6.5) : 0, calm ? 0.9 : 2.4, dt)
    this.far = approach(this.far, calm ? k(5, 17) : 0, calm ? 0.8 : 2.8, dt)
    if (!calm && this.lid < 0.003) this.lid = 0
  }

  /** 体に日が当たっているか。前・まん中・後ろの 3 点のうち 2 点。 */
  private warm(pos: Vector3): boolean {
    let n = 0
    for (const [x, z] of [
      [0, 0],
      [0.13, 0.05],
      [-0.13, -0.05],
    ])
      if (!this.col.raycast(this.p.set(pos.x + x, pos.y + 0.16, pos.z + z), this.sun, 60)) n++
    return n >= 2
  }
}
