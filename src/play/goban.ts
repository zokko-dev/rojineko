import { Quaternion, Vector3 } from 'three'
import type { Collider } from '../core/collider'
import type { WorldInfo } from '../render/assets'
import { Body, type Physics } from './body'
import type { Tread } from './crops'
import { Mend } from './mend'

/** 盤の半分の大きさ（m）。横・厚み・縦。 */
export const BOARD = { x: 0.212, y: 0.016, z: 0.227 }
/** 碁笥の、底と口の半径と、高さの半分（m）。 */
export const BOWL = { r0: 0.044, r1: 0.056, h: 0.036 }
/** 碁石の半径と、厚みの半分（m）。 */
export const STONE = { r: 0.0111, h: 0.0044 }
/** 線の間隔（m）。横はやや狭い。 */
export const LINE = { x: 0.0212, z: 0.0228 }

/** 打ちかけの盤面。隅から始まり、右上で競り合いになっている。[列, 段] で、黒と白が交互。 */
const MOVES: [number, number][] = [
  [15, 3], [3, 15], [16, 15], [3, 3], [13, 16], [5, 2], [2, 9], [16, 5], [13, 3], [16, 9],
  [14, 5], [15, 6], [14, 6], [15, 7], [14, 8], [16, 3], [16, 2], [17, 3], [15, 4], [16, 4],
  [17, 2], [14, 9], [13, 8], [13, 9], [12, 9], [12, 10], [11, 9], [2, 12], [3, 6], [5, 16],
  [9, 16], [2, 5], [2, 6], [15, 12], [10, 3],
] // prettier-ignore
/** 碁笥の中で、上に見えている石の数。 */
const HEAP = 15

export interface Pebble {
  readonly black: boolean
  /** 乗っている盤か碁笥と、その上での位置と向き。こぼれたら null。 */
  host: Body | null
  readonly seat: Vector3
  readonly lay: Quaternion
  readonly pos: Vector3
  readonly vel: Vector3
  readonly rot: Quaternion
  still: boolean
}
const G = 9.81,
  UP = new Vector3(0, 1, 0)
const a = new Vector3(),
  b = new Vector3(),
  q = new Quaternion()
const upright = (o: Body): number => a.copy(UP).applyQuaternion(o.rot).y

/**
 * 縁台に置いた、打ちかけの碁盤。はたくと石が散り、盤を押すとずれ、傾けたり落としたりすると、じゃらっとこぼれる。
 * 盤と碁笥だけを物理の体にし、石は軽い点として動かす。描画には触れない。
 */
export class Goban {
  readonly board: Body
  readonly bowls: Body[]
  readonly stones: Pebble[] = []
  /** 石が面に当たった所と速さ。音に使う。 */
  readonly clicks: { at: Vector3; speed: number }[] = []
  /** 並びか位置が変わった。描く側が、送り終えたら false に戻す。 */
  dirty = true
  private readonly home: { body: Body; pos: Vector3; rot: Quaternion }[]
  private readonly mend = new Mend()
  private touched = false

  constructor(
    world: Physics,
    private readonly col: Collider,
    def: WorldInfo['loose']['goban'][number],
    private readonly random: () => number,
  ) {
    const turn = Math.atan2(def.d[0], def.d[2]),
      at = new Vector3(...def.p).setY(def.p[1] + 0.9),
      put = (o: Body, x: number, z: number, yaw: number) => {
        world.rest(o, a.set(x, 0, z).applyAxisAngle(UP, turn).add(at).clone(), turn + yaw)
        return world.add(o)
      }
    this.board = put(
      new Body({ kind: 'box', ...BOARD }, { mass: 2.6, friction: 0.55, bounce: 0.06, roll: 3, tag: 'goban', lift: 0.25 }),
      0,
      0,
      0.03,
    )
    this.bowls = [1, -1].map((s) =>
      put(new Body({ kind: 'cone', ...BOWL }, { mass: 0.45, friction: 0.5, bounce: 0.1, roll: 1.2, tag: 'bowl' }), 0.09 * s, 0.32 * s, s),
    )
    this.home = [this.board, ...this.bowls].map((body) => ({ body, pos: body.pos.clone(), rot: body.rot.clone() }))
    const add = (black: boolean, host: Body, seat: Vector3, lay = new Quaternion()) =>
      this.stones.push({ black, host, seat, lay, pos: new Vector3(), vel: new Vector3(), rot: new Quaternion(), still: true })
    MOVES.forEach(([c, r], i) => {
      // 手で打った石は、線の交わる所から少しずれる
      const seat = new Vector3((c - 9) * LINE.x + this.span(0.0012), BOARD.y + STONE.h, (r - 9) * LINE.z + this.span(0.0012))
      add(i % 2 === 0, this.board, seat)
    })
    this.bowls.forEach((bowl, s) => {
      for (let i = 0; i < HEAP; i++) {
        const f = i * 2.4,
          r = 0.0088 * Math.sqrt(i)
        add(
          s === 0,
          bowl,
          new Vector3(Math.cos(f) * r, BOWL.h * 0.62 + this.span(0.0022) - r * 0.12, Math.sin(f) * r),
          new Quaternion().setFromAxisAngle(b.set(Math.sin(f), 0, Math.cos(f)).normalize().clone(), this.span(0.35)),
        )
      }
    })
    for (const s of this.stones) this.carry(s)
  }

  private span(w: number): number {
    return (this.random() - 0.5) * 2 * w
  }

  /** 盤や碁笥と一緒に動く。 */
  private carry(s: Pebble): void {
    const h = s.host!
    s.pos.copy(s.seat).applyQuaternion(h.rot).add(h.pos)
    s.rot.copy(h.rot).multiply(s.lay)
  }

  /** 石を、乗っている所から離す。 */
  private free(s: Pebble, v: Vector3): void {
    s.host = null
    s.vel.copy(v)
    s.still = false
    this.touched = this.dirty = true
  }

  /** 前足ではたく。at から dir へ reach だけ伸ばした先の石が散る。当たったら true。 */
  swat(at: Vector3, dir: Vector3, reach: number): boolean {
    const v = new Vector3()
    let hit = false
    for (const s of this.stones) {
      const t = Math.min(reach, Math.max(0, b.subVectors(s.pos, at).dot(dir))),
        d = b.addScaledVector(dir, -t).length()
      // 前足に払われた石が、まわりの石もはじく
      if (d > 0.1 || (s.host && this.bowls.includes(s.host))) continue
      const k = d < 0.055 ? 1 : 0.45
      v.set(dir.x * 1.9 + this.span(0.7), 0.5 + 0.9 * this.random(), dir.z * 1.9 + this.span(0.7)).multiplyScalar(k)
      this.free(s, v)
      hit = true
    }
    return hit
  }

  update(dt: number, tread: Tread, lost: (p: Vector3, mend: Mend) => boolean): void {
    this.clicks.length = 0
    const v = new Vector3()
    for (const o of [this.board, ...this.bowls]) {
      // 盤の上へ跳び乗られた
      const stomp =
        o === this.board &&
        tread.fall > 1.2 &&
        Math.abs(tread.pos.y - o.pos.y) < 0.15 &&
        Math.hypot(tread.pos.x - o.pos.x, tread.pos.z - o.pos.z) < 0.3
      if (o.asleep && !stomp) continue
      this.dirty = this.touched = true
      const tip = upright(o) < (o === this.board ? 0.985 : 0.72),
        jolt = o === this.board && (o.vel.length() > 0.75 || stomp)
      for (const s of this.stones) {
        if (s.host !== o) continue
        this.carry(s)
        if (!tip && !jolt) continue
        o.at(b.subVectors(s.pos, o.pos), v).add(a.set(this.span(0.35), 0.15 + (stomp ? 0.9 : 0.35) * this.random(), this.span(0.35)))
        this.free(s, v)
      }
    }
    for (const s of this.stones) if (!s.still) this.fall(s, dt)
    if (this.touched && lost(this.board.pos, this.mend)) this.reset()
  }

  /** こぼれた石 1 つの動き。面で跳ね、滑って、平らに寝る。 */
  private fall(s: Pebble, dt: number): void {
    this.dirty = true
    s.vel.y -= G * dt
    const step = b.copy(s.vel).multiplyScalar(dt),
      L = step.length()
    let hit: { normal: Vector3; point: Vector3 } | null =
      L > 1e-6 ? this.col.raycast(s.pos, a.copy(step).divideScalar(L), L + STONE.h) : null
    // まだ平らな盤の上へ落ちれば、そこで止まる
    const o = this.board
    if (!hit && s.vel.y < 0 && upright(o) > 0.985) {
      a.copy(s.pos).add(step).sub(o.pos).applyQuaternion(q.copy(o.rot).conjugate())
      if (Math.abs(a.x) < BOARD.x && Math.abs(a.z) < BOARD.z && a.y < BOARD.y + STONE.h && a.y > -BOARD.y)
        hit = { normal: UP.clone(), point: s.pos.clone().setY(o.pos.y + BOARD.y) }
    }
    if (!hit) {
      s.pos.add(step)
      const spin = Math.min(30, s.vel.length() * 14)
      s.rot.premultiply(q.setFromAxisAngle(a.set(s.vel.z, 0.4, -s.vel.x).normalize(), spin * dt)).normalize()
      if (s.pos.y < 0) s.pos.setY(STONE.h)
      return
    }
    const n = hit.normal,
      into = -s.vel.dot(n)
    if (into > 0.35) this.clicks.push({ at: s.pos.clone(), speed: into })
    s.pos.copy(hit.point).addScaledVector(n, STONE.h + 0.0002)
    // 跳ね返りは、石らしく硬い。横へは少しずつ滑って止まる
    s.vel.addScaledVector(n, into * (into > 0.3 ? 1.38 : 1)).multiplyScalar(into > 0.3 ? 0.82 : Math.exp(-7 * dt))
    // 面に沿って寝る
    a.copy(UP).applyQuaternion(s.rot)
    if (a.dot(n) < 0) a.negate()
    s.rot.premultiply(q.setFromUnitVectors(a, b.copy(a).lerp(n, 0.35).normalize())).normalize()
    if (n.y > 0.7 && s.vel.length() < 0.07 && a.dot(n) > 0.97) {
      s.still = true
      s.rot.premultiply(q.setFromUnitVectors(a.copy(UP).applyQuaternion(s.rot).y < 0 ? a.negate() : a, n)).normalize()
      s.vel.set(0, 0, 0)
    }
  }

  /** 並べ直す。 */
  private reset(): void {
    this.touched = false
    for (const { body, pos, rot } of this.home) {
      body.pos.copy(pos)
      body.rot.copy(rot)
      body.sleep()
    }
    const hosts = [...MOVES.map(() => this.board), ...this.bowls.flatMap((o) => Array.from({ length: HEAP }, () => o))]
    this.stones.forEach((s, i) => {
      s.host = hosts[i]
      s.still = true
      s.vel.set(0, 0, 0)
      this.carry(s)
    })
    this.dirty = true
  }
}
