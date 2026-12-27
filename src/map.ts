import { clamp } from './core/math'
import type { Limit } from './core/cat'

/** 地図の窓に入る幅（m）。 */
const SPAN = 40

/**
 * 右上の小さい地図。北が上で、地図は回さない（回すと酔いやすい）。猫の印だけが、向いている方へ回る。
 * 絵は pipeline/map.py が、町の形から描く。動かすのは CSS の transform だけなので、町を描く速さには響かない。
 */
export class MiniMap {
  private readonly box = document.querySelector<HTMLElement>('#map')!
  private readonly sheet = document.querySelector<HTMLElement>('#map-sheet')!
  private readonly cat = document.querySelector<HTMLElement>('#map-cat')!
  /** 窓の大きさ（px）と、1 m あたりの px。 */
  private size = 0
  private scale = 0
  private last = ''

  constructor(private readonly L: Limit) {
    for (const e of this.sheet.querySelectorAll<HTMLElement>('[data-x]')) {
      e.style.left = `${((Number(e.dataset.x) - L.x0) / (L.x1 - L.x0)) * 100}%`
      e.style.top = `${((Number(e.dataset.z) - L.z0) / (L.z1 - L.z0)) * 100}%`
    }
    this.fit()
    addEventListener('resize', () => this.fit())
  }

  private fit(): void {
    const { L } = this
    this.size = this.box.clientWidth
    this.scale = this.size / SPAN
    this.sheet.style.width = `${(L.x1 - L.x0) * this.scale}px`
    this.sheet.style.height = `${(L.z1 - L.z0) * this.scale}px`
    this.last = ''
  }

  /** yaw は猫の向き。0 が北で、左回りに増える。 */
  update(x: number, z: number, yaw: number): void {
    const { L, scale, size } = this,
      px = (x - L.x0) * scale,
      pz = (z - L.z0) * scale
    // 町の端では地図を止めて、猫の印のほうを動かす
    const left = clamp(px - size / 2, 0, (L.x1 - L.x0) * scale - size),
      top = clamp(pz - size / 2, 0, (L.z1 - L.z0) * scale - size)
    const key = `${left.toFixed(1)} ${top.toFixed(1)} ${px.toFixed(1)} ${pz.toFixed(1)} ${yaw.toFixed(2)}`
    if (key === this.last) return
    this.last = key
    this.sheet.style.transform = `translate(${-left}px, ${-top}px)`
    this.cat.style.transform = `translate(${px - left}px, ${pz - top}px) rotate(${-yaw}rad)`
  }
}
