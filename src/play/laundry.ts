import { Vector3 } from 'three'
import type { Collider } from '../core/collider'
import { Cloth, type Ball } from './cloth'
import type { Fold } from './folds'
import { Heap } from './heap'
import { Mend } from './mend'

export interface WashDef {
  p: [number, number, number]
  d: [number, number, number]
  size: [number, number]
  color: [number, number, number]
  waves: number[]
}
/** 音のための出来事。flap ははためいた、drag は外れて垂れた、fall は落ちた。power は 0〜1。 */
export interface WashEvent {
  type: 'flap' | 'drag' | 'fall'
  piece: Piece
  at: Vector3
  power: number
}

/** 同時に計算する布の枚数。超えたら、古い物をその形で止める。 */
const BUSY = 2
/** 落ちてきた布の、床からの高さの平均がこれより低くなったら、丸まった形へ移し始める（m）。 */
const LANDING = 0.17
/** 洗濯ばさみの間隔（m）。 */
const PEG = 0.34
const v1 = new Vector3(),
  v2 = new Vector3()

/** 洗濯物 1 枚。 */
export class Piece {
  readonly top: Vector3
  readonly along: Vector3
  /** 布の面に垂直な向き。 */
  readonly side: Vector3
  readonly width: number
  readonly height: number
  /** 触られてから、床に落ちるまでの布。触られるまでは null。 */
  cloth: Cloth | null = null
  /** 床に落ちて丸まった布。落ちるまでは null。 */
  heap: Heap | null = null
  /** 残っている洗濯ばさみの位置（0〜1）。 */
  pegs: number[] = []
  /** はたかれた回数。 */
  hits = 0
  readonly mend = new Mend()

  constructor(readonly def: WashDef) {
    this.top = new Vector3(...def.p)
    this.along = new Vector3(...def.d).normalize()
    this.side = new Vector3().crossVectors(this.along, new Vector3(0, 1, 0))
    ;[this.width, this.height] = def.size
    this.pegs = this.all()
  }
  private all(): number[] {
    const n = Math.max(1, Math.round(this.width / PEG))
    return Array.from({ length: n + 1 }, (_, i) => i / n)
  }

  /** 触られていないときの、点の位置。pipeline の cloth() と同じ波形。 */
  rest(u: number, v: number, out: Vector3): Vector3 {
    const [a, b, c] = this.def.waves,
      q = 0.03 * v * (Math.sin(u * 9 + a) + 0.6 * Math.sin(u * 17 + b + v * 2)) + 0.012 * Math.sin(u * 30 + c) * (1 - v * 0.4)
    return out
      .copy(this.top)
      .addScaledVector(this.along, u * this.width)
      .addScaledVector(this.side, q)
      .setY(this.top.y - v * this.height)
  }

  /** 線分 a→b が、干してある布に当たる所（u, v）。当たらなければ null。 */
  cross(a: Vector3, b: Vector3, slack: number): [u: number, v: number] | null {
    for (let i = 0; i <= 8; i++) {
      v1.lerpVectors(a, b, i / 8).sub(this.top)
      const u = v1.dot(this.along) / this.width,
        v = -v1.y / this.height
      if (Math.abs(v1.dot(this.side)) < slack && u > -0.04 && u < 1.04 && v > 0 && v < 1.06) return [u, v]
    }
    return null
  }

  /** 触られてからの布。落ちる前なら Cloth、落ちた後なら Heap。 */
  get body(): Cloth | Heap | null {
    return this.heap ?? this.cloth
  }

  reset(): void {
    this.cloth = this.heap = null
    this.pegs = this.all()
    this.hits = 0
  }
}

/** 干してある洗濯物。はたくとはためき、続けると片側から外れて垂れ、落ちて丸まる。描画には触れない。 */
export class Laundry {
  readonly list: Piece[]
  readonly events: WashEvent[] = []
  /** 計算している布。新しい順。 */
  private live: Piece[] = []
  /** 丸まった布の形。読み込むまでは空で、落ちた布は平たいまま。 */
  folds: Fold[] = []

  constructor(
    private readonly col: Collider,
    defs: WashDef[],
  ) {
    this.list = defs.map((d) => new Piece(d))
  }

  /** 触られた布を、計算する布に替える。 */
  private take(p: Piece): Cloth | Heap {
    if (!p.cloth) {
      p.cloth = new Cloth(p.width, p.height, (u, v, out) => p.rest(u, v, out), this.level)
      for (const u of p.pegs) p.cloth.pin(u)
    }
    this.live = [p, ...this.live.filter((q) => q !== p)].slice(0, BUSY)
    const body = p.heap ?? p.cloth
    body.wake()
    return body
  }
  /** その場所の、床の高さ。 */
  private readonly level = (x: number, y: number, z: number): number =>
    this.col.raycast(v1.set(x, y + 0.12, z), v2.set(0, -1, 0), 8)?.point.y ?? 0

  /** 前足ではたく。at から dir へ reach だけ伸ばす。当たったら true。 */
  swat(at: Vector3, dir: Vector3, reach: number): boolean {
    const end = at.clone().addScaledVector(dir, reach)
    let hit = false
    for (const p of this.list) {
      const c = p.body,
        near = v2.set(p.top.x, at.y, p.top.z).addScaledVector(p.along, p.width / 2)
      if (!c && near.distanceTo(at) > p.width / 2 + 0.6) continue
      if (c && p.hits > 0 && c.distance(end) > 0.17 && c.distance(at.clone().lerp(end, 0.5)) > 0.17) continue
      const spot = c ? null : p.cross(at, end, 0.1)
      if (!c && !spot) continue
      this.hit(p, end, dir, spot?.[0] ?? this.across(p, end))
      hit = true
    }
    return hit
  }

  /** 幅の向きの、どのあたりか（0〜1）。 */
  private across(p: Piece, at: Vector3): number {
    return Math.min(1, Math.max(0, v1.subVectors(at, p.top).dot(p.along) / p.width))
  }

  private hit(p: Piece, at: Vector3, dir: Vector3, u: number): void {
    const c = this.take(p)
    p.hits++
    if (c instanceof Heap) {
      c.swat(at, dir)
      this.events.push({ type: 'flap', piece: p, at: at.clone(), power: 0.4 })
      return
    }
    c.flick(at, 0.3, new Vector3(dir.x * 3.6, 0.9, dir.z * 3.6))
    // 2 回目からは爪が掛かり、近い側の洗濯ばさみから順に外れる
    const lose = p.hits < 2 ? 0 : p.hits === 2 ? Math.ceil(p.pegs.length / 2) : p.pegs.length - (p.hits === 3 && p.width > 1 ? 1 : 0)
    p.pegs.sort((a, b) => Math.abs(b - u) - Math.abs(a - u))
    for (let i = 0; i < lose; i++) c.release(p.pegs.pop()!)
    // 爪で引っぱられた所は、下へ持っていかれる
    if (lose) c.flick(at, 0.25, new Vector3(0, -3, 0))
    this.events.push({ type: !lose ? 'flap' : p.pegs.length ? 'drag' : 'fall', piece: p, at: at.clone(), power: lose ? 0.8 : 0.6 })
  }

  update(dt: number, balls: Ball[], speed: number, lost: (p: Vector3, mend: Mend) => boolean): void {
    this.events.length = 0
    const body = balls[0]
    for (const p of this.list) {
      const c = p.body
      if (!body) break
      if (!c) {
        // 跳んだ猫が、干してある布に突っ込む
        if (
          speed > 1 &&
          v2
            .copy(p.top)
            .addScaledVector(p.along, p.width / 2)
            .distanceTo(body.c) <
            p.width / 2 + p.height
        )
          for (const b of balls) {
            const at = p.cross(b.c, b.c, b.r)
            if (!at) continue
            this.take(p)
            if (speed > 3) this.hit(p, b.c.clone(), b.v.clone().normalize(), at[0])
            break
          }
        continue
      }
      // 落ちた布の上を通ると、つぶれて、しわが寄る
      if (c.asleep && speed > 0.05 && c.distance(v1.copy(body.c).setY(body.c.y - 0.1)) < 0.2) this.take(p)
      if (p.pegs.length === this.full(p) && c.asleep) {
        // はためいただけで、もとの形に落ち着いた
        p.reset()
        continue
      }
      if (p.pegs.length < this.full(p) && lost(p.top, p.mend)) p.reset()
    }
    this.live = this.live.filter((p) => p.body && !p.body.asleep)
    for (const p of this.live) {
      p.body!.step(dt, balls)
      if (p.heap || p.pegs.length || !this.folds.length || p.cloth!.aloft() > LANDING) continue
      p.heap = new Heap(this.folds, p.width, p.height, this.level)
      p.heap.land(p.cloth!)
    }
  }

  private full(p: Piece): number {
    return Math.max(1, Math.round(p.width / PEG)) + 1
  }

  /** 洗濯ばさみが、1 つでも外れているか。 */
  off(p: Piece): boolean {
    return p.pegs.length < this.full(p)
  }

  /** 計算している最中か。 */
  moving(p: Piece): boolean {
    return this.live.includes(p)
  }
}
