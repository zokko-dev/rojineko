import type { Vector3 } from 'three'
import { clamp } from '../core/math'
import { TEARS, type Shading } from '../render/shading'
import type { Gadget } from './gadgets'
import { Mend } from './mend'

/** 最初の穴と、めくれた紙をすっかりむしった穴の半径、縦の裂け目の長さの半分（m）。 */
const HOLE = 0.024,
  OPEN = 0.085,
  RIP = 0.085

/** 障子の端や引き違いの太い木枠に前足が当たったら、すぐ脇の紙に爪が掛かる。寸法は pipeline/parts.py の window に合わせる。 */
export function paper(at: Vector3, g: Gadget, gap = 0.06): void {
  const [w, h] = g.size,
    n = w < 2.4 ? 2 : 4,
    pitch = (w - 0.07) / n,
    d = at.clone().sub(g.at),
    u = d.dot(g.right),
    i = clamp(Math.floor(u / pitch + n / 2), 0, n - 1),
    left = (i - n / 2) * pitch
  at.copy(g.at).addScaledVector(g.right, clamp(u, left + gap, left + pitch - gap))
  at.y += clamp(d.y, 0.11, h - 0.11)
}

/** 障子の破れ。穴とそこから下に伸びる裂け目は一緒に張り直す。 */
export class Tears {
  readonly list: { at: Vector3; size: number; rip: number; mend: Mend }[] = []

  constructor(
    private readonly S: Pick<Shading, 'tears' | 'torn'>,
    private readonly random: () => number,
  ) {}

  /** 穴を開け、爪で裂き、残った紙をむしる。抜け切った所では前足が空を切る。 */
  add(p: Vector3, g?: Gadget): 'hole' | 'rip' | 'open' | 'empty' {
    const at = p.clone()
    if (g) paper(at, g)
    let near = -1,
      best = 0.1 ** 2
    for (let i = 0; i < this.list.length; i++) {
      const d = this.list[i].at.distanceToSquared(at)
      if (d < best) {
        near = i
        best = d
      }
    }
    if (near < 0) {
      this.list.push({ at, size: HOLE * (0.8 + 0.5 * this.random()), rip: 0, mend: new Mend() })
      this.sent()
      return 'hole'
    }
    const t = this.list[near]
    if (t.size >= OPEN) return 'empty'
    const rip = !t.rip
    if (rip) t.rip = RIP * (0.75 + 0.6 * this.random())
    else t.size = Math.min(OPEN, t.size + 0.034)
    this.list.splice(near, 1)
    this.list.push(t)
    this.sent()
    return rip ? 'rip' : 'open'
  }

  update(lost: (p: Vector3, mend: Mend) => boolean): void {
    const n = this.list.length
    for (let i = n - 1; i >= 0; i--) {
      const t = this.list[i]
      if (lost(t.at, t.mend)) this.list.splice(i, 1)
    }
    if (n !== this.list.length) this.sent()
  }

  /** 新しい破れから送り、描けなくなった古いものだけ張り直す。同じ所を何度むしっても 2 枠まで。 */
  private sent(): void {
    let n = 0
    for (let i = this.list.length - 1; i >= 0; i--) {
      const { at, size, rip } = this.list[i]
      if (n + (rip ? 2 : 1) > TEARS) {
        this.list.splice(0, i + 1)
        break
      }
      this.S.tears[n++].set(at.x, at.y, at.z, size)
      if (rip) this.S.tears[n++].set(at.x, at.y + 0.03 - rip * 0.7, at.z, -rip)
    }
    this.S.torn.value = n
  }
}
