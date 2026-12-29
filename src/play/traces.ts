import * as THREE from 'three/webgpu'
import type { Hit } from '../core/collider'
import { Dig } from './dig'
import type { Assets } from '../render/assets'
import type { Town } from '../render/world'
import { Cement, type SlabDef } from './cement'
import { Feet, type Under } from './feet'
import type { Ink, Marks } from './marks'
import type { Noises } from './noises'
import { PAINT, fence, type FenceDef } from './paint'
import places from './places.json'
import type { RakeDef } from './furrows'
import { Holes } from './holes'
import type { Mend } from './mend'
import { Rake } from './rake'
import { MUD, Stains } from './stains'
import type { Washing } from './washing'

type Color = [number, number, number]
/** 缶からこぼれたペンキが広がる半径（m）。 */
const POOL = 0.34

/** 猫が残していく跡（土の足あと prints.ts のほか）。play.ts からは、ここだけを呼ぶ。 */
export class Traces {
  readonly group = new THREE.Group()
  /** どの面にも付けられる、色つきの肉球の跡。落ちた布などに付けるときも、これの press を呼ぶ。 */
  readonly stains: Stains
  /** 土を掘る前足と、掘った穴。 */
  readonly dig = new Dig(Math.random)
  private readonly holes: Holes
  private readonly feet = new Feet()
  private ink: Ink = PAINT

  static async load(assets: Assets, town: Town): Promise<Traces> {
    const [cement, wall, rake, soil, relief] = await Promise.all([
      Cement.load(assets, town, places.cement as unknown as SlabDef),
      fence(assets, town, places.fence as unknown as FenceDef),
      Rake.load(assets, town, places.rake as unknown as RakeDef),
      assets.color('soil'),
      assets.relief('soil'),
    ])
    return new Traces(town, cement, wall, rake, new Holes(town.shading, soil, relief))
  }

  private constructor(
    town: Town,
    readonly cement: Cement,
    wall: THREE.Group,
    readonly rake: Rake,
    holes: Holes,
  ) {
    this.holes = holes
    this.stains = new Stains(town.shading)
    this.group.add(cement.group, wall, rake.mesh, holes.mesh, this.stains.mesh)
    // はじめの場所からは、どれも見えない
    this.group.traverse((o) => (o.userData.later = true))
  }

  /** 前足の先に付いている色と、その濃さ（0〜1）。Paws.grime に使う。 */
  get grime(): { color: Color; amount: number } {
    const { paint, mud } = this.feet
    return paint > 0.04 ? { color: this.ink.color, amount: paint } : { color: MUD, amount: mud * 0.5 }
  }
  /** 前足の濡れ具合（0〜1）。Paws.damp に使う。 */
  get wet(): number {
    return this.feet.wet
  }
  /** 前足を振って、しずくを飛ばした。 */
  shake(): void {
    this.feet.shake()
  }

  /** 落ちた洗濯物の上を踏んだら、そこに跡を付ける。布の上でなければ false。 */
  cloth(at: THREE.Vector3, yaw: number, washing: Washing): boolean {
    const p = washing.under(at)
    if (!p) return false
    const ahead = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw)),
      right = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw)),
      // 後ろ足も、すぐ後ろを踏む
      hind = at
        .clone()
        .addScaledVector(ahead, -0.07)
        .addScaledVector(right, (Math.random() - 0.5) * 0.03),
      left = this.feet.step('hard')
    p.heap!.tread(at)
    if (left && left.grime !== 'wet') {
      washing.stamp(p, at, ahead, right, left.grime, left.amount)
      washing.stamp(p, hind, ahead, right, left.grime, left.amount * 0.8)
    }
    return true
  }

  /** 干してある布をはたいた。よごれた前足なら、肉球の跡が付く。 */
  slap(at: THREE.Vector3, dir: THREE.Vector3, reach: number, washing: Washing): void {
    const left = this.feet.step('hard')
    if (left && left.grime !== 'wet') washing.slap(at, dir, reach, left.grime, left.amount)
  }

  /** 前足が上がった。ground は置かれていた所の面、deep は踏む強さ、earth は足あとの残る土か。 */
  step(ground: Hit, yaw: number, deep: number, earth: boolean, marks: Marks, noises: Noises): void {
    const { point: at, normal, tag } = ground,
      ink = marks.inkAt(at)
    if (ink) this.ink = ink
    if (ink) noises.squelch(at, 0.5)
    if (this.cement.on(at)) {
      this.cement.stamp(at, yaw, deep)
      noises.squelch(at, deep)
      return
    }
    const under: Under = ink ? 'paint' : marks.waterAt(at) ? 'water' : earth ? 'earth' : tag === 'grass' ? 'lawn' : 'hard',
      left = this.feet.step(under)
    if (!left) return
    const color = left.grime === 'paint' ? this.ink.color : left.grime === 'mud' ? MUD : 'water'
    this.stains.press({ at, normal, yaw, color, amount: left.amount })
    // 後ろ足は、前足の跡のすぐそばに、少しずれて重なる
    const back = 0.052 + 0.03 * Math.random(),
      side = (Math.random() - 0.5) * 0.024,
      hind = new THREE.Vector3(at.x + Math.sin(yaw) * back + Math.cos(yaw) * side, at.y, at.z + Math.cos(yaw) * back - Math.sin(yaw) * side)
    hind.y -= ((hind.x - at.x) * normal.x + (hind.z - at.z) * normal.z) / normal.y
    this.stains.press({ at: hind, normal, yaw: yaw + (Math.random() - 0.5) * 0.3, color, amount: left.amount * 0.8 })
  }

  /** 猫が地面を進む間、毎フレーム呼ぶ。掃いた砂利を踏んだコマだけ、その場所と、蹴り上げた勢い（0〜1）を返す。 */
  walk(cat: THREE.Vector3, yaw: number, speed: number, noises: Noises): { at: THREE.Vector3; run: number } | null {
    const kick = this.rake.on(cat) ? this.rake.pass(cat, yaw, speed) : null
    if (kick) noises.grit(kick.at, 0.35 + 0.65 * kick.run)
    return kick
  }

  /** 土を掘る前足を進める。土をかいたコマだけ、その穴を返す。lost は、荒らした所を元に戻してよいか。 */
  scrape(dt: number, cat: THREE.Vector3, yaw: number, lost: (p: THREE.Vector3, mend: Mend) => boolean): Dig['hole'] {
    const bit = this.dig.update(dt, cat, yaw)
    if (this.dig.heal(lost) || bit) this.holes.show(this.dig.holes)
    if (!bit) return null
    this.feet.step('earth')
    return this.dig.hole
  }

  /** ペンキの缶が倒れた。owner は、片付けるときの目印。 */
  spill(owner: unknown, at: THREE.Vector3, marks: Marks): void {
    marks.spill(owner, at, POOL, 1, PAINT)
  }

  /** 足を置いた所の地面が、重みで沈む深さ（m）。 */
  give(at: THREE.Vector3): number {
    return this.cement.on(at) ? 0.008 : 0
  }

  /** cat は猫の位置、eye はカメラの位置、seen はその場所が画面に写っているか。 */
  update(dt: number, cat: THREE.Vector3, eye: THREE.Vector3, seen: (p: THREE.Vector3) => boolean): void {
    this.feet.dry(dt)
    this.cement.update(dt, eye)
    this.rake.update(dt, cat, eye, seen)
  }
}
