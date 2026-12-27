import { Box3, Quaternion, Triangle, Vector3 } from 'three'
import type { Collider } from '../core/collider'
import { GROUND, type Tag } from '../core/ground'

/** 物の形。どれも重心を原点、+y を上とする。長さは m。 */
export type Shape =
  /** 玉。long は +y の向きの半径で、省くとまん丸。いもやゆずのような、長い玉に使う。 */
  | { kind: 'ball'; r: number; long?: number }
  /** 円すい台（鉢・缶）。r0 が底、h は高さの半分。胴がふくらんだ物は、地面に触れる輪の [半径, 高さ] を rings に並べる。 */
  | { kind: 'cone'; r0: number; r1: number; h: number; rings?: [r: number, y: number][] }
  /** 箱。x・y・z は半分の長さ。pts は、面に触れる出っ張りの点（省くと 8 つの角）。椅子の脚のように、箱と違う形の物で使う。 */
  | { kind: 'box'; x: number; y: number; z: number; pts?: Vector3[] }
  | { kind: 'hull'; pts: Vector3[]; r: number } // 破片。出っ張りの点の集まりと、いちばん遠い点までの長さ

export interface Stuff {
  mass: number
  friction: number
  bounce: number
  roll: number
  tag: string
  /** 前足ではたいたとき、上へ浮く度合い。省くと 1。重い物は小さくする。 */
  lift?: number
  /** 前足ではたいたとき、物の上のほうに与える力積（N·s）。省くと、重さに応じた自然な強さになる。大きな物が、数回で倒れるようにする。 */
  kick?: number
}
export interface Impact {
  body: Body
  speed: number
  tag: Tag
  point: Vector3
}
/** かごの縁。だ円の輪で、rx・rz は半径、cos・sin は向き。 */
export interface Rim {
  x: number
  z: number
  bottom: number
  top: number
  rx: number
  rz: number
  cos: number
  sin: number
}
/** 猫の体や前足。速さを持つ球として物を押す。 */
export interface Pusher {
  c: Vector3
  r: number
  v: Vector3
  mass: number
}

interface Contact {
  p: Vector3
  n: Vector3
  depth: number
  other: Body | null
  tag: Tag
  jn: number
  jt: Vector3
  bias: number
  ra: Vector3
  rb: Vector3
  kn: number
}
interface Face {
  a: Vector3
  b: Vector3
  c: Vector3
  n: Vector3
  tag: Tag
}

const G = 9.81,
  SUB = 1 / 240,
  RING = 8,
  MAX_V = 14,
  /** めり込みを直す速さの上限（m/s）。大きいと、狭いすき間に挟まった物が跳ね上がる。 */
  PUSH_OUT = 0.7
/** 同時に動く物の上限。超えたら、先に動き出した物から眠らせる。 */
export const BUSY = 44
const COS = Array.from({ length: RING }, (_, i) => Math.cos((i * 2 * Math.PI) / RING)),
  SIN = Array.from({ length: RING }, (_, i) => Math.sin((i * 2 * Math.PI) / RING))
/** 円すい台が、面に触れる輪。 */
const ringsOf = (s: Extract<Shape, { kind: 'cone' }>): [r: number, y: number][] =>
  s.rings ?? [
    [s.r0, -s.h],
    [s.r1, s.h],
  ]
/** 重心から、いちばん遠い所までの長さ。 */
export const reachOf = (s: Shape): number =>
  s.kind === 'ball'
    ? Math.max(s.r, s.long ?? 0)
    : s.kind === 'hull'
      ? s.r
      : s.kind === 'cone'
        ? Math.max(Math.hypot(Math.max(s.r0, s.r1), s.h), ...ringsOf(s).map((q) => Math.hypot(...q)))
        : Math.max(Math.hypot(s.x, s.y, s.z), ...(s.pts ?? []).map((p) => p.length()))
/** 町の当たり判定に隙間（側溝のふたなど）があっても、下へ抜けないための床。 */
const FLOOR: Face = {
  a: new Vector3(-400, 0, -400),
  b: new Vector3(0, 0, 800),
  c: new Vector3(400, 0, -400),
  n: new Vector3(0, 1, 0),
  tag: 'concrete',
}
const t1 = new Vector3(),
  t2 = new Vector3(),
  t3 = new Vector3(),
  t4 = new Vector3(),
  q1 = new Quaternion(),
  dq = new Quaternion(),
  triBox = new Box3(),
  tri = new Triangle()

/** これまでに起こした数。 */
let turn = 0

export class Body {
  readonly pos = new Vector3()
  readonly rot = new Quaternion()
  readonly vel = new Vector3()
  readonly ang = new Vector3()
  asleep = true
  /** 直前の 1 コマで転がった角度（缶の音に使う）。 */
  rolled = 0
  touching = false
  /** ほかの物に触れている。重なったまま止まれるように、眠るかどうかだけに使う。 */
  leaning = false
  /** 何番目に動き出したか。小さいほど古い。 */
  since = 0
  readonly reach: number
  private still = 0
  age = 0
  private readonly inv = new Vector3()
  readonly im: number
  readonly pts: Vector3[] = []

  constructor(
    readonly shape: Shape,
    readonly stuff: Stuff,
  ) {
    const m = stuff.mass,
      s = shape,
      I = new Vector3()
    this.im = 1 / m
    this.reach = reachOf(s)
    if (s.kind === 'ball') I.setScalar(0.5 * m * s.r * s.r)
    else if (s.kind === 'cone') {
      const r2 = (s.r0 * s.r0 + s.r1 * s.r1) / 2,
        side = (m * (3 * r2 + 4 * s.h * s.h)) / 12
      I.set(side, m * r2 * 0.6, side)
      for (const [r, y] of ringsOf(s)) for (let i = 0; i < RING; i++) this.pts.push(new Vector3(COS[i] * r, y, SIN[i] * r))
    } else if (s.kind === 'hull') {
      I.setScalar(0.3 * m * s.r * s.r)
      this.pts.push(...s.pts)
    } else {
      I.set(s.y * s.y + s.z * s.z, s.x * s.x + s.z * s.z, s.x * s.x + s.y * s.y).multiplyScalar(m / 3)
      if (s.pts) this.pts.push(...s.pts)
      else for (const a of [-1, 1]) for (const b of [-1, 1]) for (const c of [-1, 1]) this.pts.push(new Vector3(a * s.x, b * s.y, c * s.z))
    }
    this.inv.set(1 / I.x, 1 / I.y, 1 / I.z)
  }

  /** 世界の向きで、慣性の逆数を掛ける。 */
  turn(v: Vector3, out: Vector3): Vector3 {
    q1.copy(this.rot).conjugate()
    return out.copy(v).applyQuaternion(q1).multiply(this.inv).applyQuaternion(this.rot)
  }
  /** その点の速さ。 */
  at(r: Vector3, out: Vector3): Vector3 {
    return out.crossVectors(this.ang, r).add(this.vel)
  }
  /** 点 p に力積 j を与える。 */
  push(j: Vector3, p: Vector3): void {
    this.vel.addScaledVector(j, this.im)
    this.ang.add(this.turn(t1.subVectors(p, this.pos).cross(j), t2))
    this.wake()
  }
  wake(): void {
    if (this.asleep) this.since = ++turn
    this.asleep = false
    this.still = 0
    this.age = 0
  }

  sleep(): void {
    this.asleep = true
    this.vel.set(0, 0, 0)
    this.ang.set(0, 0, 0)
  }

  /** 表面までの距離（中は負）と、外向きの向き。破片は、小さめの玉とみなす。 */
  distance(p: Vector3, n: Vector3): number {
    const s = this.shape,
      q = t3.subVectors(p, this.pos)
    if (s.kind === 'ball' || s.kind === 'hull') {
      const d = q.length()
      n.copy(q).divideScalar(d || 1)
      return d - (s.kind === 'ball' ? s.r : s.r * 0.6)
    }
    q1.copy(this.rot).conjugate()
    q.applyQuaternion(q1)
    let d: number
    if (s.kind === 'box') {
      const ax = Math.abs(q.x) - s.x,
        ay = Math.abs(q.y) - s.y,
        az = Math.abs(q.z) - s.z
      if (Math.max(ax, ay, az) > 0) {
        n.set(Math.max(ax, 0) * Math.sign(q.x), Math.max(ay, 0) * Math.sign(q.y), Math.max(az, 0) * Math.sign(q.z))
        d = n.length()
        n.divideScalar(d)
      } else if (ax > ay && ax > az) {
        d = ax
        n.set(Math.sign(q.x), 0, 0)
      } else if (ay > az) {
        d = ay
        n.set(0, Math.sign(q.y), 0)
      } else {
        d = az
        n.set(0, 0, Math.sign(q.z))
      }
    } else {
      const rad = Math.hypot(q.x, q.z),
        slope = (s.r1 - s.r0) / (2 * s.h),
        k = 1 / Math.hypot(1, slope),
        side = (rad - (s.r0 + (q.y + s.h) * slope)) * k,
        cap = Math.abs(q.y) - s.h,
        cx = rad > 1e-6 ? q.x / rad : 1,
        cz = rad > 1e-6 ? q.z / rad : 0
      if (side > 0 && cap > 0) {
        d = Math.hypot(side, cap)
        n.set((cx * side) / d, (Math.sign(q.y) * cap) / d, (cz * side) / d)
      } else if (side > cap) {
        d = side
        n.set(cx * k, -slope * k, cz * k)
      } else {
        d = cap
        n.set(0, Math.sign(q.y) || 1, 0)
      }
    }
    n.applyQuaternion(this.rot)
    return d
  }

  /** 眠るかどうかを決める。 */
  settle(dt: number): void {
    this.age += dt
    // 破片や長い玉は、細かく揺れ続けやすいので、早めに止める
    const shard = this.shape.kind === 'hull' || (this.shape.kind === 'ball' && !!this.shape.long),
      v = this.vel.lengthSq(),
      slow = shard ? v < 0.01 && this.ang.lengthSq() < 1.4 : v < 0.0036 && this.ang.lengthSq() < 0.16
    this.still = (this.touching || this.leaning) && (slow || (this.age > (shard ? 2.5 : 14) && v < 0.05)) ? this.still + dt : 0
    if (this.still <= 0.3) return
    if (this.shape.kind === 'hull' && this.age < 5 && !this.balanced()) this.still = 0
    else this.sleep()
  }

  /** 破片の重心が、床に着いている点の内側にあるか。角や縁で立っているだけなら、倒れる向きへ少し押して false を返す。 */
  private balanced(): boolean {
    const world = this.pts.map((p) => p.clone().applyQuaternion(this.rot)),
      low = Math.min(...world.map((p) => p.y)),
      feet = world.filter((p) => p.y < low + 0.0035)
    // 重心のまわりを見回して、足のない向きが半周より広ければ、支えの外にある
    const ways = feet.map((p) => Math.atan2(p.z, p.x)).sort((a, b) => a - b),
      open = ways.map((a, i) => (i + 1 < ways.length ? ways[i + 1] - a : ways[0] + 2 * Math.PI - a)),
      gap = Math.max(...open)
    if (gap < Math.PI * 1.04) return true
    const to = ways[open.indexOf(gap)] + gap / 2
    this.ang.add(t1.set(Math.sin(to), 0, -Math.cos(to)).multiplyScalar(1.6))
    return false
  }

  /** 縁から張り出して止まりかけているのを、外へ滑らせる。x・z は、支えから見た外の向き。 */
  slip(x: number, z: number): void {
    this.still = 0
    this.vel.x += x * 0.12
    this.vel.z += z * 0.12
  }
}

/**
 * 小さな物の物理。町の三角形、物どうし、猫にだけ触れる。
 * 止まった物は眠り、計算を一切しない。
 */
export class Physics {
  readonly bodies: Body[] = []
  /** 玉だけが触れる、かごの縁。 */
  readonly rims: Rim[] = []
  readonly impacts: Impact[] = []
  /** このコマで猫が当たった物と、当たった速さ（m/s）。 */
  readonly shoves = new Map<Body, number>()
  /** このコマで猫が物に渡した勢い（N·s）。 */
  private readonly given = new Map<Body, number>()
  private readonly faces = new Map<Body, { box: Box3; list: Face[] }>()
  private left = 0

  constructor(private readonly col: Collider) {}

  add(b: Body): Body {
    this.bodies.push(b)
    return b
  }

  remove(b: Body): void {
    const i = this.bodies.indexOf(b)
    if (i >= 0) this.bodies.splice(i, 1)
    this.faces.delete(b)
  }

  /** 町の当たり判定が変わった。覚えておいた近くの三角形を忘れる。 */
  forget(): void {
    this.faces.clear()
  }

  get awake(): number {
    return this.bodies.reduce((n, b) => n + (b.asleep ? 0 : 1), 0)
  }

  /** 真上から下ろして、触れた所に静かに置く。 */
  rest(b: Body, p: Vector3, yaw: number, tilt = 0): boolean {
    b.rot.setFromAxisAngle(t1.set(0, 1, 0), yaw)
    if (tilt) b.rot.multiply(dq.setFromAxisAngle(t1.set(1, 0, 0), tilt))
    let low = 0
    if (b.pts.length) for (const v of b.pts) low = Math.min(low, t1.copy(v).applyQuaternion(b.rot).y)
    else low = -b.reach
    const h = this.col.raycast(t2.set(p.x, p.y + 0.3, p.z), t3.set(0, -1, 0), 3)
    if (!h && p.y > 1) return false
    b.pos.set(p.x, (h?.point.y ?? 0) - low, p.z)
    b.vel.set(0, 0, 0)
    b.ang.set(0, 0, 0)
    b.asleep = true
    return true
  }

  step(dt: number, pushers: Pusher[] = []): void {
    this.impacts.length = 0
    this.shoves.clear()
    this.given.clear()
    for (const b of this.bodies) {
      b.rolled = 0
      if (!b.asleep) continue
      // 眠っている物は、猫が触れたときだけ起こす
      for (const p of pushers)
        if (t4.subVectors(b.pos, p.c).lengthSq() < (b.reach + p.r) ** 2 && b.distance(p.c, t2) < p.r - 0.002) {
          b.wake()
          break
        }
    }
    if (!this.awake) {
      this.left = 0
      return
    }
    this.left = Math.min(this.left + dt, 0.05)
    while (this.left >= SUB) {
      this.left -= SUB
      this.sub(SUB, pushers)
    }
    for (const b of this.bodies)
      if (!b.asleep) {
        if (b.shape.kind === 'hull') this.overhang(b)
        b.settle(dt)
      }
    this.calm()
  }

  /** 重心の真下に床がない破片は、止まらせずに、縁の外へ落とす。 */
  private overhang(b: Body): void {
    if (!b.touching || b.vel.lengthSq() > 0.09 || b.age > 8) return
    if (this.col.raycast(b.pos, t1.set(0, -1, 0), b.reach + 0.02)) return
    // いちばん低い点が、支えのある側
    let low = Infinity
    for (const p of b.pts) {
      const q = t2.copy(p).applyQuaternion(b.rot)
      if (
        q.y < low &&
        this.col.raycast(
          t3
            .copy(q)
            .add(b.pos)
            .setY(b.pos.y + b.reach),
          t1,
          2 * b.reach + 0.01,
        )
      ) {
        low = q.y
        t4.copy(q)
      }
    }
    if (low === Infinity) return
    const l = Math.hypot(t4.x, t4.z) || 1
    b.slip(-t4.x / l, -t4.z / l)
  }

  /** 動く物が多すぎるとき、先に動き出した物から眠らせる。宙で止まらないよう、何かに触れている物だけにする。 */
  private calm(): void {
    let over = this.awake - BUSY
    if (over <= 0) return
    for (const b of this.bodies.filter((o) => !o.asleep && o.touching).sort((a, o) => a.since - o.since)) {
      b.sleep()
      if (--over <= 0) return
    }
  }

  /** 近くの三角形。はみ出すまで使い回す。 */
  private near(b: Body): Face[] {
    const c = this.faces.get(b),
      r = b.reach + 0.004
    if (
      c &&
      b.pos.x - r > c.box.min.x &&
      b.pos.y - r > c.box.min.y &&
      b.pos.z - r > c.box.min.z &&
      b.pos.x + r < c.box.max.x &&
      b.pos.y + r < c.box.max.y &&
      b.pos.z + r < c.box.max.z
    )
      return c.list
    const g = r + 0.05 + b.vel.length() * 0.02,
      box = new Box3(b.pos.clone().subScalar(g), b.pos.clone().addScalar(g)),
      list: Face[] = []
    this.col.bvh.shapecast({
      intersectsBounds: (q) => q.intersectsBox(box),
      intersectsTriangle: (t, i) => {
        if (triBox.setFromPoints([t.a, t.b, t.c]).intersectsBox(box)) {
          const n = t.getNormal(new Vector3())
          if (n.lengthSq() > 0.5) list.push({ a: t.a.clone(), b: t.b.clone(), c: t.c.clone(), n, tag: this.col.tagAt(i) })
        }
        return false
      },
    })
    if (box.min.y < 0) list.push(FLOOR)
    this.faces.set(b, { box, list })
    return list
  }

  private sub(dt: number, pushers: Pusher[]): void {
    const contacts: { b: Body; c: Contact }[] = [],
      live = this.bodies.filter((b) => !b.asleep)
    for (const b of live) {
      b.vel.y -= G * dt
      const v = b.vel.length()
      if (v > MAX_V) b.vel.multiplyScalar(MAX_V / v)
      if (b.ang.lengthSq() > 2500) b.ang.setLength(50)
      this.pushed(b, pushers, dt)
      b.touching = b.leaning = false
      for (const c of this.world(b)) contacts.push({ b, c })
    }
    this.pairs(live, contacts)
    for (const { b, c } of contacts) this.prepare(b, c, dt)
    for (let k = 0; k < 9; k++) for (const { b, c } of contacts) this.solve(b, c)
    for (const b of live) {
      // 芯が面を突き抜けないよう、動く先までの間を確かめる。破片は薄く、芯が面のすぐ近くまで来るので、わずかな動きでも確かめる
      const d = t1.copy(b.vel).multiplyScalar(dt),
        L = d.length(),
        thin = b.shape.kind === 'hull',
        keep = thin ? 0.0008 : b.reach * 0.2
      if (L > (thin ? 1e-6 : b.reach * 0.25)) {
        const h = this.col.raycast(b.pos, t2.copy(d).divideScalar(L), L + keep)
        if (h) d.setLength(Math.max(0, h.distance - keep))
      }
      b.pos.add(d)
      const w = b.ang.length()
      if (w > 1e-4) {
        b.rot.premultiply(dq.setFromAxisAngle(t2.copy(b.ang).divideScalar(w), w * dt)).normalize()
        if (b.touching) b.rolled += w * dt
      }
      // 転がりの抵抗。速さによらない分があるので、いつかは必ず止まる
      if (b.touching) {
        b.ang.multiplyScalar(Math.max(0, 1 - (b.stuff.roll * 7 * dt) / Math.max(w, 0.05)) * Math.exp(-b.stuff.roll * 0.3 * dt))
        b.vel.multiplyScalar(Math.exp(-b.stuff.roll * 0.12 * dt))
      } else b.ang.multiplyScalar(Math.exp(-0.15 * dt))
      if (b.pos.y < -3) {
        b.asleep = true
        b.vel.set(0, 0, 0)
      }
    }
  }

  /** 町との接触。 */
  private world(b: Body): Contact[] {
    const out: Contact[] = [],
      s = b.shape,
      faces = this.near(b)
    if (!faces.length && !this.rims.length) return out
    const make = (p: Vector3, n: Vector3, depth: number, tag: Tag) => {
      b.touching = true
      out.push({ p, n, depth, other: null, tag, jn: 0, jt: new Vector3(), bias: 0, ra: new Vector3(), rb: new Vector3(), kn: 0 })
    }
    const world = b.pts.map((v) => v.clone().applyQuaternion(b.rot).add(b.pos)),
      up = t1.set(0, 1, 0).applyQuaternion(b.rot).clone()
    for (const f of faces) {
      const side = t2.subVectors(b.pos, f.a).dot(f.n)
      if (Math.abs(side) > b.reach + 0.004) continue
      const n = side < 0 ? f.n.clone().negate() : f.n
      tri.set(f.a, f.b, f.c)
      if (s.kind === 'ball') {
        const d = b.pos.clone().sub(tri.closestPointToPoint(b.pos, t3)),
          L = d.length()
        if (L < 1e-6) continue
        d.divideScalar(L)
        // 長い玉では、面へいちばん出っ張った点が、中心の真下からずれる。ずれた所で支えるので、いびつに転がる
        const long = s.long ?? s.r,
          c = d.dot(up),
          h = Math.sqrt(s.r * s.r * (1 - c * c) + long * long * c * c)
        if (L < h + 0.001) {
          const p = b.pos
            .clone()
            .addScaledVector(d, (-s.r * s.r) / h)
            .addScaledVector(up, (-c * (long * long - s.r * s.r)) / h)
          make(p, d, h - L, f.tag)
        }
        continue
      }
      // 壁や台の側面は、いちばん上の 4 mm では当てない。台に乗った物の先が縁から出たとき、側面の裏に引っかかって止まるのを防ぐ
      const brink = Math.abs(f.n.y) < 0.5 ? Math.max(f.a.y, f.b.y, f.c.y) - 0.004 : Infinity
      const test = (p: Vector3) => {
        const d = t3.subVectors(p, f.a).dot(n)
        if (d > 0.0012 || d < -b.reach || p.y > brink) return
        const q = p.clone().addScaledVector(n, -d)
        if (inside(q, f)) make(q, n, -d, f.tag)
      }
      world.forEach(test)
      if (s.kind === 'cone') {
        // 丸い縁の、いちばん深い点（なめらかに転がるため）
        t4.copy(n).addScaledVector(up, -n.dot(up))
        const k = t4.length()
        if (k > 0.05) {
          t4.divideScalar(-k)
          for (const [r, y] of ringsOf(s)) test(new Vector3().copy(b.pos).addScaledVector(up, y).addScaledVector(t4, r))
        }
      }
      // 町の角が、物の面に食い込む場合。破片は小さいので、出っ張りの点だけで足りる
      if (s.kind === 'hull') continue
      for (const [p, q] of [
        [f.a, f.b],
        [f.b, f.c],
        [f.c, f.a],
      ]) {
        if (Math.min(p.y, q.y) > brink) continue
        let best = -0.0004,
          bp: Vector3 | null = null
        const bn = new Vector3(),
          e = new Vector3().subVectors(q, p),
          L2 = e.lengthSq(),
          m = t3.subVectors(b.pos, p).dot(e) / L2,
          half = b.reach / Math.sqrt(L2)
        for (let i = -3; i <= 3; i++) {
          const u = Math.min(1, Math.max(0, m + (half * i) / 3.2)),
            x = new Vector3().copy(p).addScaledVector(e, u),
            g = new Vector3(),
            d = b.distance(x, g)
          if (d < best) {
            best = d
            bp = x
            bn.copy(g)
          }
        }
        if (bp && bn.dot(n) < -0.2) make(bp, bn.clone().negate(), -best, f.tag)
      }
    }
    if (s.kind === 'ball') for (const r of this.rims) this.rim(b, s.r, r, make)
    // 多すぎる接触は、深いものから残す
    return out.length > 14 ? out.sort((a, c) => c.depth - a.depth).slice(0, 14) : out
  }

  /** かごの縁。中の物は外へ、外の物は中へ、縁より低い間は通れない。 */
  private rim(b: Body, r: number, q: Rim, make: (p: Vector3, n: Vector3, depth: number, tag: Tag) => void): void {
    if (b.pos.y > q.top || b.pos.y < q.bottom) return
    const dx = b.pos.x - q.x,
      dz = b.pos.z - q.z,
      u = (dx * q.cos - dz * q.sin) / q.rx,
      v = (dx * q.sin + dz * q.cos) / q.rz,
      e = Math.hypot(u, v),
      m = r / Math.min(q.rx, q.rz)
    if (e < 1e-3 || Math.abs(e - 1) > m) return
    // だ円の縁に直角な向き。中にいれば内向き
    const s = e < 1 ? -1 : 1,
      a = (u / q.rx) * s,
      c = (v / q.rz) * s,
      n = new Vector3(a * q.cos + c * q.sin, 0, c * q.cos - a * q.sin).normalize()
    make(b.pos.clone().addScaledVector(n, -r), n, (m - Math.abs(e - 1)) * Math.min(q.rx, q.rz), 'wood')
  }

  private pairs(live: Body[], contacts: { b: Body; c: Contact }[]): void {
    const n = new Vector3()
    for (const a of live)
      for (const o of this.bodies) {
        if (o === a || (!o.asleep && this.bodies.indexOf(o) < this.bodies.indexOf(a))) continue
        // 破片どうしは重なってよい。数が多く、調べても見た目が変わらない
        if (a.shape.kind === 'hull' && o.shape.kind === 'hull') continue
        if (t4.subVectors(a.pos, o.pos).lengthSq() > (a.reach + o.reach) ** 2) continue
        const hit = (x: Body, y: Body, flip: boolean) => {
          // x の点が y の中にあるか
          const probe = x.shape.kind === 'ball' ? [x.pos.clone()] : x.pts.map((v) => v.clone().applyQuaternion(x.rot).add(x.pos)),
            grow = x.shape.kind === 'ball' ? x.shape.r : 0
          for (const p of probe) {
            const d = y.distance(p, n) - grow
            if (d > 0) continue
            const at = p.clone().addScaledVector(n, -grow),
              nn = flip ? n.clone().negate() : n.clone()
            // 物どうしは、硬い面に当たったのと同じ
            a.leaning = o.leaning = true
            contacts.push({
              b: a,
              c: {
                p: at,
                n: nn,
                depth: Math.min(-d, 0.02),
                other: o,
                tag: 'concrete',
                jn: 0,
                jt: new Vector3(),
                bias: 0,
                ra: new Vector3(),
                rb: new Vector3(),
                kn: 0,
              },
            })
            if (o.asleep && a.vel.lengthSq() > 0.02) o.wake()
          }
        }
        hit(a, o, false)
        hit(o, a, true)
      }
  }

  private prepare(b: Body, c: Contact, dt: number): void {
    c.ra.subVectors(c.p, b.pos)
    const o = c.other && !c.other.asleep ? c.other : null
    c.kn = b.im + t4.crossVectors(b.turn(t3.crossVectors(c.ra, c.n), t4), c.ra).dot(c.n)
    const v = b.at(c.ra, t1).clone()
    if (o) {
      c.rb.subVectors(c.p, o.pos)
      c.kn += o.im + t4.crossVectors(o.turn(t3.crossVectors(c.rb, c.n), t4), c.rb).dot(c.n)
      v.sub(o.at(c.rb, t3))
    }
    const vn = v.dot(c.n)
    // 触れただけの点は、面に届くまでは止めない
    c.bias = c.depth < 0 ? c.depth / dt : Math.min(PUSH_OUT, (0.18 / dt) * Math.max(0, c.depth - 0.0008))
    if (vn < -0.35) {
      c.bias = Math.max(c.bias, -vn * (o ? Math.min(b.stuff.bounce, o.stuff.bounce) : b.stuff.bounce * GROUND[c.tag].bounce))
      if (c.depth > -0.0005) this.note(b, -vn, c)
    }
  }

  private note(b: Body, speed: number, c: Contact): void {
    const old = this.impacts.find((i) => i.body === b)
    if (!old) this.impacts.push({ body: b, speed, tag: c.tag, point: c.p.clone() })
    else if (speed > old.speed) {
      old.speed = speed
      old.tag = c.tag
      old.point.copy(c.p)
    }
  }

  private solve(b: Body, c: Contact): void {
    const o = c.other && !c.other.asleep ? c.other : null,
      v = b.at(c.ra, new Vector3())
    if (o) v.sub(o.at(c.rb, t3))
    const vn = v.dot(c.n),
      old = c.jn
    c.jn = Math.max(0, old + (c.bias - vn) / c.kn)
    this.apply(
      b,
      o,
      c,
      t4
        .copy(c.n)
        .multiplyScalar(c.jn - old)
        .clone(),
    )
    b.at(c.ra, v)
    if (o) v.sub(o.at(c.rb, t3))
    v.addScaledVector(c.n, -v.dot(c.n))
    const slip = v.length()
    if (slip < 1e-5) return
    const dir = v.divideScalar(slip),
      kt =
        b.im +
        t4.crossVectors(b.turn(t3.crossVectors(c.ra, dir), t4), c.ra).dot(dir) +
        (o ? o.im + t4.crossVectors(o.turn(t3.crossVectors(c.rb, dir), t4), c.rb).dot(dir) : 0)
    const was = c.jt.clone(),
      lim = b.stuff.friction * c.jn
    c.jt.addScaledVector(dir, -slip / kt)
    if (c.jt.length() > lim) c.jt.setLength(lim)
    this.apply(b, o, c, was.negate().add(c.jt))
  }

  private apply(b: Body, o: Body | null, c: Contact, j: Vector3): void {
    b.vel.addScaledVector(j, b.im)
    b.ang.add(b.turn(t3.crossVectors(c.ra, j), t4))
    if (o) {
      o.vel.addScaledVector(j, -o.im)
      o.ang.sub(o.turn(t3.crossVectors(c.rb, j), t4))
    }
  }

  /** 猫に押される。下敷きにはせず、横へ逃がす。 */
  private pushed(b: Body, pushers: Pusher[], dt: number): void {
    const n = new Vector3()
    for (const p of pushers) {
      if (t4.subVectors(b.pos, p.c).lengthSq() > (b.reach + p.r) ** 2) continue
      const d = b.distance(p.c, n) - p.r
      if (d > 0) continue
      const at = p.c.clone().addScaledVector(n, -p.r),
        dir = n.clone().negate()
      if (Math.abs(dir.y) > 0.45) {
        dir.set(b.pos.x - p.c.x, 0, b.pos.z - p.c.z)
        if (dir.lengthSq() < 1e-6) dir.set(1, 0, 0)
        dir.normalize().setY(0.05).normalize()
      }
      const ra = at.sub(b.pos),
        rel = b.at(ra, new Vector3()).sub(p.v).dot(dir),
        want = Math.min(0.6, -d * 12)
      this.shoves.set(b, Math.max(this.shoves.get(b) ?? 0, -rel))
      if (rel < want) {
        // 1 コマに渡せる勢いは、猫 1 匹の体重で決まる。体をいくつもの球で表しているので、合計で抑える
        const k = b.im + t4.crossVectors(b.turn(t3.crossVectors(ra, dir), t4), ra).dot(dir) + 1 / p.mass,
          most = (1.2 * Math.max(0.5, this.shoves.get(b)!) * p.mass) / (p.mass * b.im + 1),
          done = this.given.get(b) ?? 0,
          j = Math.min((want - rel) / k, most - done)
        if (j > 0) {
          this.given.set(b, done + j)
          b.push(dir.multiplyScalar(j), ra.add(b.pos))
        }
      }
      if (-d > 0.03) b.pos.addScaledVector(dir.normalize(), Math.min(-d - 0.03, 0.4 * dt))
    }
  }
}

function inside(p: Vector3, f: Face): boolean {
  const s = (a: Vector3, b: Vector3) =>
      (b.x - a.x) * ((p.y - a.y) * f.n.z - (p.z - a.z) * f.n.y) +
      (b.y - a.y) * ((p.z - a.z) * f.n.x - (p.x - a.x) * f.n.z) +
      (b.z - a.z) * ((p.x - a.x) * f.n.y - (p.y - a.y) * f.n.x),
    e = 1e-6
  const u = s(f.a, f.b),
    v = s(f.b, f.c),
    w = s(f.c, f.a)
  return (u >= -e && v >= -e && w >= -e) || (u <= e && v <= e && w <= e)
}
