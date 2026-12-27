import { Vector3 } from 'three'
import type { Collider, Hit } from '../core/collider'
import { clamp, ease } from '../core/math'
import { EYE } from '../core/size'
import { CARTON, LEFT, type Carton, type Cartons } from './cartons'
import type { Gadget, Gadgets } from './gadgets'
import { paper as beside } from './tears'

/** 次の足を掛けるまでの秒数と、爪を立てて下ろす時間（秒）、上下の幅の半分（m）。 */
const BEAT = 0.22
export const PULL = 0.15,
  HALF = 0.072
/** 足もとから壁までの水平距離の上限（m）。 */
const REACH = 0.35
/** 障子の当たり判定の面から、奥に張った紙までの、前足が入る深さ（m）。 */
const SUNK = 0.068
/** 障子の当たり判定にはガラスと同じ印が付く。普通の窓や木登りの幹には爪を掛けない。 */
function solid(h: Hit | null, paper: boolean): h is Hit {
  return !!h && (paper ? h.tag === 'glass' : h.tag === 'wood' || h.tag === 'concrete') && Math.abs(h.normal.y) < 0.08
}

/** 壁で爪をとぐ。片方を引き下ろす間に、もう片方を壁から浮かせて上へ戻す。 */
export class Scratch {
  wall: Hit | null = null
  box?: Carton
  paper?: Gadget
  readonly left = new Vector3()
  readonly right = new Vector3()
  readonly dir = new Vector3()
  private readonly side = new Vector3()
  private readonly gap = new Vector3()
  private t = 0
  strokes = 0

  constructor(
    private readonly cartons?: Cartons,
    private readonly gadgets?: Gadgets,
  ) {}

  /** 両足を掛けられる広さと高さがある、目の前の壁を探す。hollow は、当たり判定だけがあって、中は空いている面か。 */
  begin(col: Collider, cat: Vector3, look: Vector3, low: number, hollow: (face: number) => boolean = () => false): boolean {
    if (look.y < -0.6 || look.y > 0.65) return false
    const from = cat.clone().setY(cat.y + EYE - low * 0.06),
      aim = look.clone().setY(0).normalize(),
      h = col.raycast(from, aim, REACH)
    if (!h || h.normal.dot(aim) > -0.8) return false
    const box = h.tag === 'wood' ? this.cartons?.atFace(h.face) : undefined,
      pane = h.tag === 'glass' ? this.gadgets?.find(from, aim, h.distance + 0.01)?.gadget : undefined,
      paper = pane?.kind === 'shoji' && pane.out.dot(h.normal) > 0.98 ? pane : undefined
    if ((!box && look.y < -0.3) || !solid(h, !!paper) || hollow(h.face)) return false
    const into = h.normal.clone().negate(),
      side = new Vector3(-into.z, 0, into.x).normalize()
    h.point.y += clamp(look.y * h.distance, -0.04, 0.08)
    // 短くはたいて開けた穴に、続けて爪を掛けられるよう少し下をねらう。
    if (paper) {
      h.point.y -= 0.03
      // 紙は枠の裏にある。太い木枠を避けて、紙に届く所まで足を入れる
      beside(h.point, paper, 0.09)
      h.point.addScaledVector(h.normal, -SUNK)
    }
    // 低い箱には、へこんだ後も両足の爪が側面に収まる高さで掛ける。
    if (box) h.point.y = Math.min(h.point.y, box.pos.y + CARTON.h * box.prop.s * LEFT[1] - 0.085)
    // 家の基礎と外壁の間には数 cm の段がある。細い柱や角、手前の障害物は避ける。
    for (const x of [-0.065, 0.065]) {
      for (const y of [-0.09, box ? 0.08 : 0.16]) {
        const p = from
            .clone()
            .addScaledVector(side, x)
            .setY(h.point.y + y),
          face = col.raycast(p, aim, h.distance + 0.035)
        if (!solid(face, !!paper) || face.normal.dot(h.normal) < 0.98 || face.distance < h.distance - 0.035) return false
        if (box && this.cartons?.atFace(face.face) !== box) return false
      }
    }
    this.wall = h
    this.box = box
    this.paper = paper
    this.dir.copy(into)
    this.side.copy(side)
    this.strokes = 0
    this.t = -0.14
    this.pose(h)
    return true
  }

  end(): void {
    this.wall = null
    this.box = undefined
    this.paper = undefined
  }

  /** 爪が掛かったコマだけ、そのひとかきの中心を返す。離れたり、よそを向いたりしたらやめる。 */
  update(dt: number, cat: Vector3, look: Vector3): Vector3 | null {
    const h = this.wall
    if (!h) return null
    const d = this.gap.subVectors(h.point, cat),
      reach = Math.hypot(d.x, d.z),
      facing = d.x * look.x + d.z * look.z
    if (
      look.dot(this.dir) < 0.55 ||
      look.y < (this.box ? -0.65 : -0.45) ||
      d.y < 0.1 ||
      d.y > 0.39 ||
      reach > REACH + 0.02 + (this.paper ? SUNK + 0.03 : 0) ||
      facing < 0.65 * reach
    ) {
      this.end()
      return null
    }
    this.t += dt
    this.pose(h)
    if (this.t < this.strokes * BEAT) return null
    if (this.box) this.box.scratches++
    const paw = this.strokes++ % 2 ? this.left : this.right
    return paw.clone().setY(h.point.y + 0.016)
  }

  private pose(h: Hit): void {
    const cycle = 2 * BEAT
    for (const s of [-1, 1]) {
      const t = (this.t + (s < 0 ? BEAT : cycle)) % cycle,
        back = clamp((t - PULL) / (cycle - PULL), 0, 1),
        lift = Math.sin(Math.PI * back),
        down = t < PULL ? ease(t / PULL) : 1 - ease(back),
        paw = s < 0 ? this.left : this.right
      paw
        .copy(h.point)
        .addScaledVector(this.side, s * (0.034 + 0.009 * lift - 0.004 * down))
        .addScaledVector(h.normal, 0.032 * lift)
        .setY(h.point.y + HALF * (1 - 2 * down))
    }
  }
}
