import * as THREE from 'three/webgpu'
import type { Cat } from '../core/cat'
import type { Collider } from '../core/collider'
import { aside } from '../core/aside'
import { read } from '../core/files'
import { GROUND } from '../core/ground'
import { step } from '../core/math'
import { Rng } from '../core/rng'
import type { Assets } from '../render/assets'
import type { Feelers, Touch } from '../render/paws'
import type { Town } from '../render/world'
import type { Pusher } from './body'
import { Books } from './books'
import { Butterflies } from './butterfly'
import { Brims } from './brims'
import { DROPS, tipBucket } from './buckets'
import { Cartons } from './cartons'
import { Chimes } from './chimes'
import { Chorus, type VoiceDef } from './chorus'
import { Cover, type ThicketDef } from './cover'
import { Crates } from './crates'
import { Crops, type Tread } from './crops'
import { AHEAD } from './dig'
import { Drip } from './drip'
import { Dust } from './dust'
import { Flit } from './flit'
import { Sky, type FlockDef, type Threat } from './flock'
import { Foxtails } from './foxtail'
import { Fishes } from './fish'
import { Gadgets, REPLIES, type Struck } from './gadgets'
import { Goban } from './goban'
import { Greens, veinTexture } from './greens'
import { Hush, loudness, type DoorDef } from './hush'
import { Ladybirds, stalksBy } from './ladybird'
import { Laundry } from './laundry'
import { Leeks } from './leeks'
import { Litter } from './litter'
import { Marks } from './marks'
import { Motes } from './motes'
import type { Mend } from './mend'
import { Neighbors } from './neighbors'
import type { Kit } from '../stray/kit'
import { Strays } from './strays'
import { Nap } from './nap'
import { Noises, type Line } from './noises'
import { Nudge } from './nudge'
import { Pails } from './pails'
import { Parlour } from './parlour'
import { Prints, type Soil } from './prints'
import { Scars } from './scars'
import { Scratch } from './scratch'
import { Scraps, type ScrapLook } from './scraps'
import { Shadows, type Caster } from './shadow'
import { Produce } from './produce'
import { Relight } from './relight'
import { Rows } from './rows'
import { Snatch } from './snatch'
import type { Plumage } from './plumage'
import { Sparrows } from './sparrow'
import { Stall } from './stall'
import { Stir } from './stir'
import { Tears } from './tears'
import { Things, type ThingDef } from './things'
import { contact, FEEL, Hanging } from './touch'
import { Traces } from './traces'
import { Washing } from './washing'
import places from './places.json'

const { min } = Math
/** 前足が届く長さと太さ（m）。 */
const REACH = 0.36,
  PAW = 0.07
/** 倒れたりぶつかったりする音の、雀が驚く距離の倍率。ない物では驚かない。 */
const LOUD: Record<string, number> = { can: 1.1, jouro: 1.1, bin: 1.8, sign: 1.5, chair: 1.3, stool: 1.3, tub: 1.3, bucket: 1.2, broom: 1 }
/** clatter で鳴らす物と、雀が驚く距離の倍率。 */
const CLATTER: Record<string, number> = { goban: 1.4, bowl: 1, pail: 1.6, book: 0.8, fish: 0.4 }
/** 散ったかけらの上限。 */
const SCRAPS = 150
/** 花瓶の花から散る花びら。 */
const PETALS: ScrapLook[] = [
  { color: [0.62, 0.13, 0.36], vein: 0 },
  { color: [0.7, 0.24, 0.47], vein: 0 },
]
/** 玉ねぎの薄皮、りんごの果肉、ゆずの汁。 */
const PEEL: ScrapLook[] = [
    { color: [0.46, 0.2, 0.06], vein: 0.25 },
    { color: [0.36, 0.13, 0.04], vein: 0.25 },
  ],
  PULP: ScrapLook[] = [{ color: [0.76, 0.68, 0.42], vein: 0, heavy: true }],
  JUICE: ScrapLook[] = [{ color: [0.72, 0.56, 0.12], vein: 0, heavy: true }]
/** 境内の白い砂利。 */
const PEBBLES: ScrapLook[] = [
  { color: [0.5, 0.48, 0.43], vein: 0, heavy: true },
  { color: [0.33, 0.32, 0.3], vein: 0, heavy: true },
]
/** 鉢からこぼれる土くれと、素焼きの細かいかけら。 */
const DIRT: ScrapLook[] = [
  { color: [0.06, 0.042, 0.03], vein: 0, heavy: true },
  { color: [0.09, 0.062, 0.043], vein: 0, heavy: true },
  { color: [0.4, 0.18, 0.1], vein: 0, heavy: true },
]
/** 飛んでいくタンポポの綿毛と、幹を叩くと落ちてくる木の葉。 */
const FLUFF: ScrapLook[] = [{ color: [0.82, 0.82, 0.78], vein: 0, float: 0.22, life: 5 }],
  FALLING: ScrapLook[] = [
    { color: [0.13, 0.2, 0.04], vein: 0.7, life: 9 },
    { color: [0.3, 0.27, 0.06], vein: 0.7, life: 9 },
    { color: [0.28, 0.14, 0.04], vein: 0.7, life: 9 },
  ]
/** エノコログサの穂からこぼれる実。 */
const SEEDS: ScrapLook[] = [{ color: [0.46, 0.38, 0.16], vein: 0, float: 0.9, life: 3 }]
/** 手水鉢から跳ねる水、障子紙の切れ端と、段ボールの表紙・中芯。 */
const SPRAY: ScrapLook[] = [{ ...DROPS[0], life: 1.1 }],
  TISSUE: ScrapLook[] = [{ color: [0.74, 0.71, 0.62], vein: 0, float: 0.9, life: 8 }],
  CARDBOARD: ScrapLook[] = [
    { color: [0.48, 0.29, 0.13], vein: 0, life: 6 },
    { color: [0.68, 0.49, 0.3], vein: 0, life: 6 },
  ]
/** キャベツのちぎれた葉。外葉の濃い緑から、芯に近い黄緑まで。 */
const LEAVES: ScrapLook[] = [
  { color: [0.13, 0.22, 0.06], vein: 1 },
  { color: [0.21, 0.33, 0.09], vein: 1 },
  { color: [0.38, 0.5, 0.15], vein: 0.8 },
  { color: [0.62, 0.66, 0.32], vein: 0.6 },
]

/**
 * 遊びの入口。雀、倒せる物、猫パンチ、日だまりの昼寝をまとめる。
 * main からは load で作り、listen で音の出口をつなぎ、毎フレーム update を呼ぶ。lid と glow は画面へ、far は音へ渡す。
 */
export class Play {
  readonly noises = new Noises()
  private readonly nap: Nap
  private readonly chorus = new Chorus(places.voices as unknown as VoiceDef[], Math.random)
  /** 大きな音の後の静けさ。level を Sound.hush に使う。 */
  readonly hush = new Hush(places.doors as unknown as DoorDef[], Math.random)
  private readonly butterflies: Butterflies
  private readonly down: THREE.Vector3
  private readonly probe = new THREE.Vector3()
  private readonly threat: Threat = { pos: new THREE.Vector3(), speed: 0, crouch: 0, asleep: false }
  private readonly frustum = new THREE.Frustum()
  private readonly ball = new THREE.Sphere(new THREE.Vector3(), 0.4)
  private readonly m = new THREE.Matrix4()
  private readonly punches: { at: THREE.Vector3; dir: THREE.Vector3; t: number }[] = []
  private yaw = 0
  private pitch = 0
  private readonly tread: Tread = { pos: new THREE.Vector3(), vel: new THREE.Vector3(), fall: 0, grounded: true }
  private readonly greens: Greens
  readonly scraps: Scraps
  /** 動く物に替わっている山の数。 */
  private piles = 0
  private readonly litter: Litter
  private readonly marks: Marks
  private readonly scars: Scars
  readonly scratch: Scratch
  readonly chimes: Chimes
  private readonly relight: Relight
  private readonly brims: Brims
  readonly tears: Tears
  readonly gadgets: Gadgets
  /** 少し後で起きること。 */
  private readonly soon: { t: number; run: () => void }[] = []
  private readonly rows: Rows
  private readonly washing: Washing
  private slapped: { at: THREE.Vector3; dir: THREE.Vector3 } | null = null
  readonly nudge: Nudge
  private readonly dust: Dust
  readonly stir: Stir
  private readonly hanging: Hanging
  /** 猫が隠れられる草むら。 */
  readonly thicket = new Cover(places.thickets as unknown as ThicketDef[])
  private readonly foxtails: Foxtails
  readonly ladybirds: Ladybirds
  private readonly motes: Motes
  /** 草をかき分けて進んだ距離（m）。 */
  private waded = 0
  /** 濡れた前足を振るしぐさ。Paws.flick に渡す。 */
  readonly drip = new Drip()
  /** ひげに触れている物。Paws.feelers に渡す。 */
  readonly feelers: Feelers = { left: 0, right: 0, grass: 0 }

  static async load(assets: Assets, town: Town, col: Collider, plumage: Plumage, kit: Promise<Kit | null>): Promise<Play> {
    const neighbors = new Neighbors(col)
    const [things, soil, strays] = await Promise.all([
      Things.load(assets, town, col, places.things as unknown as ThingDef[]),
      assets.color('soil'),
      kit.then((k) => k && Strays.load(neighbors.cats, town.scene, k)),
    ] as const)
    const produce = new Produce(town.info.props, things.world, col, town.hide, town.info.loose.daikon),
      stall = await Stall.load(town, things.look, produce, things.world)
    const snatch = new Snatch(things.world, town.info.loose.fish),
      goban = new Goban(things.world, col, town.info.loose.goban[0], Math.random),
      pails = new Pails(things.world, town.info.loose.pails, Math.random),
      books = new Books(things.world),
      cartons = new Cartons(col, town.info.props, () => things.world.forget())
    const sky = new Sky(col, places.flocks as unknown as FlockDef[]),
      sun: THREE.Vector3 = town.shading.sunDir.value
    return new Play(
      town,
      col,
      sun,
      things,
      sky,
      neighbors,
      strays,
      new Sparrows(town.shading, sky.birds.length, plumage),
      flights(town, col),
      new Shadows(town.shading, sun),
      new Prints(town.shading, places.soils as Soil[], soil),
      new Crops(col, town.info.loose.cabbage),
      produce,
      stall,
      new Leeks(col, town.info.loose.negi),
      new Laundry(col, town.info.loose.wash),
      snatch,
      new Fishes(town, snatch),
      goban,
      pails,
      books,
      await Parlour.load(town, things.look, goban, pails, books),
      cartons,
      await Crates.load(town, things.look, cartons),
      soil,
      await Traces.load(assets, town),
    )
  }

  private constructor(
    private readonly town: Town,
    private readonly col: Collider,
    sun: THREE.Vector3,
    readonly things: Things,
    readonly sky: Sky,
    readonly neighbors: Neighbors,
    private readonly strays: Strays | null,
    private readonly sparrows: Sparrows,
    readonly flits: Flit[],
    private readonly shadows: Shadows,
    readonly prints: Prints,
    readonly crops: Crops,
    readonly produce: Produce,
    private readonly stall: Stall,
    readonly leeks: Leeks,
    readonly laundry: Laundry,
    readonly snatch: Snatch,
    private readonly fish: Fishes,
    readonly goban: Goban,
    readonly pails: Pails,
    readonly books: Books,
    private readonly parlour: Parlour,
    readonly cartons: Cartons,
    private readonly crates: Crates,
    soil: THREE.Texture,
    readonly traces: Traces,
  ) {
    this.nap = new Nap(col, sun)
    this.down = sun.clone().negate()
    this.butterflies = new Butterflies(town.shading, flits)
    const map = veinTexture()
    this.greens = new Greens(town, crops.list, map, soil)
    this.scraps = new Scraps(col, SCRAPS, Math.random)
    this.litter = new Litter(town, this.scraps, SCRAPS, map)
    this.marks = new Marks(town.shading)
    this.scars = new Scars(town.shading)
    this.relight = new Relight(town.shading)
    this.brims = new Brims(town, things.list)
    this.tears = new Tears(town.shading, Math.random)
    this.gadgets = new Gadgets(town.info.loose.gadget)
    this.scratch = new Scratch(cartons, this.gadgets)
    this.chimes = new Chimes(town.shading, this.gadgets)
    this.rows = new Rows(town, leeks.list)
    this.washing = new Washing(town, laundry)
    this.nudge = new Nudge(things.world, col, Math.random)
    this.dust = new Dust(town.shading)
    this.stir = new Stir(town.shading)
    this.hanging = new Hanging(town.info)
    this.motes = new Motes(town.shading)
    const seeds = new Rng(31),
      tufts = this.thicket.plant(col, () => seeds.next())
    this.foxtails = new Foxtails(town, tufts)
    this.ladybirds = new Ladybirds(
      town.shading,
      this.foxtails,
      places.thickets.map((_, i) =>
        stalksBy(
          tufts.filter((t) => t.of === i),
          (x, z) => this.thicket.at(x, z),
          5,
        ),
      ),
      2,
    )
    town.scene.add(
      this.greens.group,
      this.litter.group,
      this.marks.mesh,
      traces.group,
      this.scars.mesh,
      this.chimes.group,
      this.relight.mesh,
      stall.group,
      this.rows.mesh,
      this.washing.group,
      fish.group,
      parlour.group,
      this.brims.mesh,
      crates.group,
      prints.mesh,
      shadows.mesh,
      things.group,
      sparrows.group,
      this.butterflies.group,
      this.dust.mesh,
      this.foxtails.group,
      this.motes.mesh,
      this.ladybirds.group,
    )
  }

  /** 日なたでじっとしている秒数。 */
  get drowsy(): number {
    return this.nap.still
  }
  /** まぶた。0 開〜1 閉。View.lid に使う。 */
  get lid(): number {
    return this.nap.lid
  }
  /** 閉じたまぶたを透ける日の赤み。0〜1。View.glow に使う。 */
  get glow(): number {
    return this.nap.sunny ? min(1, this.nap.lid * 1.3) : 0
  }
  /** まわりの音の遠さ。0〜1。Sound.distant に使う。 */
  get far(): number {
    return this.nap.far
  }

  /** 落ちて丸まった洗濯物の形を読む。 */
  async unfold(): Promise<void> {
    this.laundry.folds = await aside('folds', read('world/folds.bin.gz'))
  }

  /** 音の出口をつなぐ。 */
  listen(line: Line): Promise<void> {
    return this.noises.load(line)
  }

  /** 前足ではたく。from は足を出す所、look は出す向き。delay は、足が伸びきるまでの秒数。 */
  swipe(from: THREE.Vector3, look: THREE.Vector3, delay: number): void {
    this.punches.push({ at: from.clone(), dir: look.clone().normalize(), t: delay })
  }

  /** 前足の届く所にある、町が描いている鉢や果物を、動く物に替える。はたくときも、そっと押すときも、先にここを通る。 */
  private grasp(from: THREE.Vector3, reach: number): void {
    this.things.reach(from, reach)
    this.produce.reach(from, reach)
  }

  /** 前足のボタンを短く押したとき、前足より先に試す。魚をくわえるか、くわえている魚を放したら true（前足は出さない）。 */
  bite(cat: Cat, eye: THREE.Vector3, look: THREE.Vector3): boolean {
    const c = this.snatch.press(eye, look, cat.vel)
    if (!c) return false
    this.noises.hit('fish', 'plant', eye.clone().addScaledVector(look, 0.2), this.snatch.held ? 1.2 : 0.6)
    return true
  }

  /** 長押し。手の届く物を優先し、見下ろせば土を掘り、壁に向かえば爪をとぐ。 */
  reachOut(cat: Cat, eye: THREE.Vector3, look: THREE.Vector3): void {
    if (cat.mode !== 'ground') return
    this.grasp(this.probe.copy(cat.pos).setY(cat.pos.y + 0.17), REACH)
    this.nudge.begin(cat.pos, eye, look, cat.crouch)
    if (this.nudge.body) return
    if (this.chimes.begin(this.col, eye, look) || this.scratch.begin(this.col, cat.pos, look, cat.crouch, (face) => this.hollow(face))) {
      this.nudge.end()
    } else if (look.y < -0.3) this.dig(cat)
  }
  /** ベンチの当たり判定は 1 つの箱だが、座面の下は空いている。 */
  private hollow(face: number): boolean {
    return this.town.info.props.some(({ n, c }) => n === 'bench' && c && face >= c[0] && face < c[0] + c[1])
  }
  /** 足もとの少し先が土なら、掘り始める。 */
  private dig(cat: Cat): void {
    const h = this.col.raycast(
      this.probe.set(cat.pos.x - Math.sin(cat.yaw) * AHEAD, cat.pos.y + 0.12, cat.pos.z - Math.cos(cat.yaw) * AHEAD),
      this.below,
      0.24,
    )
    if (!h || !GROUND[h.tag].prints || !this.prints.on(h.point.x, h.point.z) || h.normal.y < 0.85) return
    this.nudge.end()
    this.traces.dig.begin(h.point, h.normal, cat.yaw)
  }
  letGo(): void {
    this.nudge.end()
    this.traces.dig.end()
    this.scratch.end()
    this.chimes.end()
  }
  /** 伸ばしている前足の先。伸ばしていなければ null。Paws.touch に使う。 */
  get touch(): Touch | null {
    const s = this.scratch
    if (this.chimes.touch) return this.chimes.touch
    if (s.wall) return { at: s.left, right: s.right, dir: s.dir, pitch: 1.32 }
    const { dig } = this.traces,
      { out, tip, dir } = this.nudge
    if (dig.hole) return { at: dig.paw, dir: dig.dir, leg: dig.leg, pitch: -0.35 }
    return out ? { at: tip, dir } : null
  }

  /** 前足が上がった所に、足あとを残す。猫から離れた所（別の場所へ移った直後など）には残らない。 */
  print(at: THREE.Vector3, yaw: number, deep: number, cat: Cat): void {
    if (at.distanceTo(cat.pos) >= 0.7) return
    const h = this.col.raycast(this.probe.copy(at).setY(at.y + 0.06), this.below, 0.16)
    if (!h || h.normal.y <= 0.8) return
    if (this.traces.cloth(this.probe.copy(h.point), yaw, this.washing)) return
    const earth = this.prints.on(at.x, at.z) && GROUND[h.tag].prints
    if (earth) this.prints.stamp(h.point, yaw, h.normal, deep)
    if (this.marks.waterAt(h.point)) {
      this.scraps.burst(null, h.point, this.below, { spread: 0.02, speed: 0.55, n: 5, size: [0.002, 0.004], looks: DROPS })
      this.noises.gadget('splash', h.point, 0.12, 1.6)
    }
    this.traces.step(h, yaw, deep, earth, this.marks, this.noises)
  }
  private readonly below = new THREE.Vector3(0, -1, 0)
  /** 足を置いた所の地面が、重みで沈む深さ（m）。 */
  give(at: THREE.Vector3): number {
    return this.traces.give(at)
  }

  /** dt は遊びの時間（止まっている間は 0）。face は猫の目の位置と向き（口にくわえた物を置く）。 */
  update(dt: number, cat: Cat, camera: THREE.Camera, face: { at: THREE.Vector3; turn: THREE.Quaternion }): void {
    const T = this.threat,
      look = dt > 0 ? Math.hypot(cat.yaw - this.yaw, cat.pitch - this.pitch) / dt : 0
    this.yaw = cat.yaw
    this.pitch = cat.pitch
    this.frustum.setFromProjectionMatrix(
      this.m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
      camera.coordinateSystem,
    )
    this.rang -= dt
    if (dt > 0) {
      this.nap.update(
        dt,
        cat.pos,
        cat.speed,
        cat.crouch,
        cat.mode === 'ground' && !this.scratch.wall && !this.chimes.touch,
        look,
        this.sky.birds.some((b) => !b.flying && b.pos.distanceToSquared(cat.pos) < 1.7),
      )
      T.pos.copy(cat.pos).setY(cat.pos.y + 0.15)
      T.speed = Math.hypot(cat.speed, cat.vel.y)
      T.crouch = cat.crouch
      T.asleep = this.nap.asleep
      T.hidden = this.thicket.hides(cat.pos, cat.crouch)
      if (this.strays) this.neighbors.update(dt, cat.pos, cat.sprintSpeed)
      for (const p of [...this.punches])
        if ((p.t -= dt) <= 0) {
          this.punches.splice(this.punches.indexOf(p), 1)
          // 走りながらのタッチは、前足が伸びきった時点の位置から判定する。
          if (!this.strays || !this.neighbors.tap(cat.eye(this.probe), p.dir, REACH + PAW + 0.06)) this.punch(p.at, p.dir)
        }
      const tread = this.step(cat)
      if (cat.mode !== 'ground') this.letGo()
      const gaze = cat.look(this.probe),
        paw = this.nudge.update(dt, cat.pos, gaze, cat.crouch),
        body = this.pushers(cat),
        pushers = paw ? [...body, paw] : body,
        lost = (p: THREE.Vector3, mend: Mend) => mend.due(dt, p.distanceTo(cat.pos), this.seen(p))
      this.produce.touch(body)
      this.things.update(dt, pushers, cat.pos, tread, (p) => this.seen(p))
      this.nudge.after(dt)
      this.chimes.update(dt, cat.pos, gaze, this.ringChime)
      if (this.scratch.wall) this.sharpen(dt, cat)
      this.burrow(dt, cat, lost)
      const kick = cat.grounded && this.traces.walk(cat.pos, cat.yaw, cat.speed, this.noises)
      // 走ると、砂利が後ろへ飛ぶ
      if (kick && kick.run > 0.25)
        this.scraps.burst(null, kick.at, this.probe.copy(cat.vel).multiplyScalar(-0.12).setY(1).normalize(), {
          spread: 0.05,
          speed: 0.5 + 0.7 * kick.run,
          n: 1 + 4 * kick.run,
          size: [0.004, 0.008],
          looks: PEBBLES,
        })
      this.wade(cat, dt)
      this.feel(cat, face)
      if (this.nudge.body) this.produce.scoop(dt, this.nudge.body, this.nudge.dir)
      this.produce.update(tread, lost)
      this.market()
      const { recoil, wall } = this.things
      cat.vel.multiplyScalar(1 - recoil).addScaledVector(wall, Math.max(0, -cat.vel.dot(wall)))
      this.crops.update(dt, tread, lost)
      this.leeks.update(dt, tread, lost)
      this.laundry.update(dt, this.cover(cat, body), cat.speed, lost)
      for (const e of this.laundry.events) {
        this.noises.flap(e.at, e.power)
        this.sky.startle(e.at, e.type === 'flap' ? 2 : 4, this.threat)
      }
      camera.updateMatrixWorld()
      this.snatch.update(dt, face.at, face.turn, lost)
      this.goban.update(dt, tread, lost)
      this.pails.update(dt, lost)
      this.cartons.update(dt, tread, lost)
      this.tears.update(lost)
      this.scars.update(lost)
      for (const c of this.cartons.events) {
        if (c.stage === 2 && this.scratch.box === c) this.scratch.end()
        this.noises.gadget('carton', c.pos, 0.7, c.stage === 2 ? 0.85 : 1.1)
        this.sky.startle(c.pos, 3, this.threat)
        this.dust.puff(c.pos, new THREE.Vector3(0, 1, 0), 0.16, [0.5, 0.44, 0.35], 0.4)
      }
      this.books.update((p) => p.distanceTo(cat.pos) > 30 && !this.seen(p))
      this.clatter(dt)
      this.crush()
      this.scraps.update(dt, cat.pos, cat.speed)
      this.dust.update(dt)
      this.stir.update(dt)
      this.motes.update(dt, cat.vel, this.airy(cat.pos))
      for (const s of [...this.soon])
        if ((s.t -= dt) <= 0) {
          this.soon.splice(this.soon.indexOf(s), 1)
          s.run()
        }
      if (this.strays) for (const runner of this.neighbors.cats) if (runner.speed > 1) this.sky.startle(runner.pos, 1.5, T)
      this.sky.update(dt, T)
      for (const f of this.flits) f.update(dt, T)
      this.flick(dt, cat)
      this.sounds(dt, cat, camera)
    }
    this.greens.update(this.frustum, camera.position)
    this.foxtails.update(cat, camera.position, this.frustum)
    this.ladybirds.update(dt, cat.pos, cat.speed, camera.position)
    this.rows.update(this.frustum, camera.position)
    this.washing.update(camera.position, this.frustum)
    this.fish.update(camera.position, this.frustum)
    this.parlour.update(camera.position, this.frustum)
    this.brims.update(camera.position, this.frustum)
    this.crates.update()
    // はたいた布が、描く側に移ってから跡を付ける
    if (this.slapped) this.traces.slap(this.slapped.at, this.slapped.dir, REACH + 0.1, this.washing)
    this.slapped = null
    this.litter.update(dt)
    this.stall.update(dt, camera.position, this.frustum)
    this.marks.update(dt)
    this.traces.update(dt, cat.pos, camera.position, (p) => this.seen(p))
    this.sparrows.update(this.sky.birds, camera.position)
    this.butterflies.update(camera.position)
    this.shade(dt, camera)
  }

  /** 碁盤・湯桶・本・魚が、面に当たる音。いくつも重なるので、間を置いて選ぶ。 */
  private clatter(dt: number): void {
    this.quiet -= dt
    if (this.quiet > 0) return
    const stone = this.goban.clicks[Math.floor(Math.random() * this.goban.clicks.length)],
      i = this.things.world.impacts.find((q) => CLATTER[q.body.stuff.tag] && q.speed > 0.4)
    if (stone) this.noises.hit('stone', 'concrete', stone.at, stone.speed)
    if (i) {
      this.noises.hit(i.body.stuff.tag, i.tag, i.point.clone(), i.speed)
      this.sky.startle(i.point, min(5, i.speed * CLATTER[i.body.stuff.tag]), this.threat)
    }
    if (stone || i) this.quiet = 0.02 + 0.03 * Math.random()
  }
  private quiet = 0

  /** 八百屋の品物が割れた・つぶれた・皮がむけた後の、汁と皮と音。りんごが割れる音は、耳につくので鳴らさない。 */
  private market(): void {
    const { events, healed, piles } = this.produce
    for (const { type, item, pile, speed, floor } of events) {
      const { pos } = item.body
      if (type === 'split') {
        this.stall.split(item, speed, floor)
        this.marks.spill(pile, floor.point, 0.07, 0.45)
      } else if (type === 'squash') {
        this.marks.spill(pile, floor.point, 0.08, 0.5)
        this.noises.crunch(pos, 0.35)
      }
      const [n, size, looks, fly] =
        type === 'peel'
          ? ([2, [0.012, 0.026], PEEL, 0.9] as const)
          : type === 'split'
            ? ([7, [0.002, 0.006], PULP, 1.5] as const)
            : ([12, [0.002, 0.004], JUICE, 1.8] as const)
      this.scraps.burst(pile, pos, floor.normal, { spread: 0.03, speed: fly, n, size: [...size], looks })
      if (type !== 'peel') this.sky.startle(pos, 2.5, this.threat)
    }
    for (const p of healed) {
      this.stall.sweep(p)
      this.marks.sweep(p)
      this.scraps.sweep(p)
    }
    const loose = piles.reduce((k, p) => k + (p.loose ? 1 : 0), 0)
    if (loose !== this.piles) this.stall.recount()
    this.piles = loose
  }

  /** 爪が掛かるたびに壁を削る。しつこくとぐと、家の人に気づかれることもある。 */
  private sharpen(dt: number, cat: Cat): void {
    const at = this.scratch.update(dt, cat.pos, cat.look(this.probe)),
      wall = this.scratch.wall
    if (!at || !wall) return
    const { box, paper } = this.scratch
    if (paper) {
      if (!this.rip({ gadget: paper, point: at })) this.scratch.end()
      return
    }
    const { normal, tag } = wall,
      { dust, chips } = FEEL[tag]
    this.scars.rake(at, normal, tag === 'wood', box)
    if (box) {
      this.noises.gadget('paper', at, 0.38, 0.72 + 0.1 * Math.random())
      this.scraps.burst(box, at, normal, { spread: 0.012, speed: 0.48, n: 4, size: [0.004, 0.014], looks: CARDBOARD })
    } else {
      this.noises.claw(at, tag)
      if (chips) this.scraps.burst(null, at, normal, { spread: 0.012, speed: 0.32, n: 2, size: chips.size, looks: chips.looks })
    }
    if (dust) this.dust.puff(at, normal, 0.055, dust.color, dust.thick * 0.6)
    this.sky.startle(at, 1.6, this.threat)
    if (this.scratch.strokes === 5) this.hush.loud(at, 0.55)
  }

  /** 土を掘っている間、かくたびに、土くれを後ろへ飛ばす。 */
  private burrow(dt: number, cat: Cat, lost: (p: THREE.Vector3, mend: Mend) => boolean): void {
    const { dig } = this.traces
    // 離れたら、その先をまた掘り始める
    if (dig.hole && dig.hole.at.distanceTo(cat.pos) > AHEAD + 0.13) this.dig(cat)
    const hole = this.traces.scrape(dt, cat.pos, cat.yaw, lost)
    if (!hole) return
    this.scraps.burst(hole, this.probe.copy(hole.at).setY(hole.at.y + 0.01), new THREE.Vector3(Math.sin(cat.yaw), 0.9, Math.cos(cat.yaw)), {
      spread: 0.05,
      speed: 1.1,
      n: 9,
      size: [0.002, 0.007],
      looks: DIRT.slice(0, 2),
    })
    this.dust.puff(hole.at, hole.normal, 0.06, [0.2, 0.15, 0.1], 0.25)
    this.noises.scratch(hole.at)
    this.sky.startle(hole.at, 1.6, this.threat)
  }

  /** つぶれたキャベツから、葉をちぎって飛ばす。 */
  private crush(): void {
    for (const e of this.crops.events) {
      const { pos, size } = e.crop
      if (e.gain > 0)
        this.scraps.burst(e.crop, this.probe.copy(pos).setY(pos.y + size), e.dir, {
          spread: size * 0.8,
          speed: 0.5 + 1.5 * e.power,
          n: 1 + 2 * e.gain,
          size: [size * 0.2, size * 0.5],
          looks: LEAVES,
        })
      this.noises.crunch(pos, e.power * (e.gain > 0 ? 1 : 0.5))
      this.sky.startle(pos, 1.5 + 3 * e.power, this.threat)
    }
    for (const c of this.crops.healed) this.scraps.sweep(c)
    for (const { leek, severed } of this.leeks.events) {
      this.noises.crunch(leek.pos, severed ? 0.4 : 0.2)
      this.sky.startle(leek.pos, 2.5, this.threat)
    }
  }

  /** p のあたりが画面に写っているか。 */
  private seen(p: THREE.Vector3): boolean {
    this.ball.center.copy(p)
    return this.frustum.intersectsSphere(this.ball) && this.town.sees(p)
  }

  /** 綿毛の飛ぶ草地に、どれだけ近いか（0〜1）。蝶のいる花の多い所と、ねこじゃらしの茂み。 */
  private airy(p: THREE.Vector3): number {
    return [...places.butterflies, ...places.thickets.map(({ at, r }) => ({ at, r: Math.max(...r) }))].reduce(
      (k, { at, r }) => Math.max(k, step(r + 5, r, Math.hypot(p.x - at[0], p.z - at[2]))),
      0,
    )
  }

  /** 草むらを進む間、音を立て、通った後の草を揺らす。 */
  private wade(cat: Cat, dt: number): void {
    const thick = cat.grounded ? this.thicket.around(cat.pos) : 0
    this.feelers.grass = thick * min(1, cat.speed / 1.5)
    if (thick < 0.25) return
    this.waded += cat.speed * dt
    if (this.waded < 0.2 + 0.04 * cat.speed) return
    this.waded = 0
    this.noises.brush(this.probe.copy(cat.pos).setY(cat.pos.y + 0.2), thick * min(1, cat.speed / 6))
    if (cat.speed > 2) this.stir.add(cat.pos.clone().setY(cat.pos.y), cat.vel, 0.3, min(0.9, cat.speed * 0.14))
  }

  /** 塀や物がひげに触れるほど近いか。目の少し前から、左右の斜め前を調べる。 */
  private feel(cat: Cat, face: { at: THREE.Vector3 }): void {
    const s = Math.sin(cat.yaw),
      c = Math.cos(cat.yaw)
    for (const [key, side] of [
      ['left', -1],
      ['right', 1],
    ] as const) {
      const dir = new THREE.Vector3(side * c - 0.55 * s, 0, -side * s - 0.55 * c).normalize(),
        h = this.col.raycast(this.probe.copy(face.at).setY(face.at.y - 0.03), dir, 0.17)
      this.feelers[key] = h ? step(0.17, 0.09, h.distance) : 0
    }
  }

  /** 乾いた所で立ち止まると、濡れた前足を振る。 */
  private flick(dt: number, cat: Cat): void {
    const { drip, traces } = this,
      // 前足の着く所。体が水の外でも、足が水の中なら、振っても濡れ直すだけになる
      paws = this.probe.set(cat.pos.x - Math.sin(cat.yaw) * 0.065, cat.pos.y, cat.pos.z - Math.cos(cat.yaw) * 0.065),
      calm =
        cat.mode === 'ground' &&
        cat.speed < 0.08 &&
        cat.crouch < 0.3 &&
        cat.groundTag !== 'grass' &&
        !this.touch &&
        !this.marks.waterAt(cat.pos) &&
        !this.marks.waterAt(paws),
      leg = drip.leg,
      did = drip.update(dt, traces.wet, calm)
    if (!did) return
    if (did === 'done') {
      traces.shake()
      return
    }
    const side = (leg || 0) === 1 || drip.leg === 1 ? 1 : -1,
      s = Math.sin(cat.yaw),
      c = Math.cos(cat.yaw),
      toe = new THREE.Vector3(cat.pos.x - s * 0.205 + c * 0.036 * side, cat.pos.y + 0.165, cat.pos.z - c * 0.205 - s * 0.036 * side)
    if (did === 'drop') this.scraps.burst(null, toe, this.below, { spread: 0.004, speed: 0.02, n: 1, size: [0.0024, 0.0032], looks: SPRAY })
    else {
      this.scraps.burst(null, toe, new THREE.Vector3(c * drip.swing - s * 0.5, 0.3, -s * drip.swing - c * 0.5), {
        spread: 0.012,
        speed: 0.75,
        n: 2 + Math.round(3 * traces.wet),
        size: [0.0012, 0.0028],
        looks: SPRAY,
      })
      this.noises.gadget('splash', toe, 0.03, 2.4)
    }
  }

  /** 猫の足もと。宙にいた間の落ちる速さを覚えておき、着地したコマにだけ渡す。 */
  private step(cat: Cat): Tread {
    const t = this.tread
    t.fall = cat.grounded && !t.grounded ? Math.max(0, -t.vel.y) : 0
    t.grounded = cat.grounded
    // 前足が着くあたり
    t.pos.set(cat.pos.x - Math.sin(cat.yaw) * 0.1, cat.pos.y, cat.pos.z - Math.cos(cat.yaw) * 0.1)
    t.vel.copy(cat.vel)
    return t
  }

  /** 布に触れる、猫の体。目のまわりにも大きめの球を置き、布が顔に張り付いて何も見えなくなるのを防ぐ。 */
  private cover(cat: Cat, body: Pusher[]): Pusher[] {
    const face = cat.pos.clone().addScaledVector(this.probe.set(-Math.sin(cat.yaw), 0, -Math.cos(cat.yaw)), 0.12)
    return [...body, { c: face.setY(cat.pos.y + 0.24), r: 0.15, v: cat.vel, mass: 1 }]
  }

  /** 猫の体を、物を押す球の集まりにする。 */
  private pushers(cat: Cat): Pusher[] {
    const f = new THREE.Vector3(-Math.sin(cat.yaw), 0, -Math.cos(cat.yaw)),
      r = new THREE.Vector3(-f.z, 0, f.x),
      low = cat.crouch * 0.05,
      foot = cat.grounded,
      mass = 3.5
    const ball = (x: number, y: number, z: number, R: number): Pusher => ({
      c: cat.pos
        .clone()
        .addScaledVector(r, x)
        .addScaledVector(f, z)
        .setY(cat.pos.y + y),
      r: R,
      v: cat.vel,
      mass,
    })
    return [
      ball(0, 0.15 - low, 0.0, 0.075),
      ball(0, 0.14 - low, -0.15, 0.075),
      ball(0, 0.14 - low, -0.29, 0.07),
      ball(0, 0.22 - low, 0.09, 0.05),
      ...(foot
        ? [
            ball(0.035, 0.035, 0.07, 0.034),
            ball(-0.035, 0.035, 0.07, 0.034),
            ball(0.04, 0.035, -0.28, 0.034),
            ball(-0.04, 0.035, -0.28, 0.034),
          ]
        : []),
    ]
  }

  private punch(from: THREE.Vector3, dir: THREE.Vector3): void {
    // 見上げてはたくときは、伸び上がって高い所から足を出す
    const at = from.clone().setY(from.y + 0.16 * step(0.2, 0.45, dir.y))
    const swatted = [this.crops.swat(at, dir, REACH), this.leeks.swat(at, dir, REACH), this.laundry.swat(at, dir, REACH + 0.1)]
    let hit = swatted.includes(true)
    if (swatted[2]) this.slapped = { at: at.clone(), dir: dir.clone() }
    // 石を散らしたうえで、盤にも手が当たる
    if (this.goban.swat(at, dir, REACH)) hit = true
    this.grasp(at, REACH + PAW)
    const n = new THREE.Vector3(),
      p = new THREE.Vector3(),
      side = new THREE.Vector3(-dir.z, 0, dir.x)
    for (const b of this.things.world.bodies) {
      if (b.pos.distanceTo(at) > REACH + b.reach + PAW) continue
      let best = 9,
        bt = 0
      for (let i = 0; i <= 8; i++) {
        const t = (REACH * i) / 8,
          d = b.distance(p.copy(at).addScaledVector(dir, t), n)
        if (d < best) {
          best = d
          bt = t
        }
      }
      if (best > PAW || this.col.blocked(at, b.pos)) continue
      hit = true
      const touch = p.copy(at).addScaledVector(dir, bt).clone()
      b.distance(touch, n)
      touch.addScaledVector(n, -Math.max(0, b.distance(touch, n)))
      // 足は前へ伸びながら、少し内へ払う。軽い物ほどよく飛び、浮かないほど重い物には体重をかけて押す
      const v = dir
        .clone()
        .multiplyScalar(2.9)
        .addScaledVector(side, touch.clone().sub(b.pos).dot(side) > 0 ? -0.9 : 0.9)
      this.noises.hit(b.stuff.tag, 'plant', b.pos, 1.6)
      if (b.stuff.tag === 'bike') this.ring(b.pos, 0.55)
      const { lift = 1, kick } = b.stuff
      if (kick) {
        // 大きな物は、肩まで乗せて、上のほうを押す
        const top = b.pts.reduce((y, q) => Math.max(y, p.copy(q).applyQuaternion(b.rot).y), 0)
        b.push(v.setY(0).setLength(kick), p.copy(b.pos).setY(b.pos.y + 0.7 * top))
        continue
      }
      v.y = lift ? Math.max(v.y, -0.6) + 0.45 * lift : 0
      const m = lift ? 0.2 : 0.34,
        j = (1.25 * m * b.stuff.mass) / (m + b.stuff.mass)
      b.push(v.multiplyScalar(j), touch.lerp(b.pos, 0.35))
    }
    this.sky.startle(p.copy(at).addScaledVector(dir, REACH), 1.1, this.threat)
    this.ladybirds.startle(p, 0.3)
    if (!hit) this.pat(at, dir)
  }

  private readonly ringChime = (s: Struck, dir: THREE.Vector3) => this.reply(s, dir)

  /** 揺れた自転車のベルが鳴る。続けて何台も倒れても、鳴り過ぎないように間を置く。 */
  private ring(p: THREE.Vector3, gain: number): void {
    if (this.rang > 0) return
    this.rang = 0.4
    this.noises.gadget('bikebell', p, gain, 0.96 + 0.08 * Math.random())
  }
  private rang = 0

  /** 動かせる物に当たらなかった前足が、町の面や草に触れた手応え。音、ほこり、かけら、揺れ。 */
  private pat(at: THREE.Vector3, dir: THREE.Vector3): void {
    const s = this.gadgets.find(at, dir, REACH + PAW)
    // 間に別の物があれば、そちらに当たる
    if (s && !this.col.blocked(at, s.point.clone().addScaledVector(dir, -0.09))) {
      this.reply(s, dir)
      return
    }
    // 茂みの中の石や柱に届くなら、草より先にそちらが応える
    const face = contact(this.col, at, dir, REACH + PAW),
      c = this.hanging.find(at, dir, REACH) ?? (face && face.tag !== 'grass' ? face : null) ?? this.thicket.find(at, dir, REACH) ?? face
    if (!c) return
    const box = c.face !== undefined && this.cartons.atFace(c.face)
    if (box) {
      this.noises.gadget('carton', c.point, 0.38, 1.2)
      if (Math.abs(c.normal.y) < 0.5) this.scars.claw(c.point, c.normal, [0.8, 0.56, 0.28], box)
      return
    }
    const { sound, dust, chips, loud } = FEEL[c.tag]
    // 足もとの面では、見えている前足が下りる所まで寄せる
    if (c.normal.y > 0.7 && !c.sways) c.point.addScaledVector(this.probe.copy(dir).setY(0), -0.15)
    this.noises.tap(sound, c.point)
    this.sky.startle(c.point, loud, this.threat)
    if (c.sways) this.stir.add(c.point, dir, c.sways, c.power ?? 1)
    // 芝や苔の生えた地面なら、まわりの草も少しそよぐ
    else if (c.tag === 'soil' || c.tag === 'grass') this.stir.add(c.point, dir, 0.16, 0.6)
    if (dust) this.dust.puff(c.point, c.normal, 0.085, dust.color, dust.thick)
    if (chips) this.scraps.burst(null, c.point, c.normal, { spread: 0.02, speed: 0.7, n: chips.n, size: chips.size, looks: chips.looks })
    // 木の柱や板壁には、爪のあとが残る
    if ((c.tag === 'wood' || c.tag === 'bark') && Math.abs(c.normal.y) < 0.5)
      this.scars.claw(c.point, c.normal, c.tag === 'bark' ? [0.35, 0.25, 0.15] : [0.42, 0.3, 0.17])
    if (c.seeds)
      this.scraps.burst(null, c.point.setY(c.point.y + 0.08), dir, { spread: 0.08, speed: 0.5, n: 7, size: [0.0015, 0.003], looks: SEEDS })
    if (c.fluff) this.scraps.burst(null, c.point, dir, { spread: 0.06, speed: 0.6, n: 9, size: [0.002, 0.004], looks: FLUFF })
    if (c.tag === 'bark')
      this.scraps.burst(null, this.probe.copy(c.point).setY(c.point.y + 1.5), c.normal, {
        spread: 0.7,
        speed: 0.3,
        n: 4,
        size: [0.02, 0.034],
        looks: FALLING,
      })
  }

  /** はたいても爪を掛けても同じ穴が広がる。紙が残っていなければ音もしない。 */
  private rip({ gadget, point }: Struck): boolean {
    const cut = this.tears.add(point, gadget)
    if (cut === 'empty') return false
    const { sound, gain, loud } = REPLIES.shoji
    this.noises.gadget(sound, point, gain, (cut === 'hole' ? 1.28 : cut === 'rip' ? 0.78 : 0.94) + 0.08 * Math.random())
    this.sky.startle(point, loud, this.threat)
    this.scraps.burst(null, point, gadget.out, {
      spread: 0.025,
      speed: 0.55,
      n: cut === 'hole' ? 3 : 7,
      size: [0.003, cut === 'open' ? 0.018 : 0.009],
      looks: TISSUE,
    })
    if (cut === 'rip') this.hush.loud(point, 0.5)
    return true
  }

  /** 町の仕掛けの応え。 */
  private reply({ gadget: g, point }: Struck, dir: THREE.Vector3): void {
    if (g.kind === 'shoji') {
      this.rip({ gadget: g, point })
      return
    }
    // 水は、水面で応える
    if (g.kind === 'basin') point.setY(g.at.y + 0.03)
    const { sound, gain, loud, sway } = REPLIES[g.kind],
      bits = (n: number, speed: number, size: [number, number], looks: ScrapLook[]) =>
        this.scraps.burst(null, point, g.out, { spread: 0.03, speed, n, size, looks })
    this.noises.gadget(sound, point, gain, 0.94 + 0.12 * Math.random())
    this.sky.startle(point, loud, this.threat)
    if (sway) this.stir.add(point, dir, ...sway)
    switch (g.kind) {
      case 'windbell':
        if (this.chimes.tap(g)) this.hush.loud(point, 0.6)
        break
      case 'books':
        this.books.pull(point, g.out, Math.random)
        break
      case 'basin':
        bits(18, 1.7, [0.002, 0.0055], SPRAY)
        break
      case 'vend':
        // まれに、引っかかっていた 1 本が落ちてくる
        if (Math.random() < 0.22)
          this.soon.push({
            t: 0.7,
            run: () => {
              const mouth = g.at.clone().addScaledVector(g.out, 0.06).addScaledVector(g.right, 0.05)
              this.things.toss(mouth.setY(g.at.y + 0.3), g.out.clone().multiplyScalar(0.7))
            },
          })
        break
      case 'chime':
        // 家の人が、玄関まで見に来る気配。姿は見せない
        if (!this.soon.length && Math.random() < 0.6)
          this.soon.push({
            t: 1.6 + 1.6 * Math.random(),
            run: () => this.noises.gadget('steps', point.clone().addScaledVector(g.out, -2), 0.5),
          })
    }
  }

  private sounds(dt: number, cat: Cat, camera: THREE.Camera): void {
    const N = this.noises
    N.hear(camera)
    N.purr(this.nap.purr)
    const { body, slide, under, knock } = this.nudge
    N.scrape(body?.stuff.tag ?? '', under, body?.pos ?? cat.pos, slide)
    if (body && knock) N.hit(body.stuff.tag, under, body.pos, 0.75)
    this.hush.update(dt, cat.speed)
    for (const s of this.hush.stirs) N.indoors(s)
    const calm = 1 - this.hush.level
    this.chorus.update(dt * calm, cat.pos, (d) => N.distant(d))
    for (const v of this.sky.events) if (v.type !== 'chirp' || calm > 0.6) N.bird(v.type, v.pos, v.power)
    this.sky.events.length = 0
    for (const t of this.things.healed) {
      this.marks.sweep(t)
      this.scraps.sweep(t)
    }
    for (const t of this.things.settled.splice(0)) this.relight.sweep(t)
    for (const t of this.things.taken.splice(0)) {
      const prop = t.rooted?.props[0]
      if (!prop?.g) continue
      const at = new THREE.Vector3(...prop.p),
        floor = this.col.raycast(this.probe.copy(at).setY(at.y + 0.12), this.below, 0.3)
      this.relight.add({
        owner: t,
        at: floor?.point ?? at,
        r: t.rooted!.wide * 1.45,
        color: prop.g,
        ways: prop.w ?? [],
        left: () => t.left,
      })
    }
    this.relight.update()
    for (const v of this.things.events) {
      if (v.type === 'spill') {
        if (v.what === 'paint') {
          this.traces.spill(v.owner, v.pos, this.marks)
          continue
        }
        if (v.owner.make.water) {
          tipBucket(v.owner, v.pos, this.col, this.marks, this.scraps)
          N.gadget('splash', v.pos, 0.85, 0.74)
          this.sky.startle(v.pos, 2.5, this.threat)
        } else this.marks.spill(v.owner, v.pos, 0.31)
        continue
      }
      if (v.type === 'break') {
        const pot = v.what === 'pot'
        N.smash(v.pos, v.speed, pot ? 0.86 : 1.12)
        this.hush.loud(v.pos, 0.75 + 0.06 * v.speed)
        this.sky.startle(v.pos, 6, this.threat)
        this.scraps.burst(
          v.owner,
          v.pos,
          v.floor,
          pot
            ? { spread: 0.08, speed: 1.3, n: 26, size: [0.004, 0.012], looks: DIRT }
            : { spread: 0.05, speed: 0.9, n: 9, size: [0.007, 0.013], looks: PETALS },
        )
        continue
      }
      N.hit(v.what, v.tag, v.pos, v.speed, v.type === 'roll')
      if (v.type === 'hit') this.hush.loud(v.pos, loudness(v.what, v.speed) * GROUND[v.tag].ring)
      if (v.what === 'bike' && v.speed > 0.9) this.ring(v.pos, 0.3)
      // 大きな音は、近くの雀を驚かせる
      const loud = LOUD[v.what]
      if (v.type === 'hit' && loud) this.sky.startle(v.pos, min(4 * loud, v.speed * loud), this.threat)
    }
  }

  private shade(dt: number, camera: THREE.Camera): void {
    const casters: Caster[] = []
    this.strays?.update(dt, camera, this.frustum, casters)
    this.things.casters(casters)
    this.stall.casters(casters)
    this.parlour.casters(casters, camera.position)
    this.butterflies.casters(casters)
    for (const b of this.sky.birds)
      casters.push({
        pos: b.pos,
        rot: b.rot,
        reach: 0.105 * b.size,
        dark: 1,
        shape: { kind: 'bird', open: b.pose.open, lean: b.pose.lean, size: b.size },
      })
    casters.sort((a, b) => a.pos.distanceToSquared(camera.position) - b.pos.distanceToSquared(camera.position))
    this.shadows.update(casters, camera, (c) => {
      const h = this.col.raycast(this.probe.copy(c.pos).setY(c.pos.y + (c.shape.kind === 'bird' ? 0.03 : 0)), this.down, 4)
      return h ? h.distance : c.pos.y < 0.8 ? c.pos.y + 0.02 : null
    })
  }
}

/** 蝶のいる所と、その近くの花（町に植わっているタンポポなど）。 */
function flights(town: Town, col: Collider): Flit[] {
  const rng = new Rng(9)
  return (places.butterflies as { at: number[]; r: number }[]).flatMap(({ at, r }) => {
    const flowers = town.info.props
      .filter((p) => /^(dandelion|periwinkle|nettle|potplant_[ab])/.test(p.n) && Math.hypot(p.p[0] - at[0], p.p[2] - at[2]) < r)
      .map((p) => new THREE.Vector3(p.p[0], p.p[1] + town.info.propInfo[p.n].h * p.s * 0.97, p.p[2]))
    return flowers.length > 1 ? [new Flit(col, flowers, () => rng.next())] : []
  })
}
