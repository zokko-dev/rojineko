import type { Vector3 } from 'three'
import { STIRS, type Shading } from '../render/shading'

interface Spot {
  dir: Vector3
  power: number
  age: number
}
/** 揺れがおさまるまでの秒数。 */
const LAST = 3.2

/** はたかれた草やのれんの揺れ。風の揺れ（Shading.sway）に、しばらく余分な揺れを足す。 */
export class Stir {
  private readonly spots: (Spot | null)[] = Array.from({ length: STIRS }, () => null)

  constructor(private readonly S: Pick<Shading, 'stirs' | 'stirred'>) {}

  /** at のまわり wide（m）を、dir の向きへ揺らす。power が 1 なら、草や布の先が目に見えて大きくしなる。空きがなければ、いちばん古い揺れと入れ替える。 */
  add(at: Vector3, dir: Vector3, wide: number, power: number): void {
    let k = this.spots.indexOf(null)
    if (k < 0) k = this.spots.reduce((best, s, i) => (s!.age > this.spots[best]!.age ? i : best), 0)
    this.spots[k] = { dir: dir.clone().normalize(), power, age: 0 }
    this.S.stirs.at[k].set(at.x, at.y, at.z, wide)
    this.S.stirred.value = 1
  }

  update(dt: number): void {
    if (!this.S.stirred.value) return
    this.spots.forEach((s, k) => {
      const by = this.S.stirs.by[k]
      if (!s) return
      s.age += dt
      if (s.age > LAST) {
        this.spots[k] = null
        by.set(0, 0, 0, 0)
        return
      }
      // すばやく倒れ、行き過ぎながら戻る
      const t = s.age,
        a = s.power * Math.min(1, t * 14) * Math.exp(-1.5 * t) * Math.cos(Math.max(0, t - 0.07) * 8.5)
      by.set(s.dir.x * a, s.dir.y * a - Math.abs(a) * 0.25, s.dir.z * a, s.age)
    })
    if (this.spots.every((s) => !s)) this.S.stirred.value = 0
  }
}
