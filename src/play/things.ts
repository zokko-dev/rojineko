import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import type { Collider } from '../core/collider'
import type { Tag } from '../core/ground'
import { step as ramp } from '../core/math'
import type { Assets, Relief, WorldInfo } from '../render/assets'
import type { N, Shading } from '../render/shading'
import { movingDepth } from '../render/shadowmap'
import type { Town } from '../render/world'
import { BIKE, bicycle, painted } from './bikes'
import { Body, Physics, reachOf, type Impact, type Pusher, type Shape, type Stuff } from './body'
import { Mend } from './mend'
import { CONE_STUFF, trafficCone } from './cone'
import type { Tread } from './crops'
import { POTS, earthen, ringsOf } from './pots'
import { VASE, pottery, withSoil } from './pottery'
import { BRUSH_STUFF, PAINT_H, PAINT_STUFF, brush, paintTin } from './paint'
import { PropLook, potted, seedOf, type Part, type ShadowPart } from './potted'
import type { Caster, ShadowShape } from './shadow'
import { CAN, TIN, ballGeometry, canGeometry, tinGeometry } from './shapes'
import { solid } from './solid'
import { TROWEL_STUFF, trowel } from './trowel'
import { TOPPLERS, toppling, type Water } from './topple'
import { Ware, glazed, type Wreck } from './wreck'

const {
  abs,
  atan,
  attribute,
  clamp,
  dot,
  faceDirection,
  float,
  fract,
  length,
  max,
  mix,
  normalWorldGeometry,
  normalize,
  positionGeometry,
  positionWorld,
  sin,
  smoothstep,
  texture,
  varying,
  vec2,
  vec3,
  vec4,
  acos,
  cameraPosition,
  step,
} = TSL as unknown as Record<string, N>
type V3 = [number, number, number]

/** 物の置き場所。高さは真下の面に合わせる。yaw は向き、tilt は傾き（ラジアン）、look は缶の絵の番号（三角コーンでは、1 が貼り紙付き）。 */
export interface ThingDef {
  kind: Kind
  at: V3
  yaw?: number
  look?: number
  tilt?: number
}
type Prop = WorldInfo['props'][number]
type Kind =
  | 'planter'
  | 'pot'
  | 'plant'
  | 'can'
  | 'tin'
  | 'jouro'
  | 'tennis'
  | 'temari'
  | 'rubber'
  | 'vase'
  | 'flowers'
  | 'cone'
  | 'trowel'
  | 'paint'
  | 'brush'
  | 'prop'
  | 'bike'
/** 音や、まわりに残る跡のための出来事。spill は花瓶や桶の水、ペンキがこぼれた所、floor は当たった面の向き。 */
type ThingEvent =
  | { type: 'hit' | 'roll'; what: string; tag: Tag; pos: THREE.Vector3; speed: number }
  | { type: 'break' | 'spill'; what: string; tag: Tag; pos: THREE.Vector3; speed: number; floor: THREE.Vector3; owner: Thing }

const STUFF: Record<Kind, Stuff> = {
  planter: { mass: 0.42, friction: 0.6, bounce: 0.16, roll: 1.5, tag: 'planter' },
  can: { mass: 0.034, friction: 0.38, bounce: 0.34, roll: 0.45, tag: 'can' },
  tin: { mass: 0.03, friction: 0.4, bounce: 0.3, roll: 0.8, tag: 'can' },
  jouro: { mass: 0.5, friction: 0.45, bounce: 0.2, roll: 1.6, tag: 'jouro' },
  tennis: { mass: 0.057, friction: 0.65, bounce: 0.72, roll: 0.8, tag: 'ball' },
  temari: { mass: 0.08, friction: 0.6, bounce: 0.42, roll: 0.9, tag: 'temari' },
  rubber: { mass: 0.075, friction: 0.6, bounce: 0.68, roll: 0.45, tag: 'rubber' },
  vase: { mass: 0.62, friction: 0.4, bounce: 0.05, roll: 1.3, tag: 'vase', lift: 0 },
  flowers: { mass: 0.03, friction: 0.8, bounce: 0.02, roll: 6, tag: 'leaf' },
  pot: { mass: 2, friction: 0.62, bounce: 0.06, roll: 1.6, tag: 'pot', lift: 0 },
  plant: { mass: 1, friction: 0.8, bounce: 0.01, roll: 6, tag: 'leaf', lift: 0.1 },
  cone: CONE_STUFF,
  trowel: TROWEL_STUFF,
  paint: PAINT_STUFF,
  brush: BRUSH_STUFF,
  /** 町の小物。重さなどは topple.ts の表から取る。 */
  prop: { mass: 1, friction: 0.5, bounce: 0.1, roll: 1.5, tag: 'planter' },
  bike: BIKE,
}
const SHARD: Stuff = { mass: 0.5, friction: 0.5, bounce: 0.22, roll: 5, tag: 'shard' }
/** 焼き物が割れる、ぶつかる速さ（m/s）。縁側から、すぐ下の石（段差 19 cm）へ落ちると約 1.9、土（43 cm）へ落ちると約 2.9 になる。 */
const BREAK = 0.7,
  BREAK_WOOD = 2,
  BREAK_SOFT = 1.6
/** 何かに触れて、ほとんど止まっている。 */
const calm = (b: Body): boolean => b.touching && b.vel.lengthSq() < 0.01 && b.ang.lengthSq() < 0.5
/** 当たった面の硬さに応じて、割れるかを決める。tough は割れにくさで、花瓶が 1。 */
export const breaks = (speed: number, tag: Tag, tough = 1): boolean =>
  speed / tough > (tag === 'soil' || tag === 'grass' || tag === 'plant' ? BREAK_SOFT : tag === 'wood' ? BREAK_WOOD : BREAK)

/** 割れ物の中身 1 つ。at は器の中での位置、fling は、もとの場所から離れる向きへ飛び出す速さ（m/s）。 */
interface Contents {
  make: Make
  at: THREE.Vector3
  stuff: Stuff
  fling?: number
}
/** 1 種類の物の作り。 */
interface Make {
  shape: Shape
  parts: Part[]
  shadow: ShadowPart[]
  /** 割れる物なら、その焼き物と、割れにくさ（花瓶が 1）、大きさの倍率。 */
  ware?: Ware
  tough?: number
  size?: number
  /** 割れたときに広がる土の、半径（m）。 */
  soil?: number
  /** 桶に入っている水。 */
  water?: Water
  /** 割れたときに外へ出る中身。 */
  inside?: Contents[]
}
/** 町にもとから置いてある物との結びつき。触られるまでは町が描き、猫が触れたときだけ、動く物に替わる。 */
interface Rooted {
  /** 鉢と、植えてある草。 */
  props: Prop[]
  /** 当たり判定の三角形（はじめの番号と枚数）。 */
  col: [number, number] | undefined
  /** 小さくて、猫がよけずに蹴散らせる。 */
  small: boolean
  /** 口の高さと、いちばん太い所の半径（m）。 */
  top: number
  wide: number
  /** 町が描かない物（自転車）なら true。置いてある間も、こちらで描く。 */
  ours?: boolean
  /** 当たり判定を戻す。 */
  restore: (() => void) | null
  /** 猫が突っ込んで、もう勢いを減らした。 */
  rammed: boolean
}

export class Thing {
  readonly body: Body
  readonly meshes: THREE.Mesh[]
  /** はじめに置いた場所と向き。 */
  readonly home = new THREE.Vector3()
  readonly homeRot = new THREE.Quaternion()
  /** 町の外へ落ちたか、割れたか、置く所がなかった。 */
  gone = false
  /** 割れた後の姿と、割れたときに外へ出る中身。 */
  wreck: Wreck | null = null
  readonly inside: Thing[] = []
  /** 中の水を、もうこぼした。水の入っていない物では、はじめから true。 */
  dry: boolean
  rooted: Rooted | null = null
  /** いまは町の側で描いている。 */
  asleepInTown = false
  readonly mend = new Mend()
  readonly shadow: ShadowPart[]
  /** 影の地図に描く形（CASTS の物だけ）。 */
  cast: THREE.Group | null = null
  private quiet = 0
  private spin = 0

  constructor(
    readonly kind: Kind,
    readonly make: Make,
    stuff = STUFF[kind],
  ) {
    this.body = new Body(make.shape, stuff)
    this.dry = !this.wet
    this.meshes = make.parts.map(({ geometry, material }) => {
      const m = new THREE.Mesh(geometry, material)
      m.matrixAutoUpdate = m.matrixWorldAutoUpdate = false
      m.renderOrder = 5
      return m
    })
    this.shadow = make.shadow
  }

  /** 描画の行列を、体に合わせる。 */
  sync(): void {
    this.meshes.forEach((m, i) => {
      m.matrixWorld.compose(this.body.pos, this.body.rot, ONE).multiply(this.make.parts[i].local)
      m.visible = (!this.gone && !(this.dry && this.make.parts[i].liquid)) || (this.asleepInTown && !!this.rooted?.ours)
    })
  }

  /** はじめに水やペンキが入っている物。 */
  get wet(): boolean {
    return this.kind === 'vase' || this.kind === 'paint' || !!this.make.water
  }

  /** もとの場所から離れた度合い。置いてあるままなら 0、2 cm 半ずれれば 1。影を簡単な形で落とす物は、動く側に替わったときから 1。 */
  get left(): number {
    if (this.wreck || !this.cast) return 1
    return ramp(0.01, 0.025, this.body.pos.distanceTo(this.home) + this.body.rot.angleTo(this.homeRot) * 0.2)
  }

  /** ぶつかった音と、転がる音。続けて鳴り過ぎないようにする。 */
  sound(dt: number, i: Impact | undefined, out: ThingEvent[]): void {
    this.quiet -= dt
    const what = this.body.stuff.tag
    if (i && i.speed > 0.28 && this.quiet <= 0) {
      out.push({ type: 'hit', what, tag: i.tag, pos: this.body.pos.clone(), speed: i.speed })
      this.quiet = 0.05 + 0.03 / i.speed
      this.spin = 0
      return
    }
    this.spin += this.body.rolled
    if (this.spin > 1.15 && this.body.touching) {
      this.spin -= 1.15
      const v = this.body.vel.length()
      if (v > 0.12 && (what === 'can' || what === 'jouro'))
        out.push({ type: 'roll', what, tag: 'concrete', pos: this.body.pos.clone(), speed: Math.min(v, 3) })
    }
  }
}
/** 影の地図に描くときの材質。 */
const SHADE = movingDepth()
/** はじめの場所からは見えない所にだけ置く物。 */
const ASIDE = new Set<Kind>(['cone', 'trowel', 'paint', 'brush', 'vase', 'bike'])
/** 影を、町の影の地図に実際の形で描く物。背が高く、影の広い物。 */
const CASTS = new Set<Kind>(['prop', 'bike', 'cone', 'paint'])
const ONE = new THREE.Vector3(1, 1, 1),
  DOWN = new THREE.Vector3(0, -1, 0)
/** 花瓶の高さの半分（m）。 */
const VASE_H = VASE[VASE.length - 1].out[1] / 2

/** 缶の絵。実在しない銘柄。 */
function label(k: number): THREE.CanvasTexture {
  const c = document.createElement('canvas'),
    W = (c.width = 1024),
    H = (c.height = k === 2 ? 256 : 640),
    g = c.getContext('2d')!,
    serif = '"Hiragino Mincho ProN","Yu Mincho","Noto Serif JP",serif',
    sans = '"Hiragino Sans","Yu Gothic","Noto Sans JP",sans-serif'
  const text = (s: string, x: number, y: number, size: number, font: string, fill: string, weight = 700, gap = 0) => {
    g.font = `${weight} ${size}px ${font}`
    g.fillStyle = fill
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    if (!gap) g.fillText(s, x, y)
    else [...s].forEach((ch, i) => g.fillText(ch, x, y + i * gap))
  }
  if (k === 0) {
    const q = g.createLinearGradient(0, 0, 0, H)
    q.addColorStop(0, '#3a2115')
    q.addColorStop(1, '#20110b')
    g.fillStyle = q
    g.fillRect(0, 0, W, H)
    g.fillStyle = '#b8924e'
    g.fillRect(0, 34, W, 9)
    g.fillRect(0, H - 46, W, 9)
    g.fillRect(0, 52, W, 3)
    for (const x of [256, 768]) {
      g.fillStyle = '#e9ddc2'
      g.beginPath()
      g.ellipse(x, 300, 128, 196, 0, 0, 7)
      g.fill()
      g.strokeStyle = '#b8924e'
      g.lineWidth = 7
      g.beginPath()
      g.ellipse(x, 300, 112, 178, 0, 0, 7)
      g.stroke()
      text('路地珈琲', x, 188, 72, serif, '#33190e', 700, 74)
      g.fillStyle = '#a5321f'
      g.fillRect(x + 62, 330, 40, 74)
      text('微糖', x + 82, 350, 30, serif, '#f3e8d2', 700, 34)
    }
    for (const x of [0, 512, 1024]) {
      text('コーヒー', x, 150, 34, sans, '#cdb68a')
      for (let i = 0; i < 9; i++) {
        g.fillStyle = 'rgba(214,196,158,.75)'
        g.fillRect(x - 74, 200 + i * 22, 90 + ((i * 53) % 60), 6)
      }
      g.fillStyle = '#e9ddc2'
      g.fillRect(x - 70, 430, 140, 70)
      g.fillStyle = '#1a0f0a'
      for (let i = 0; i < 30; i++) if ((i * 7) % 5 !== 1) g.fillRect(x - 60 + i * 4, 438, (i * 3) % 4 === 0 ? 3 : 2, 54)
    }
  } else if (k === 1) {
    g.fillStyle = '#d9e4e2'
    g.fillRect(0, 0, W, H)
    g.fillStyle = '#2f6d58'
    g.fillRect(0, 0, W, 120)
    g.fillRect(0, H - 90, W, 90)
    for (const x of [256, 768]) {
      text('緑茶', x, 320, 150, serif, '#1f5341', 700, 0)
      text('朝摘み', x, 176, 44, serif, '#2f6d58')
      g.fillStyle = '#7da35b'
      for (let i = 0; i < 5; i++) {
        g.save()
        g.translate(x - 90 + i * 45, 455)
        g.rotate(-0.9 + i * 0.42)
        g.beginPath()
        g.ellipse(0, -20, 11, 34, 0, 0, 7)
        g.fill()
        g.restore()
      }
      text('無糖', x, 62, 40, sans, '#e8efe6')
    }
    for (const x of [0, 512, 1024])
      for (let i = 0; i < 10; i++) {
        g.fillStyle = 'rgba(40,86,70,.7)'
        g.fillRect(x - 80, 180 + i * 26, 100 + ((i * 41) % 60), 7)
      }
  } else {
    g.fillStyle = '#c9a63c'
    g.fillRect(0, 0, W, H)
    g.fillStyle = '#93261c'
    g.fillRect(0, 26, W, H - 52)
    for (const x of [256, 768]) {
      text('まぐろ', x - 60, 100, 92, serif, '#f4ead0')
      text('猫用', x + 170, 78, 44, sans, '#f0d27a')
      text('しらす入り', x + 10, 184, 46, serif, '#f0d27a')
      g.fillStyle = '#f4ead0'
      g.beginPath()
      g.ellipse(x + 165, 150, 46, 19, 0, 0, 7)
      g.fill()
      g.beginPath()
      g.moveTo(x + 202, 150)
      g.lineTo(x + 236, 130)
      g.lineTo(x + 236, 170)
      g.fill()
    }
  }
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.wrapS = THREE.RepeatWrapping
  t.anisotropy = 8
  t.flipY = false
  return t
}

type Mats = Awaited<ReturnType<Things['materials']>>

/** 倒せる物と、転がる物。 */
export class Things {
  readonly group = new THREE.Group()
  /** 町の鉢を替えた物。動いている鉢がない間は、まるごと外しておく。 */
  private readonly pottedGroup = new THREE.Group()
  readonly world: Physics
  readonly list: Thing[] = []
  readonly events: ThingEvent[] = []
  /** このコマで、もとの場所へ戻った物。 */
  readonly healed: Thing[] = []
  /** このコマで、町の側から動く物に替わった物と、町へ返した物。 */
  readonly taken: Thing[] = []
  readonly settled: Thing[] = []
  /** もとの場所から離れたまま、猫が見ていない時間（秒）。 */
  private readonly away = new Map<Thing, number>()
  private readonly geos = new Map<string, THREE.BufferGeometry>()
  private readonly vase: Ware
  /** 町の小物と同じ見た目の、動く物の作り方。八百屋の品物でも使う。 */
  look!: PropLook
  /** 割れる物の種類ごとの、破片。 */
  private readonly wares: Ware[] = []

  private constructor(
    private readonly S: Shading,
    private readonly town: Town,
    private readonly col: Collider,
  ) {
    this.world = new Physics(col)
    this.group.add(this.pottedGroup)
    // 置き場所は sync が直接書くので、毎コマたどって求め直さなくてよい
    this.group.updateMatrixWorld = () => {}
    // 物の行列は、動いたときに自分で書く。毎コマの更新で、眠っている百あまりの物をたどらせない
    this.group.updateMatrixWorld = () => {}
    this.vase = this.ware(new Ware('vase', town, pottery(VASE, 19, 21), SHARD, glazed(S, VASE_H)))
  }

  private ware(w: Ware): Ware {
    this.wares.push(w)
    this.group.add(w.group)
    return w
  }

  static async load(assets: Assets, town: Town, col: Collider, defs: ThingDef[]): Promise<Things> {
    const t = new Things(town.shading, town, col),
      [mats, props] = await Promise.all([t.materials(assets), assets.props()])
    const prop = (name: string) => {
      const [part] = props.get(name) ?? []
      if (!part) throw new Error(`小物 ${name} がありません`)
      return part.geometry.clone()
    }
    // 町の素材が変わって見つからない物があっても、残りは置く
    for (const d of defs)
      try {
        if (d.kind !== 'planter') t.add(d, t.make(d, mats, prop))
      } catch (e) {
        console.warn('物を置けません', d.kind, e)
      }
    for (let k = 0; k < 3; k++) {
      const c = new Thing('can', t.make({ kind: 'can', at: [0, 0, 0], look: k % 2 }, mats, prop))
      c.gone = true
      t.spare.push(c)
      t.enter(c)
    }
    const look = new PropLook(town.shading, assets, props)
    await t.topplers(look)
    t.bikes()
    await t.pots(look, { color: await assets.color('soil'), relief: await assets.relief('soil') })
    for (const d of defs) if (d.kind === 'planter') t.add(d, await t.planter(look))
    t.look = look
    return t
  }

  /** 縁側に置く、小さな鉢植え。町の白い鉢と同じ形で、大きさだけが違う。 */
  private async planter(look: PropLook): Promise<Make> {
    const kind = POTS.potplant_c,
      size = 0.6,
      { plant, offset: _, ...make } = await potted(look, kind, { n: 'potplant_c', p: [0, 0, 0], r: 0, s: size }, [], 0)
    return {
      ...make,
      ware: this.wares.find((w) => w.name === 'potplant_c')!,
      size,
      tough: kind.tough,
      soil: 0.07,
      inside: plant ? [{ make: plant, at: plant.at, stuff: { ...STUFF.plant, mass: plant.mass * size ** 3 } }] : undefined,
    }
  }

  /** 町に置いてある焼き物の鉢を、割れる物にする。 */
  private async pots(look: PropLook, ground: { color: THREE.Texture; relief: Relief }): Promise<void> {
    const { props } = this.town.info,
      seedling = (q: Prop, p: Prop) => Math.hypot(q.p[0] - p.p[0], q.p[2] - p.p[2]) < 0.1 && q.p[1] - p.p[1] > 0.1 && q.p[1] - p.p[1] < 0.3
    for (const [name, kind] of Object.entries(POTS)) {
      const ware = this.ware(
        new Ware(
          name,
          this.town,
          withSoil(pottery(ringsOf(kind), 31 + name.length, kind.pieces)),
          { ...SHARD, mass: kind.mass * 0.4 },
          earthen(this.S, kind, ground),
        ),
      )
      for (const p of props.filter((q) => q.n === name)) {
        // 素焼きの鉢には、別の小物の草が植えてある
        const grown = name === 'claypot' ? props.filter((q) => this.town.info.propInfo[q.n].plant && seedling(q, p)) : [],
          sunk = Math.max(0, (this.col.raycast(new THREE.Vector3(p.p[0], p.p[1] + 0.12, p.p[2]), DOWN, 0.2)?.point.y ?? 0) - p.p[1]),
          { plant, offset, ...make } = await potted(look, kind, p, grown, sunk),
          size = p.s,
          stuff = { ...STUFF.pot, mass: kind.mass * size ** 3 * (kind.soil && !plant ? 0.7 : 1) },
          t = new Thing(
            'pot',
            {
              ...make,
              ware,
              size,
              tough: kind.tough,
              soil: plant ? (make.shape.kind === 'cone' ? make.shape.r1 * 1.35 : 0) : 0,
              inside: plant ? [{ make: plant, at: plant.at, stuff: { ...STUFF.plant, mass: plant.mass * size ** 3 } }] : undefined,
            },
            stuff,
          )
        t.home.set(...p.p).add(offset.applyAxisAngle(new THREE.Vector3(0, 1, 0), p.r))
        t.homeRot.setFromAxisAngle(new THREE.Vector3(0, 1, 0), p.r)
        this.root(
          t,
          {
            props: [p, ...grown],
            col: p.c,
            small: !!kind.small,
            top: p.p[1] + kind.line[kind.line.length - 1][1] * size,
            wide: Math.max(...kind.line.map(([r]) => r)) * size,
          },
          p,
        )
      }
    }
  }

  /** 町に置いてある小物のうち、topple.ts の表にある物を、倒せる物にする。 */
  private async topplers(look: PropLook): Promise<void> {
    for (const p of this.town.info.props) {
      const kind = TOPPLERS[p.n]
      if (!kind) continue
      const { offset, tall, wide, ...make } = await toppling(look, kind, p),
        t = new Thing('prop', make, kind.stuff)
      t.home.set(...p.p).add(offset.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), p.r))
      t.homeRot
        .setFromAxisAngle(new THREE.Vector3(0, 1, 0), p.r)
        .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), kind.lean ?? 0))
      this.root(t, { props: [p], col: p.c, small: kind.small, top: p.p[1] + tall, wide }, p)
    }
  }

  /** 自転車。町の形には入っていないので、置いてある間もこちらで描く。 */
  private bikes(): void {
    const geometry = this.town.spare.get('bike')
    if (!geometry) return
    const { offset, tall, wide, ...make } = bicycle(geometry, painted(this.S))
    for (const { p, d, color, col } of this.town.info.loose.bike) {
      const t = new Thing('bike', make),
        turn = Math.atan2(-d[2], d[0])
      t.homeRot.setFromAxisAngle(new THREE.Vector3(0, 1, 0), turn)
      t.home
        .copy(offset)
        .applyQuaternion(t.homeRot)
        .add(new THREE.Vector3(...p))
      for (const m of t.meshes) m.userData.paint = new THREE.Color(...color)
      this.root(t, { props: [], col, small: false, top: p[1] + tall, wide, ours: true }, null)
      this.cast(t, true)
    }
  }

  /** 町の小物と結びつける。触られるまでは、町の側で描く。 */
  private root(t: Thing, r: Omit<Rooted, 'restore' | 'rammed'>, p: Prop | null): void {
    t.body.pos.copy(t.home)
    t.body.rot.copy(t.homeRot)
    t.rooted = { ...r, restore: null, rammed: false }
    t.asleepInTown = t.gone = true
    if (p) t.meshes.forEach((m) => (m.userData.seed = seedOf(p)))
    this.enter(t)
  }

  // ---------------------------------------------------------------- 質感
  private async materials(assets: Assets) {
    const S = this.S,
      n0 = normalize(normalWorldGeometry),
      mark = varying(attribute('mark', 'float')),
      local = varying(positionGeometry),
      q = S.uv0
    const [canC, canN, flowerC, flowerN, plain] = await Promise.all([
      assets.color('p_watering_can_metal_01'),
      assets.relief('p_watering_can_metal_01'),
      assets.color('p_periwinkle_plant'),
      assets.relief('p_periwinkle_plant'),
      assets.relief('concrete'),
    ])
    const model = (c: THREE.Texture, nm: Relief, name: string) => {
      const t = texture(c, q).bias(-0.7).toVar(),
        b = S.relief(nm, q, -0.4).toVar()
      return solid(name, S.shade({ albedo: t.rgb, rough: clamp(b.z, 0.15, 1), metal: b.w, normal: S.bump(n0, q, b, 1), geo: n0 }))
    }
    // 草花。葉と花びらは、絵の透けた所を抜く
    const flowers = (() => {
      const t = texture(flowerC, q).bias(-0.7).toVar(),
        b = S.relief(flowerN, q, -0.4).toVar(),
        n = n0.mul(faceDirection),
        m = solid(
          'flowers',
          vec4(
            S.shade({
              albedo: t.rgb,
              rough: max(b.z, 0.42),
              normal: S.bump(n, q, b, 0.7),
              geo: n,
              translucency: t.rgb.mul(vec3(1.25, 1.5, 0.5)),
              bias: 2.2,
            }),
            t.a,
          ),
        )
      m.alphaTest = 0.42
      return m
    })()
    const can = (t: THREE.Texture) => {
      const c = texture(t, q).bias(-0.5),
        w = vec2(local.x.add(local.y.mul(0.7)), local.z.sub(local.y.mul(0.8))),
        g = S.noise(w.mul(9)),
        fine = S.noise(w.mul(31)),
        metal = step(0.5, mark),
        rust = smoothstep(0.62, 0.82, g.x.mul(0.6).add(fine.y.mul(0.45))).mul(metal)
      // 飲み口の穴（印 2 の面）と、中が見える所（印 3）
      const hole = smoothstep(0.0072, 0.0066, length(local.xz.sub(vec2(0.0125, 0)).mul(vec2(1, 0.86))))
          .mul(step(1.5, mark))
          .mul(step(mark, 2.5)),
        alb = mix(
          mix(c.rgb.mul(g.y.mul(0.16).add(0.88)), vec3(0.62, 0.62, 0.6).mul(fine.x.mul(0.2).add(0.85)), metal),
          vec3(0.2, 0.085, 0.035),
          rust.mul(0.7),
        ).mul(float(1).sub(hole.mul(0.97)))
      return solid(
        'can',
        S.shade({
          albedo: alb,
          rough: mix(float(0.3), float(0.34), metal).add(fine.z.mul(0.12)).add(rust.mul(0.4)),
          metal: metal.mul(0.9).mul(float(1).sub(rust)).mul(float(1).sub(hole)),
          normal: S.bump(n0, q.mul(vec2(3, 2)), texture(plain.dent, q.mul(vec2(3, 2))), 0.1),
          geo: n0,
          ao: mix(float(1), smoothstep(0, 0.02, local.y.add(0.0155)).mul(0.6).add(0.4), step(2.5, mark)),
        }),
      )
    }
    // 玉は、中心からの向きで模様を決める
    const dir = normalize(local),
      fiber = S.noise(vec2(atan(dir.z, dir.x).mul(1.3), dir.y.mul(1.7)).mul(0.55)),
      felt = S.noise(vec2(atan(dir.z, dir.x).mul(3), dir.y.mul(4)).mul(0.31)),
      v = normalize(cameraPosition.sub(positionWorld))
    const tennis = (() => {
      const pts = Array.from({ length: 44 }, (_, i) => {
          const t = (i / 44) * Math.PI * 2,
            a = 0.42
          return new THREE.Vector3(
            (1 - a / 2) * Math.cos(t) + (a / 2) * Math.cos(3 * t),
            (1 - a / 2) * Math.sin(t) - (a / 2) * Math.sin(3 * t),
            2 * Math.sqrt((1 - a / 2) * (a / 2)) * Math.sin(2 * t),
          ).normalize()
        }),
        W = 256,
        H = 128,
        d = new Uint8Array(W * H * 4),
        p = new THREE.Vector3(),
        e = new THREE.Vector3(),
        w = new THREE.Vector3()
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          const a = (x / W) * Math.PI * 2,
            t = ((y + 0.5) / H) * Math.PI
          p.set(Math.cos(a) * Math.sin(t), Math.cos(t), Math.sin(a) * Math.sin(t))
          let best = 9
          for (let k = 0; k < 44; k++) {
            const A = pts[k],
              B = pts[(k + 1) % 44]
            e.subVectors(B, A)
            const u = Math.min(1, Math.max(0, w.subVectors(p, A).dot(e) / e.lengthSq()))
            best = Math.min(best, w.copy(A).addScaledVector(e, u).distanceToSquared(p))
          }
          const s = Math.min(255, Math.sqrt(best) * 700)
          d.set([s, s, s, 255], (y * W + x) * 4)
        }
      const t = new THREE.DataTexture(d, W, H, THREE.RGBAFormat)
      t.wrapS = THREE.RepeatWrapping
      t.minFilter = t.magFilter = THREE.LinearFilter
      t.needsUpdate = true
      const seam = smoothstep(0.17, 0.1, texture(t, q, 0).x),
        rim = float(1).sub(clamp(dot(n0, v), 0, 1)),
        dirt = smoothstep(0.4, 0.8, fiber.x)
      const alb = mix(
        mix(vec3(0.27, 0.33, 0.055), vec3(0.17, 0.165, 0.075), dirt.mul(0.85)).mul(felt.y.mul(0.7).add(0.62)),
        vec3(0.62, 0.61, 0.55),
        seam,
      )
      return solid(
        'tennis',
        S.shade({
          albedo: alb.mul(rim.mul(rim).mul(0.55).add(1)),
          rough: float(0.95),
          normal: normalize(n0.add(felt.xyz.sub(0.5).mul(0.3))),
          geo: n0,
          translucency: alb.mul(0.12),
          ao: float(1).sub(seam.mul(0.25)),
        }),
      )
    })()
    const temari = (() => {
      // 菊かがり: 極から放射状に色糸が折り返し、まん中に帯を巻く
      const lat = acos(clamp(abs(dir.y), 0, 1)).div(Math.PI / 2),
        lon = atan(dir.z, dir.x)
          .div(2 * Math.PI)
          .mul(12),
        zig = abs(fract(lon).sub(0.5)).mul(2),
        r = lat.sub(zig.mul(0.2)).toVar(),
        band = fract(r.mul(16)),
        k = r.mul(16).floor()
      const pick = (i: number) => smoothstep(0.02, 0, abs(k.sub(i))),
        red = vec3(0.5, 0.03, 0.022),
        gold = vec3(0.62, 0.36, 0.065),
        white = vec3(0.72, 0.68, 0.6),
        green = vec3(0.045, 0.16, 0.075),
        navy = vec3(0.022, 0.028, 0.085)
      let c: N = navy
      for (const [i, w] of [
        [0, gold],
        [1, white],
        [2, red],
        [3, red],
        [4, white],
        [5, gold],
        [6, green],
        [7, white],
        [8, red],
      ] as [number, N][])
        c = mix(c, w, pick(i))
      const belt = smoothstep(0.86, 0.865, lat),
        weave = step(0.5, fract(lat.mul(40).add(step(0.5, fract(lon.mul(4))).mul(0.5))))
      c = mix(c, mix(red, gold, weave), belt)
      const thread = sin(mix(lon.mul(60).add(lat.mul(90)), lat.mul(330), belt))
        .mul(0.5)
        .add(0.5)
      return solid(
        'temari',
        S.shade({
          albedo: c.mul(thread.mul(0.35).add(0.72)).mul(
            smoothstep(0, 0.14, band)
              .mul(smoothstep(1, 0.86, band))
              .mul(0.25)
              .add(0.75),
          ),
          rough: float(0.52),
          normal: normalize(n0.add(vec3(thread.sub(0.5).mul(0.22), 0, thread.sub(0.5).mul(-0.22)))),
          geo: n0,
          ao: thread.mul(0.2).add(0.8),
        }),
      )
    })()
    const rubber = (() => {
      const st = smoothstep(0.17, 0.155, abs(dir.y)),
        wear = smoothstep(
          0.5,
          0.8,
          S.noise(vec2(atan(dir.z, dir.x), dir.y).mul(0.6))
            .x.mul(0.6)
            .add(fiber.x.mul(0.4)),
        )
      return solid(
        'rubber',
        S.shade({
          albedo: mix(mix(vec3(0.38, 0.045, 0.038), vec3(0.58, 0.55, 0.49), st), vec3(0.33, 0.2, 0.16), wear.mul(0.45)),
          rough: float(0.42).add(wear.mul(0.35)),
          normal: n0,
          geo: n0,
        }),
      )
    })()
    return {
      tennis,
      temari,
      rubber,
      jouro: model(canC, canN, 'jouro'),
      flowers,
      cans: [0, 1, 2].map((k) => can(label(k))),
    }
  }

  // ---------------------------------------------------------------- 置く
  /** 同じ形は 1 つだけ作り、使い回す。 */
  private shared(key: string, make: () => THREE.BufferGeometry): THREE.BufferGeometry {
    let g = this.geos.get(key)
    if (!g) this.geos.set(key, (g = make()))
    return g
  }

  /** prop は、町の小物の形を名前で取り出す。 */
  private make(d: ThingDef, mats: Mats, prop: (name: string) => THREE.BufferGeometry): Make {
    const scaled = (k: number, x: number, y: number, z: number) =>
      new THREE.Matrix4().makeTranslation(x, y, z).multiply(new THREE.Matrix4().makeScale(k, k, k))
    /** 描く形と同じ形の影を落とす、いちばん普通の作り。 */
    const plain = (shape: Shape, geometry: THREE.BufferGeometry, material: THREE.Material, local = new THREE.Matrix4()): Make => ({
      shape,
      parts: [{ geometry, material, local }],
      shadow: [{ shape: shape as ShadowShape, at: new THREE.Vector3(), reach: reachOf(shape), dark: 1 }],
    })
    switch (d.kind) {
      case 'jouro': {
        // 物理は 1 つの箱、影は胴と注ぎ口に分ける。箱の大きさは、素材を 0.62 倍したときに合わせた値
        const g = this.shared('jouro', () => prop('can')),
          k = 0.62
        return {
          shape: { kind: 'box', x: (0.056 * k) / 0.62, y: (0.058 * k) / 0.62, z: (0.098 * k) / 0.62 },
          parts: [{ geometry: g, material: mats.jouro, local: scaled(k, 0, -0.058, -foot(g).z * k - 0.02) }],
          shadow: [
            { shape: { kind: 'cone', r0: 0.058, r1: 0.05, h: 0.052 }, at: new THREE.Vector3(0, -0.006, -0.028), reach: 0.08, dark: 1 },
            { shape: { kind: 'box', x: 0.012, y: 0.012, z: 0.05 }, at: new THREE.Vector3(0, 0.02, 0.075), reach: 0.055, dark: 0.8 },
          ],
        }
      }
      case 'vase': {
        // 花は、茎の下のほうを花瓶の口に通る細さへ束ねる。重心は花瓶のまん中
        const h = VASE_H,
          rings: [number, number][] = [
            [0.0335, -h],
            [0.0545, 0.114 - h],
            [0.0278, h],
          ],
          // 花は 2 本。割れると、別々に落ちる
          stems = ['periwinkle_1', 'periwinkle_4'].map((n, k): Part => ({
            geometry: this.shared(n, () => bunch(prop(n), 0.016, k * 2.1)),
            material: mats.flowers,
            local: scaled(0.74, 0, -0.045, 0),
          }))
        return {
          shape: { kind: 'cone', r0: 0.04, r1: 0.045, h, rings },
          parts: [{ geometry: this.vase.whole, material: this.vase.material, local: new THREE.Matrix4() }, ...stems],
          shadow: [
            { shape: { kind: 'cone', r0: 0.034, r1: 0.054, h: 0.052 }, at: new THREE.Vector3(0, -0.05, 0), reach: 0.076, dark: 1 },
            { shape: { kind: 'cone', r0: 0.054, r1: 0.022, h: 0.034 }, at: new THREE.Vector3(0, 0.036, 0), reach: 0.066, dark: 1 },
            { shape: { kind: 'cone', r0: 0.019, r1: 0.027, h: 0.018 }, at: new THREE.Vector3(0, 0.087, 0), reach: 0.034, dark: 1 },
            { shape: { kind: 'ball', r: 0.06 }, at: new THREE.Vector3(0, 0.21, 0), reach: 0.066, dark: 0.5 },
          ],
          ware: this.vase,
          inside: stems.map((part, k) => {
            const half = k ? 0.09 : 0.13
            return {
              make: {
                shape: { kind: 'cone', r0: 0.01, r1: 0.045, h: half },
                parts: [{ ...part, local: scaled(0.74, 0, -half, 0) }],
                shadow: [{ shape: { kind: 'cone', r0: 0.006, r1: 0.036, h: half * 0.9 }, at: new THREE.Vector3(), reach: half, dark: 0.5 }],
              },
              at: new THREE.Vector3(0, half - 0.045, 0),
              stuff: STUFF.flowers,
              fling: k ? 0.75 : 1.15,
            }
          }),
        }
      }
      case 'planter':
      case 'flowers':
      case 'plant':
      case 'pot':
      case 'prop':
      case 'bike':
        throw new Error(`${d.kind} は、ここでは作らない`)
      case 'cone':
        return (this.cones[d.look ?? 0] ??= trafficCone(this.S, d.look === 1))
      case 'trowel':
        return trowel(this.S)
      case 'paint':
        return paintTin(this.S)
      case 'brush':
        return brush(this.S)
      case 'can':
        return plain({ kind: 'cone', r0: CAN.r, r1: CAN.r, h: CAN.h }, this.shared('can', canGeometry), mats.cans[d.look ?? 0])
      case 'tin':
        return plain({ kind: 'cone', r0: TIN.r, r1: TIN.r, h: TIN.h }, this.shared('tin', tinGeometry), mats.cans[2])
      default: {
        const r = { tennis: 0.0335, temari: 0.044, rubber: 0.062 }[d.kind]
        return plain(
          { kind: 'ball', r },
          this.shared(d.kind, () => ballGeometry(r, d.kind === 'tennis' ? 9000 : 0)),
          mats[d.kind],
        )
      }
    }
  }

  private add(d: ThingDef, make: Make): void {
    const t = new Thing(d.kind, make)
    if (this.world.rest(t.body, new THREE.Vector3(...d.at), d.yaw ?? 0, d.tilt ?? 0)) this.world.add(t.body)
    else {
      console.warn('置く所がありません', d)
      t.gone = true
    }
    t.home.copy(t.body.pos)
    t.homeRot.copy(t.body.rot)
    this.enter(t)
  }

  /** 物と、その中身を、描く物の一覧に加える。中身は、割れるまで見えない所で待つ。 */
  private enter(t: Thing): void {
    const parent = t.rooted && !t.rooted.ours ? this.pottedGroup : this.group
    // 植木は、触られるまで町の側で描かれる
    if ((t.rooted && !t.rooted.ours) || ASIDE.has(t.kind)) for (const m of t.meshes) m.userData.later = true
    for (const { make, stuff } of t.make.inside ?? []) {
      const c = new Thing(t.kind === 'vase' ? 'flowers' : 'plant', make, stuff)
      c.gone = true
      c.meshes.forEach((m, i) => (m.userData = { seed: t.meshes[i]?.userData.seed, later: true }))
      t.inside.push(c)
      this.list.push(c)
      parent.add(...c.meshes)
      c.sync()
    }
    this.list.push(t)
    parent.add(...t.meshes)
    t.sync()
  }

  // ---------------------------------------------------------------- 毎フレーム
  update(dt: number, pushers: Pusher[], cat: THREE.Vector3, tread: Tread, seen: (p: THREE.Vector3) => boolean): void {
    this.events.length = this.healed.length = 0
    this.recoil = 0
    this.wall.set(0, 0, 0)
    const busy = this.world.awake > 0
    for (const t of this.list) if (t.rooted) this.uproot(t, t.rooted, cat, tread, busy)
    this.world.step(dt, pushers)
    for (const t of this.list) {
      if (t.wreck) {
        if (t.mend.due(dt, t.home.distanceTo(cat), seen(t.home))) this.mend(t)
        continue
      }
      if (!t.gone) {
        if (!t.body.asleep) {
          const hit = this.world.impacts.find((i) => i.body === t.body)
          const shove = this.world.shoves.get(t.body) ?? 0,
            { ware, tough = 1 } = t.make
          if (ware && hit && breaks(hit.speed, hit.tag, tough) && this.solidPart(t, hit.point)) {
            this.smash(t, ware, hit.point, hit.tag, hit.speed / tough)
            continue
          }
          // 猫が勢いよく突っ込んだ
          if (ware && t.rooted?.small !== false && shove > 2.2 + 0.7 * tough) {
            this.smash(t, ware, t.body.pos, 'plant', shove / 2)
            continue
          }
          t.sound(dt, hit, this.events)
          t.sync()
          if (CASTS.has(t.kind)) this.cast(t, true)
          // 割れずに倒れたときは、止まった所で、口から水がこぼれる
          if (t.kind === 'vase' && !t.dry && calm(t.body) && upright(t.body) < 0.4)
            this.pour(t, new THREE.Vector3(0, VASE_H, 0).applyQuaternion(t.body.rot).add(t.body.pos), 'wood')
          // ペンキは、傾いたとたんに流れ出す
          if (t.kind === 'paint' && !t.dry && upright(t.body) < 0.55) {
            this.pour(t, new THREE.Vector3(0, PAINT_H, 0).applyQuaternion(t.body.rot).add(t.body.pos), 'concrete')
            t.sync()
          }
          // 桶の水は、傾いたとたんに出る
          if (t.make.water && !t.dry && upright(t.body) < 0.62)
            this.pour(t, new THREE.Vector3(0, t.make.water.mouth, 0).applyQuaternion(t.body.rot).add(t.body.pos), 'concrete')
        } else if (CASTS.has(t.kind) && !t.cast?.visible) this.cast(t, true)
        if (t.body.pos.y < -2) t.gone = true
      }
      if (t.kind !== 'flowers' && t.kind !== 'plant' && !t.asleepInTown) this.tidy(t, dt, cat, seen)
    }
    for (const w of this.wares) w.sync(dt)
    // 置いてある自転車は、見えるときだけ描く
    for (const t of this.list)
      if (t.asleepInTown && t.rooted?.ours) for (const m of t.meshes) m.visible = t.home.distanceTo(cat) < 38 && this.town.sees(t.home)
    this.pottedGroup.visible = this.list.some((t) => t.rooted && !t.asleepInTown)
    this.clink(dt)
  }

  /** 町の鉢に、猫が走り込む・跳び乗る・倒れてきた物が当たるのを見張り、そのときだけ動く物に替える。 */
  private uproot(t: Thing, r: Rooted, cat: THREE.Vector3, tread: Tread, busy: boolean): void {
    const { body } = t
    if (t.wreck || (t.gone && !t.asleepInTown)) return
    const dx = body.pos.x - cat.x,
      dz = body.pos.z - cat.z,
      flat = Math.hypot(dx, dz)
    // ふだんは、近くに何もないことを確かめるだけで終わる
    if (t.asleepInTown && flat > 2.2 && !busy) return
    const speed = Math.hypot(tread.vel.x, tread.vel.z),
      // 全力で、まっすぐ向かってくる。猫は壁の手前で自分から止まるので、早めに町から外して、よけずに突っ込ませる
      charge =
        speed > 4.4 &&
        flat < 2.2 &&
        dx * tread.vel.x + dz * tread.vel.z > 0 &&
        Math.abs(dx * tread.vel.z - dz * tread.vel.x) / speed < r.wide + 0.03 &&
        cat.y < r.top - 0.03 &&
        cat.y > r.top - 0.9
    if (!t.asleepInTown) {
      const shove = this.world.shoves.get(body) ?? 0
      // 重い鉢は、中へ入れないように、めり込む向きの勢いを消す
      if (!r.small && flat < r.wide + 0.3 && body.distance(CHEST.copy(cat).setY(cat.y + 0.15), this.wall) > 0.06) this.wall.set(0, 0, 0)
      this.wall.setY(0).normalize()
      if (shove > 2 && !r.rammed) {
        // ぶつかった分だけ、猫の勢いも減る
        r.rammed = true
        // 全力の体当たりは、肩から乗り上げるように、鉢の高い所を押す
        if (!r.small) {
          const push = new THREE.Vector3(tread.vel.x, 0, tread.vel.z).multiplyScalar(
            (1.5 * 3.5 * body.stuff.mass) / (body.stuff.mass + 3.5),
          )
          body.push(push, new THREE.Vector3(body.pos.x, r.top - 0.06, body.pos.z))
        }
        this.recoil = Math.max(this.recoil, (0.95 * body.stuff.mass) / (body.stuff.mass + 3.5))
      }
      // 触られただけで、もとの場所で止まったら、町へ返す。近くの物が動いているうちは待つ
      if (
        !charge &&
        flat > r.wide + 0.2 &&
        unmoved(t) &&
        !this.threatened(body) &&
        !this.list.some((o) => touching(t, o) && !o.wreck && !o.asleepInTown && !unmoved(o))
      )
        this.settle(t, r)
      return
    }
    if (charge) this.take(t, r)
    else if (r.small && tread.fall > 1.5 && flat < r.wide + 0.08 && Math.abs(cat.y - r.top) < 0.16) {
      // 上から跳び乗られた。大きい鉢は、びくともしない
      this.take(t, r)
      if (tread.fall > 2.8 && t.make.ware) this.smash(t, t.make.ware, new THREE.Vector3(cat.x, r.top, cat.z), 'concrete', tread.fall / 2)
      else body.push(new THREE.Vector3(-dx, 0, -dz).multiplyScalar(4 * body.stuff.mass), new THREE.Vector3(cat.x, r.top, cat.z))
    } else if (this.threatened(body)) this.take(t, r)
  }

  /** 重い物が、ぶつかりそうなほど近くで動いている。 */
  private threatened(b: Body): boolean {
    return this.world.bodies.some(
      (o) => o !== b && !o.asleep && o.stuff.mass > 0.4 && o.pos.distanceToSquared(b.pos) < (o.reach + b.reach) ** 2,
    )
  }

  /** このコマで、物にぶつかって猫が失った勢いの割合（0〜1）。 */
  recoil = 0
  /** 猫が触れている重い物の、外向きの向き。なければ長さ 0。 */
  readonly wall = new THREE.Vector3()

  /** 前足の届く所にある町の鉢を、動く物に替える。 */
  reach(at: THREE.Vector3, far: number): void {
    for (const t of this.list) if (t.rooted && t.asleepInTown && t.body.pos.distanceTo(at) < far + t.body.reach) this.take(t, t.rooted)
  }

  /** 町の絵と当たり判定から外し、動く物として置く。 */
  private take(t: Thing, r: Rooted): void {
    if (!t.asleepInTown) return
    t.asleepInTown = t.gone = false
    for (const p of r.props) this.town.hide(p, true)
    r.rammed = false
    if (r.col) r.restore = this.col.drop(...r.col)
    this.world.forget()
    this.world.add(t.body)
    this.taken.push(t)
    t.sync()
    // 当たり判定は四角いので、くっついて並ぶ隣の鉢も一緒に外さないと、その角に押されて倒れてしまう
    for (const o of this.list) if (o.rooted && o.asleepInTown && touching(t, o)) this.take(o, o.rooted)
  }

  /** 町へ返す。 */
  private settle(t: Thing, r: Rooted): void {
    t.body.pos.copy(t.home)
    t.body.rot.copy(t.homeRot)
    t.body.sleep()
    this.world.remove(t.body)
    r.restore?.()
    r.restore = null
    this.world.forget()
    for (const p of r.props) this.town.hide(p, false)
    this.cast(t, !!r.ours)
    t.asleepInTown = t.gone = true
    t.sync()
    this.settled.push(t)
  }

  /** 物の形を、いまの向きで影の地図に描き足す・消す。動いている間は、毎フレーム描き直す。 */
  private cast(t: Thing, on: boolean): void {
    if (!t.cast && !on) return
    const { shadow } = this.town
    if (!t.cast) {
      t.cast = new THREE.Group()
      let far = 0
      for (const { geometry, local } of t.make.parts) {
        const m = new THREE.Mesh(geometry, SHADE)
        m.matrixAutoUpdate = m.matrixWorldAutoUpdate = m.frustumCulled = false
        t.cast.add(m)
        if (!geometry.boundingSphere) geometry.computeBoundingSphere()
        const { center, radius } = geometry.boundingSphere!
        far = Math.max(far, center.clone().applyMatrix4(local).length() + radius * local.getMaxScaleOnAxis())
      }
      // 当たりの形より張り出した取っ手や脚まで入る半径
      t.cast.userData.far = far
      shadow.scene.add(t.cast)
    }
    const far = t.cast.userData.far as number
    // 前に描いた所と、これから描く所の、両方を描き直す
    if (t.cast.userData.set) shadow.track(t.cast.userData.set as THREE.Vector3, far)
    t.cast.children.forEach((m, i) => m.matrixWorld.compose(t.body.pos, t.body.rot, ONE).multiply(t.make.parts[i].local))
    t.cast.visible = on
    t.cast.userData.set = t.body.pos.clone()
    if (on) shadow.track(t.body.pos, far)
  }

  /** 町の外から、缶を 1 つ転がす。いくつか使い回し、見ていない間に片付く。 */
  toss(at: THREE.Vector3, vel: THREE.Vector3): void {
    const t = this.spare.shift()
    if (!t) return
    this.spare.push(t)
    this.world.remove(t.body)
    t.body.pos.copy(at)
    // 横倒しで転がり出る
    t.body.rot.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(-vel.z, 0, vel.x).normalize())
    t.body.vel.copy(vel)
    t.body.ang.set(0, 0, 0)
    t.body.wake()
    this.world.add(t.body)
    t.gone = false
    t.sync()
  }
  private readonly spare: Thing[] = []
  /** コーンの作り方。0 は何もない物、1 は貼り紙のある物。 */
  private readonly cones: Make[] = []

  /** 当たったのが、葉ではなく鉢の部分か。 */
  private solidPart(t: Thing, at: THREE.Vector3): boolean {
    const { shape } = t.body
    return shape.kind !== 'cone' || at.clone().sub(t.body.pos).applyQuaternion(t.body.rot.clone().conjugate()).y < shape.h * 1.05
  }

  /** 破片が床で鳴る、細かい音。たくさんあるので、間を置いて選ぶ。 */
  private clink(dt: number): void {
    this.quiet -= dt
    const i = this.world.impacts.find((q) => q.body.stuff.tag === 'shard' && q.speed > 0.45)
    if (!i || this.quiet > 0) return
    this.quiet = 0.025 + Math.random() * 0.06
    this.events.push({ type: 'hit', what: 'shard', tag: i.tag, pos: i.point.clone(), speed: i.speed })
  }
  private quiet = 0

  /** 当たった所の、面の高さと向き。 */
  private floor(p: THREE.Vector3): { point: THREE.Vector3; normal: THREE.Vector3 } {
    return this.col.raycast(new THREE.Vector3(p.x, p.y + 0.06, p.z), DOWN, 1.2) ?? { point: p.clone(), normal: new THREE.Vector3(0, 1, 0) }
  }

  /** 花瓶の水がこぼれる。 */
  private pour(t: Thing, at: THREE.Vector3, tag: Tag): void {
    const { point, normal } = this.floor(at)
    t.dry = true
    this.events.push({ type: 'spill', what: t.kind, tag, pos: point, speed: 0, floor: normal, owner: t })
  }

  /** 割れて、破片と中身に分かれる。 */
  private smash(t: Thing, ware: Ware, at: THREE.Vector3, tag: Tag, speed: number): void {
    const { body } = t,
      { soil = 0, size = 1 } = t.make,
      { normal } = this.floor(at),
      // もとの場所から離れていく向き
      away = body.pos.clone().sub(t.home).setY(0).normalize()
    t.gone = true
    t.sync()
    this.world.remove(body)
    t.wreck = ware.smash(this.world, body, size, Math.min(1, 0.2 + (speed - BREAK) * 0.22), normal, Math.random)
    if (soil) {
      const heap = this.floor(new THREE.Vector3(body.pos.x, body.pos.y, body.pos.z))
      ware.pile(t.wreck, heap.point, heap.normal, soil)
    }
    t.inside.forEach((c, i) => {
      const b = c.body,
        { at: seat, fling = 0 } = t.make.inside![i]
      // 軽い花は、器の口より先へ投げ出される
      b.pos
        .copy(seat)
        .applyQuaternion(body.rot)
        .add(body.pos)
        .addScaledVector(away, fling * 0.12)
      if (fling) b.pos.y = Math.max(b.pos.y, at.y + 0.1)
      b.rot.copy(body.rot)
      b.vel.copy(body.vel).multiplyScalar(0.5).addScaledVector(away, fling)
      b.vel.y = Math.max(b.vel.y, 0) + 0.25 + fling
      b.ang.copy(body.ang).multiplyScalar(0.5)
      b.wake()
      this.world.add(b)
      c.gone = false
      c.sync()
    })
    this.events.push({ type: 'break', what: t.kind, tag, pos: body.pos.clone(), speed, floor: normal, owner: t })
    if (!t.dry) {
      // 水も同じ向きへ飛び、その先でいちばん高い面にかかる
      const from = at.clone().setY(Math.max(at.y, body.pos.y)),
        spots = [0.06, 0.12, 0.18].map((d) => from.clone().addScaledVector(away, d))
      this.pour(
        t,
        spots.reduce((a, b) => (this.floor(b).point.y > this.floor(a).point.y + 0.01 ? b : a)),
        tag,
      )
    }
  }

  /** 割れた物を片付けて、もとの場所に新しく置く。 */
  private mend(t: Thing): void {
    t.make.ware!.clear(this.world, t.wreck!)
    t.wreck = null
    for (const c of t.inside) {
      c.gone = true
      c.sync()
      this.world.remove(c.body)
    }
    this.home(t)
  }

  /** はじめに置いた場所へ戻す。 */
  private home(t: Thing): void {
    this.healed.push(t)
    t.dry = !t.wet
    if (t.rooted) {
      this.settle(t, t.rooted)
      return
    }
    t.body.pos.copy(t.home)
    t.body.rot.copy(t.homeRot)
    t.body.sleep()
    if (!this.world.bodies.includes(t.body)) this.world.add(t.body)
    t.gone = false
    t.sync()
  }

  /** 猫が離れて見ていない間に、だれかが片付けたように、もとの場所へ戻す。 */
  private tidy(t: Thing, dt: number, cat: THREE.Vector3, seen: (p: THREE.Vector3) => boolean): void {
    if (this.spare.includes(t)) {
      if (t.gone || t.body.pos.distanceTo(cat) < 30 || seen(t.body.pos)) return
      t.gone = true
      t.sync()
      this.world.remove(t.body)
      return
    }
    if (!t.gone && t.body.pos.distanceToSquared(t.home) < 0.09) return
    const far = t.home.distanceTo(cat) > 13 && (t.gone || t.body.pos.distanceTo(cat) > 13) && !seen(t.home) && !seen(t.body.pos),
      w = far ? (this.away.get(t) ?? 0) + dt : 0
    this.away.set(t, w)
    if (w < 75) return
    this.away.set(t, 0)
    this.home(t)
  }

  /** 影を落とす物の一覧。 */
  casters(out: Caster[]): void {
    for (const t of this.list)
      if (!t.gone)
        for (const s of t.shadow) {
          // 影の地図に描いた物は、足もとの暗がりだけ。もとの場所にあるうちは、光の焼き込みに入っている分に任せる
          const resting = !!t.cast?.visible
          out.push({
            pos: s.at.lengthSq() ? s.at.clone().applyQuaternion(t.body.rot).add(t.body.pos) : t.body.pos,
            rot: t.body.rot,
            reach: s.reach,
            shape: s.shape,
            dark: s.dark * (resting && t.rooted ? t.left : 1),
            resting,
          })
        }
    for (const w of this.wares) w.casters(out)
  }
}
const UP = new THREE.Vector3(),
  CHEST = new THREE.Vector3()
/** もとの場所で、立ったまま止まっている。 */
const unmoved = (t: Thing): boolean => t.body.asleep && t.body.pos.distanceToSquared(t.home) < 1e-4 && t.body.rot.angleTo(t.homeRot) < 0.03
/** 2 つの鉢の、四角い当たり判定が重なりうるほど近い。 */
const touching = (a: Thing, b: Thing): boolean =>
  a !== b && !!a.rooted && !!b.rooted && a.body.pos.distanceTo(b.body.pos) < (a.rooted.wide + b.rooted.wide) * 1.42
/** 立っている度合い。まっすぐなら 1、横倒しなら 0。 */
const upright = (b: Body): number => UP.set(0, 1, 0).applyQuaternion(b.rot).y

/** 草花の茎を束ねる。下から 12 cm までを、半径 r（m）の中に集める。turn は軸まわりの向き。 */
function bunch(src: THREE.BufferGeometry, r: number, turn: number): THREE.BufferGeometry {
  const g = src.clone(),
    p = g.getAttribute('position'),
    wide = 0.05
  for (let i = 0; i < p.count; i++) {
    const s = Math.min(1, r / wide + ramp(0.07, 0.24, p.getY(i))),
      x = p.getX(i) * s,
      z = p.getZ(i) * s
    p.setXYZ(i, x * Math.cos(turn) - z * Math.sin(turn), p.getY(i), x * Math.sin(turn) + z * Math.cos(turn))
  }
  return g
}

/** 底の面のまん中。葉や注ぎ口のせいで、素材の原点とずれている。 */
function foot(g: THREE.BufferGeometry): THREE.Vector3 {
  const p = g.getAttribute('position'),
    b = new THREE.Box3(),
    v = new THREE.Vector3()
  for (let i = 0; i < p.count; i++) if (p.getY(i) < 0.012) b.expandByPoint(v.fromBufferAttribute(p, i))
  return b.getCenter(v)
}
