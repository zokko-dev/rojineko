import { Quaternion, Vector3 } from 'three'
import type { Collider } from '../core/collider'
import { Body, type Physics, type Pusher, type Stuff } from './body'
import type { Tread } from './crops'
import { Mend } from './mend'

/** 町に置いてある小物（world.json の props）。 */
interface Prop {
  n: string
  p: [number, number, number]
  r: number
  s: number
  /** 大根だけ、先の向き。町の小物ではなく、いつもこちらで描く。 */
  d?: [number, number, number]
}

/** 品物の 1 種類。長さは m、質量は kg で、どれも大きさ 1 のとき。 */
interface Sort {
  /** 玉としての半径と、+y の向きの半径。 */
  r: number
  long: number
  /** 素材の原点（底）から中心までの高さ。 */
  middle: number
  stuff: Stuff
  /** 割れる・つぶれる・皮がむける、ぶつかる速さ（m/s）。省くと起きない。 */
  split?: number
  squash?: number
  peel?: number
}

/** はたいたときに浮く度合い。かごの縁（高さ 11 cm）を越える。 */
const LIFT = 5
/** 転がり方とつぶれ方の表。roll が大きいほど、すぐ止まる。 */
export const SORTS: Record<string, Sort> = {
  apple: {
    r: 0.0475,
    long: 0.04,
    middle: 0.04,
    stuff: { mass: 0.26, friction: 0.5, bounce: 0.24, roll: 0.4, tag: 'apple', lift: LIFT },
    split: 3.1,
  },
  yuzu: {
    r: 0.034,
    long: 0.046,
    middle: 0.048,
    stuff: { mass: 0.12, friction: 0.55, bounce: 0.3, roll: 0.7, tag: 'yuzu', lift: LIFT },
    squash: 5.5,
  },
  onion: {
    r: 0.0355,
    long: 0.041,
    middle: 0.038,
    stuff: { mass: 0.2, friction: 0.5, bounce: 0.2, roll: 1.3, tag: 'onion', lift: LIFT },
    peel: 1.3,
  },
  potato: { r: 0.029, long: 0.049, middle: 0.05, stuff: { mass: 0.1, friction: 0.7, bounce: 0.12, roll: 2.6, tag: 'potato', lift: LIFT } },
}
SORTS.daikon = {
  r: 0.034,
  long: 0.17,
  middle: 0,
  stuff: { mass: 0.9, friction: 0.7, bounce: 0.05, roll: 4.5, tag: 'daikon', lift: 2 },
}
/** 全力で走る猫に踏まれたとみなす速さと、跳び乗られたとみなす落ちる速さ（m/s）。 */
const TRAMPLE = 5.2,
  STOMP = 2.4
/** かごの大きさ（m）。 */
const BASKET = { rx: 0.182, rz: 0.137, floor: 0.016, high: 0.112 }

/** つぶれた品物の形。平たい円すい台で、縦に FLAT 倍、横に WIDE 倍する。 */
export const FLAT = 0.42,
  WIDE = 1.22

export class Item {
  body: Body
  readonly home = new Vector3()
  readonly turn = new Quaternion()
  /** split は割れて破片になった。squash は平たくつぶれた。 */
  state: 'whole' | 'split' | 'squash' = 'whole'
  /** むけた皮の回数。 */
  peeled = 0
  /** 支えがなくなって、まわりを崩した。 */
  slid = false

  constructor(
    readonly prop: Prop,
    readonly sort: Sort,
  ) {
    this.home.set(prop.p[0], prop.p[1] + sort.middle * prop.s, prop.p[2])
    if (prop.d) this.turn.setFromUnitVectors(new Vector3(0, 1, 0), new Vector3(...prop.d))
    else this.turn.setFromAxisAngle(new Vector3(0, 1, 0), prop.r)
    this.body = this.round()
  }

  /** もとの形の体を、もとの場所に作る。 */
  round(): Body {
    const { r, long, stuff } = this.sort,
      s = this.prop.s,
      b = new Body({ kind: 'ball', r: r * s, long: long * s }, { ...stuff, mass: stuff.mass * s ** 3 })
    b.pos.copy(this.home)
    b.rot.copy(this.turn)
    return b
  }
  get moved(): boolean {
    return this.state !== 'whole' || this.body.pos.distanceToSquared(this.home) > 4e-4
  }
}

/** 1 つのかごに盛った品物。はじめて触られたときに、まとめて動く物に替わる。 */
export interface Pile {
  items: Item[]
  at: Vector3
  loose: boolean
  mend: Mend
}

export interface ProduceEvent {
  type: 'split' | 'squash' | 'peel'
  item: Item
  pile: Pile
  /** ぶつかった速さ（m/s）と、その下の面の高さ・向き。 */
  speed: number
  floor: { point: Vector3; normal: Vector3 }
}

/**
 * 八百屋のりんご・ゆず・玉ねぎ・じゃがいも。描画には触れない。
 * hide は、町の側で描くのをやめる（false なら戻す）合図。
 */
export class Produce {
  readonly piles: Pile[] = []
  readonly events: ProduceEvent[] = []
  /** このコマで片付いた山。 */
  readonly healed: Pile[] = []
  private readonly d = new Vector3()

  constructor(
    props: Prop[],
    private readonly world: Physics,
    private readonly col: Collider,
    private readonly hide: (p: Prop, on: boolean) => void,
    /** 大根。p が葉の付け根、d が先の向き、size が長さ。 */
    roots: { p: [number, number, number]; d: [number, number, number]; size: number }[] = [],
  ) {
    const baskets = props.filter((p) => p.n === 'basket1')
    for (const b of baskets) {
      this.piles.push({ items: [], at: new Vector3(...b.p), loose: false, mend: new Mend() })
      world.rims.push({
        x: b.p[0],
        z: b.p[2],
        bottom: b.p[1],
        top: b.p[1] + BASKET.high * b.s,
        rx: BASKET.rx * b.s,
        rz: BASKET.rz * b.s,
        cos: Math.cos(b.r),
        sin: Math.sin(b.r),
      })
    }
    for (const p of props) {
      const sort = SORTS[p.n],
        at = new Vector3(...p.p),
        near = this.piles.reduce<Pile | null>((a, q) => (!a || q.at.distanceToSquared(at) < a.at.distanceToSquared(at) ? q : a), null)
      if (sort && near && near.at.distanceTo(at) < 0.4) near.items.push(new Item(p, sort))
    }
    // 大根は、かごに入れずに 4 本ずつ並べてある
    for (const { p, d, size } of roots) {
      const at = new Vector3(...p).addScaledVector(new Vector3(...d), size / 2),
        item = new Item({ n: 'daikon', p: at.toArray(), r: 0, s: 1, d }, SORTS.daikon),
        row = this.piles.find((q) => q.items[0]?.prop.d && q.at.distanceTo(at) < 0.3)
      if (row) row.items.push(item)
      else this.piles.push({ items: [item], at, loose: false, mend: new Mend() })
    }
  }

  /** 触れてよい距離にある山を、動く物に替える。まだ眠っているので、当たった物だけが動き出す。 */
  reach(at: Vector3, far: number): void {
    for (const p of this.piles) if (!p.loose && p.items.length && p.at.distanceTo(at) < far + 0.24) this.loosen(p)
  }

  private loosen(p: Pile): void {
    p.loose = true
    for (const i of p.items) {
      if (!i.prop.d) this.hide(i.prop, true)
      this.world.add(i.body)
    }
  }

  /** 物理を進める前に呼ぶ。猫が山に触れたら、動く物に替える。 */
  touch(pushers: Pusher[]): void {
    const c = pushers[0]?.c
    if (!c) return
    for (const p of this.piles)
      if (!p.loose && p.at.distanceToSquared(c) < 1.2)
        for (const q of pushers)
          if (p.items.some((i) => this.d.subVectors(i.body.pos, q.c).length() < q.r + i.body.reach)) {
            this.loosen(p)
            break
          }
  }

  /** 物理を進めた後に呼ぶ。崩れ・割れ・つぶれと、片付けを見る。 */
  update(cat: Tread, lost: (p: Vector3, mend: Mend) => boolean): void {
    this.events.length = this.healed.length = 0
    for (const p of this.piles) {
      if (cat.fall > 1.2 && p.items.length && p.at.distanceTo(cat.pos) < 0.32) this.spill(p, cat)
      if (!p.loose) continue
      for (const i of p.items)
        if (i.state !== 'split') {
          this.slide(p, i)
          this.strike(p, i, cat)
        }
      const moved = p.items.some((i) => i.moved)
      if (moved ? lost(p.at, p.mend) : p.at.distanceToSquared(cat.pos) > 2 && p.items.every((i) => i.body.asleep)) this.tidy(p, moved)
    }
  }

  /** かごに跳び乗られた。はずみで中身が跳ね、猫と反対の側へまとめてこぼれる。 */
  private spill(p: Pile, cat: Tread): void {
    if (!p.loose) this.loosen(p)
    for (const i of p.items) {
      if (i.state !== 'whole' || i.body.pos.distanceTo(p.at) > 0.4) continue
      const away = this.d.subVectors(i.body.pos, cat.pos).setY(0),
        r = () => Math.random()
      if (away.lengthSq() < 1e-6) away.set(1, 0, 0)
      away.normalize().multiplyScalar(0.35 + 0.8 * r())
      i.body.vel.set(away.x + (r() - 0.5) * 0.7, 0.9 + 0.25 * cat.fall + 0.6 * r(), away.z + (r() - 0.5) * 0.7)
      i.body.ang.set((r() - 0.5) * 16, (r() - 0.5) * 8, (r() - 0.5) * 16)
      i.body.wake()
    }
  }

  /** かごの縁につかえた物を、前足ですくい上げて縁を越えさせる。body はそっと押している物、dir は押す向き。 */
  scoop(dt: number, body: Body, dir: Vector3): void {
    const rim = this.world.rims.find(
      (r) => body.pos.y < r.top + 0.02 && Math.hypot(body.pos.x - r.x, body.pos.z - r.z) < Math.max(r.rx, r.rz),
    )
    this.stuck = rim && Math.hypot(body.vel.x, body.vel.z) < 0.03 ? this.stuck + dt : 0
    if (!rim || this.stuck < 0.35) return
    this.stuck = 0
    body.vel.set(dir.x * 0.5, Math.sqrt(2 * 9.81 * (rim.top + 0.07 - body.pos.y)), dir.z * 0.5)
    body.wake()
  }
  /** つかえている秒数。 */
  private stuck = 0

  /** 積んであった物が動くと、その上に載っていた物も支えをなくして崩れる。 */
  private slide(p: Pile, i: Item): void {
    if (i.slid || i.body.asleep || i.body.pos.distanceToSquared(i.home) < 6e-4) return
    i.slid = true
    for (const o of p.items) {
      if (o === i || !o.body.asleep || o.moved) continue
      const near = o.home.distanceTo(i.home) < (o.body.reach + i.body.reach) * 1.05
      if (near && o.home.y > i.home.y - 0.004) o.body.wake()
    }
  }

  private strike(p: Pile, i: Item, cat: Tread): void {
    const { sort, body } = i,
      hit = this.world.impacts.find((q) => q.body === body),
      shove = this.world.shoves.get(body) ?? 0,
      d = this.d.subVectors(body.pos, cat.pos),
      under = cat.fall > STOMP && Math.hypot(d.x, d.z) < 0.09 + body.reach && Math.abs(d.y) < 0.13,
      // 走る足の下に入った。横へはじかれることのほうが多い
      trampled = under || (shove > TRAMPLE && d.y < 0.05 && body.pos.distanceToSquared(i.home) > 0.02 && Math.random() < 0.4),
      speed = Math.max(hit?.speed ?? 0, trampled ? 4 : 0)
    if (sort.split && (trampled || speed > sort.split)) this.burst(p, i, 'split', speed)
    else if (sort.squash && i.state === 'whole' && (trampled || speed > sort.squash)) this.burst(p, i, 'squash', speed)
    else if (sort.peel && i.peeled < 3 && Math.max(speed, shove) > sort.peel * (1 + i.peeled)) {
      i.peeled++
      this.burst(p, i, 'peel', speed)
    }
  }

  private burst(pile: Pile, item: Item, type: ProduceEvent['type'], speed: number): void {
    const { body } = item,
      floor = this.col.raycast(this.d.copy(body.pos).setY(body.pos.y + 0.02), new Vector3(0, -1, 0), 0.6) ?? {
        point: body.pos.clone(),
        normal: new Vector3(0, 1, 0),
      }
    if (type === 'split') {
      item.state = 'split'
      this.world.remove(body)
    } else if (type === 'squash') {
      // 長い向きを横に寝かせて、平たい体に替える
      const s = item.prop.s,
        { r, long } = item.sort,
        flat = new Body({ kind: 'cone', r0: long * s, r1: long * s * 0.9, h: r * s * FLAT }, { ...body.stuff, roll: 6 })
      item.state = 'squash'
      this.world.remove(body)
      flat.pos.copy(floor.point).addScaledVector(floor.normal, r * s * FLAT)
      flat.rot
        .setFromUnitVectors(new Vector3(0, 1, 0), floor.normal)
        .multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.random() * 6))
      flat.wake()
      item.body = this.world.add(flat)
    }
    this.events.push({ type, item, pile, speed, floor })
  }

  /** 山を町へ返す。moved は、散らかっていたか。 */
  private tidy(p: Pile, moved: boolean): void {
    p.loose = false
    for (const i of p.items) {
      this.world.remove(i.body)
      if (!i.prop.d) this.hide(i.prop, false)
      i.state = 'whole'
      i.peeled = 0
      i.slid = false
      i.body = i.round()
    }
    if (moved) this.healed.push(p)
  }
}
