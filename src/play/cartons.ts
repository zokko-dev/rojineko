import { Vector3 } from 'three'
import type { Collider } from '../core/collider'
import type { WorldInfo } from '../render/assets'
import type { Tread } from './crops'
import { Mend } from './mend'

type Prop = WorldInfo['props'][number]
/** 段ボール箱の、高さと半分の幅・奥行き（m）。素材 cardboard_box_01 の寸法。 */
export const CARTON = { h: 0.34, x: 0.19, z: 0.26 }
/** 段階ごとの、残っている高さの割合。もとのまま、へこんだ、つぶれた。 */
export const LEFT = [1, 0.86, 0.17]

/** 段ボール箱 1 つ。left は今の高さの割合で、段階の値へすばやく近づく。 */
export class Carton {
  readonly pos: Vector3
  stage = 0
  left = 1
  /** 側面をかいた回数。前足を離しても、傷んだ分は残る。 */
  scratches = 0
  readonly mend = new Mend()
  /** 当たり判定を戻す。つぶれるまでは null。 */
  restore: (() => void) | null = null

  constructor(readonly prop: Prop) {
    this.pos = new Vector3(...prop.p)
  }
  /** 目当ての形になって止まっている。 */
  get still(): boolean {
    return this.left === LEFT[this.stage]
  }
  /** (x, z) が箱の上か。margin はおまけ（m）。 */
  over(x: number, z: number, margin: number): boolean {
    const { r, s } = this.prop,
      dx = x - this.pos.x,
      dz = z - this.pos.z,
      u = dx * Math.cos(r) - dz * Math.sin(r),
      v = dx * Math.sin(r) + dz * Math.cos(r)
    return Math.abs(u) < CARTON.x * s + margin && Math.abs(v) < CARTON.z * s + margin
  }
}

/** 段ボール箱。跳び乗るとへこみ、もう一度でつぶれる。描画には触れない。 */
export class Cartons {
  readonly list: Carton[]
  /** このコマでへこんだ・つぶれた箱と、もとに戻った箱。 */
  readonly events: Carton[] = []
  readonly healed: Carton[] = []

  constructor(
    private readonly col: Collider,
    props: Prop[],
    /** 当たり判定を外した・戻した。 */
    private readonly changed: () => void,
  ) {
    this.list = props.filter((p) => p.n === 'box').map((p) => new Carton(p))
  }

  /** 当たった面が、まだつぶれていない箱の一部なら、その箱を返す。 */
  atFace(face: number): Carton | undefined {
    return this.list.find(({ prop: { c }, stage }) => stage < 2 && c && face >= c[0] && face < c[0] + c[1])
  }

  update(dt: number, cat: Tread, lost: (p: Vector3, mend: Mend) => boolean): void {
    this.events.length = this.healed.length = 0
    for (const c of this.list) {
      const top = c.pos.y + CARTON.h * c.prop.s
      const landed = cat.fall > 1.3 && Math.abs(cat.pos.y - top) < 0.12 && c.over(cat.pos.x, cat.pos.z, 0.03)
      if (c.stage < 2 && (landed || c.scratches >= 6)) {
        // 6 回かくごとに一段ずつへこむ。高い所から跳び下りれば、1 度でつぶれる
        c.stage = landed && cat.fall > 4.6 ? 2 : c.stage + 1
        c.scratches = 0
        if (c.stage === 2 && c.prop.c) {
          c.restore = this.col.drop(...c.prop.c)
          this.changed()
        }
        this.events.push(c)
      }
      if (!c.still) {
        const goal = LEFT[c.stage]
        c.left = Math.max(goal, c.left - dt * 5.5)
      }
      if ((c.stage || c.scratches) && lost(c.pos, c.mend)) {
        c.scratches = 0
        if (!c.stage) continue
        c.stage = 0
        c.left = 1
        c.restore?.()
        c.restore = null
        this.changed()
        this.healed.push(c)
      }
    }
  }
}

/** つぶれていく途中の、頂点の位置。left は残っている高さの割合、seed は箱ごとの違い。 */
export function crumple(p: Vector3, left: number, seed: number): Vector3 {
  const { h, x: X, z: Z } = CARTON,
    k = 1 - left,
    t = Math.min(1, Math.max(0, p.y / h)),
    u = p.x / X,
    v = p.z / Z,
    // 側面は、腰が折れて外へふくらみ、低くなるほど蛇腹に畳まれる
    bulge = 1 + k * (0.17 * Math.sin(Math.PI * t) + 0.06 * Math.sin(Math.PI * 3 * t + seed)),
    // 天面は、足の乗ったまん中から沈む
    sag = k * (1 - Math.min(1, u * u)) * (1 - Math.min(1, v * v)) * t * 0.16 * (left > 0.5 ? 1.6 : 0.1),
    lean = k * t
  p.x = p.x * bulge + lean * 0.05 * Math.sin(seed * 3 + v * 2.2)
  p.z = p.z * bulge + lean * 0.045 * Math.cos(seed * 5 + u * 2)
  // 角ごとに、つぶれ方が違う
  p.y = p.y * (left + k * 0.13 * Math.sin(u * 1.9 + seed) * Math.cos(v * 1.7 + seed * 2)) - sag * h * 2
  if (p.y < 0.002) p.y = 0.002
  return p
}
