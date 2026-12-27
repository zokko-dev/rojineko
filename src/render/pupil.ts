import { Vector3 } from 'three'
import type { Collider } from '../core/collider'
import { clamp } from '../core/math'
import type { ProbeReader } from './world'

/** 瞳孔。見ている先の明るさを数本の視線で測り、露出をゆっくり合わせる。 */
export class Pupil {
  exposure = 1
  private clock = 0
  private target = 1
  constructor(
    private readonly col: Collider,
    private readonly probes: ProbeReader,
    private readonly sun: Vector3,
  ) {}

  update(dt: number, eye: Vector3, look: Vector3, snap = false): number {
    this.clock -= dt
    if (this.clock <= 0 || snap) {
      this.clock = 0.1
      this.target = this.measure(eye, look)
    }
    const k = this.target < this.exposure ? 3.2 : 1.5 // 明るい所へはすばやく、暗い所へはゆっくり慣れる
    this.exposure *= snap ? this.target / this.exposure : Math.exp(Math.log(this.target / this.exposure) * (1 - Math.exp(-dt * k)))
    return this.exposure
  }

  private measure(eye: Vector3, look: Vector3): number {
    const side = new Vector3(-look.z, 0, look.x).normalize(),
      up = new Vector3().crossVectors(side, look),
      d = new Vector3(),
      p = new Vector3()
    let sum = 0,
      w = 0
    for (const [a, b, k] of [
      [0, 0, 2],
      [0.45, 0, 1],
      [-0.45, 0, 1],
      [0, 0.35, 1],
      [0, -0.4, 1.4],
      [0.4, -0.35, 1],
      [-0.4, -0.35, 1],
    ]) {
      d.copy(look).addScaledVector(side, a).addScaledVector(up, b).normalize()
      const h = this.col.raycast(eye, d, 60)
      let l = 0.42
      if (h) {
        p.copy(h.point).addScaledVector(h.normal, 0.06)
        const nl = Math.max(0, h.normal.dot(this.sun))
        l = 0.26 * (this.probes.at(p) + (nl > 0 && !this.col.raycast(p, this.sun, 60) ? (7.6 * nl) / Math.PI : 0))
      }
      sum += Math.log(Math.max(l, 0.004)) * k
      w += k
    }
    const mean = Math.exp(sum / w)
    // 完全には補正しない。日かげは暗く、日なたはまぶしく残す
    return clamp(0.4 / mean ** 0.58, 0.8, 4.4)
  }
}
