import { fold, type FarTeller, type Net, type Teller } from '../../src/props/mesh.ts'

/** 丸める前の網。位置は m、絵の座標は 0〜1、index は 3 つで 1 枚。 */
export interface Mesh {
  pos: ArrayLike<number>
  nor: ArrayLike<number>
  uv: ArrayLike<number>
  index: ArrayLike<number>
}
/** 細かさ。step は位置の刻み（m）、bits は絵の座標の桁、oct は向きの細かさ（八面体に開いた座標の、半分の目盛りの数）。 */
export interface Fine {
  step: number
  bits: number
  oct: number
}
/** 辺の番号。2 つの点から決まる。 */
const edge = (a: number, b: number) => a * 0x200000 + b

/** 三角形を順に渡していく係の、近くの形と遠くの形に共通の部分。points と corners は、三角形の角ごとの番号。 */
class Faces {
  /** 向きの付いた辺を持つ三角形の、角の番号。 */
  private readonly edges = new Map<number, number[]>()
  protected readonly done: Uint8Array
  /** いまの三角形の、角の番号。 */
  protected now: number[] = []
  readonly points: ArrayLike<number>
  constructor(points: ArrayLike<number>) {
    this.points = points
    this.done = new Uint8Array(points.length / 3)
    for (let i = 0; i < points.length; i++) {
      const key = edge(points[i], points[i - (i % 3) + ((i + 1) % 3)]),
        l = this.edges.get(key)
      if (l) l.push(i)
      else this.edges.set(key, [i])
    }
  }
  protected go(i: number): void {
    const t = i - (i % 3)
    this.done[t / 3] = 1
    this.now = [0, 1, 2].map((k) => t + ((i + k) % 3))
  }
  protected along(a: number, b: number): boolean {
    const i = this.edges.get(edge(a, b))?.find((i) => !this.done[Math.floor(i / 3)])
    if (i !== undefined) this.go(i)
    return i !== undefined
  }
}

/** 近くの形を書く係。位置・向き・絵の座標を丸め、同じになった点と角をまとめ、つぶれた三角形と重なった三角形を除く。 */
export class NearTeller extends Faces implements Teller {
  readonly head: [number, number, number, number, number]
  private readonly spots: number[]
  private readonly looks: number[][]
  private readonly corners: number[]
  /** 元の番号 → 読む側での番号と、その逆。 */
  private readonly metPoint: Int32Array
  private readonly metCorner: Int32Array
  private readonly order: number[] = []
  private next = 0

  constructor({ pos, nor, uv, index }: Mesh, { step, bits, oct }: Fine) {
    const spots: number[] = [],
      looks: number[][] = [],
      byPlace = new Map<string, number>(),
      byLook = new Map<string, number>(),
      homes: number[] = [],
      n = pos.length / 3,
      at = new Int32Array(n)
    for (let i = 0; i < n; i++) {
      const p = [0, 1, 2].map((k) => Math.round(pos[i * 3 + k] / step)),
        turn = new Int32Array(2)
      fold(nor[i * 3], nor[i * 3 + 1], nor[i * 3 + 2], oct, turn, 0)
      const look = [...turn, ...[0, 1].map((k) => Math.round(uv[i * 2 + k] * 2 ** bits))]
      let a = byPlace.get(p.join())
      if (a === undefined) {
        byPlace.set(p.join(), (a = byPlace.size))
        spots.push(...p)
      }
      const key = `${a} ${look}`
      let w = byLook.get(key)
      if (w === undefined) {
        byLook.set(key, (w = byLook.size))
        looks.push(look)
        homes.push(a)
      }
      at[i] = w
    }
    const points: number[] = [],
      corners: number[] = [],
      seen = new Set<string>()
    for (let t = 0; t < index.length; t += 3) {
      const w = [0, 1, 2].map((k) => at[index[t + k]]),
        p = w.map((i) => homes[i]),
        first = p.indexOf(Math.min(...p)),
        key = [0, 1, 2].map((k) => p[(first + k) % 3]).join()
      // 元の素材には、同じ三角形が 2 枚重なっている所がある（ジャカランダの幹は全部）
      if (new Set(p).size < 3 || seen.has(key)) continue
      seen.add(key)
      points.push(...p)
      corners.push(...w)
    }
    super(points)
    this.spots = spots
    this.looks = looks
    this.corners = corners
    this.metPoint = new Int32Array(spots.length / 3).fill(-1)
    this.metCorner = new Int32Array(looks.length).fill(-1)
    this.head = [Math.round(step * 1e5), bits, oct, points.length / 3, new Set(corners).size]
  }
  start(): void {
    while (this.done[this.next]) this.next++
    this.go(this.next * 3)
  }
  across(b: number, a: number): boolean {
    return this.along(this.back[b], this.back[a])
  }
  private readonly back: number[] = []
  point(k: number): number {
    return this.metPoint[this.points[this.now[k]]]
  }
  corner(k: number): number {
    return this.metCorner[this.corners[this.now[k]]]
  }
  meet(k: number, point: number): void {
    const p = this.points[this.now[k]]
    this.metPoint[p] = point
    this.back[point] = p
  }
  born(k: number, corner: number): void {
    const w = this.corners[this.now[k]]
    this.metCorner[w] = corner
    this.order[corner] = w
  }
  place(k: number): number[] {
    const p = this.points[this.now[k]] * 3
    return this.spots.slice(p, p + 3)
  }
  turn(corner: number): number[] {
    return this.looks[this.order[corner]]
  }
  paint(corner: number): number[] {
    return this.looks[this.order[corner]].slice(2)
  }
}

/** 遠くの形を書く係。index は、近くの形の角（読む側での番号）で書いた三角形。 */
export class ThinTeller extends Faces implements FarTeller {
  readonly faces: number
  private readonly corners: number[]
  private readonly met: Uint8Array
  /** 点ごとの、それを使う三角形の角。 */
  private readonly users = new Map<number, number[]>()
  private readonly wait: number[]
  private next = 0

  constructor(net: Net, index: ArrayLike<number>) {
    const corners: number[] = [],
      seen = new Set<string>()
    for (let t = 0; t < index.length; t += 3) {
      const w = [index[t], index[t + 1], index[t + 2]],
        p = w.map((i) => net.home[i]),
        key = [...p].sort((a, b) => a - b).join()
      // つぶれた三角形と、同じ所に重なる三角形は送らない
      if (new Set(p).size < 3 || seen.has(key)) continue
      seen.add(key)
      corners.push(...w)
    }
    super(corners.map((w) => net.home[w]))
    this.corners = corners
    this.faces = corners.length / 3
    this.met = new Uint8Array(net.spots.length / 3)
    for (let i = 0; i < corners.length; i++) {
      const p = this.points[i],
        l = this.users.get(p)
      if (l) l.push(i)
      else this.users.set(p, [i])
    }
    this.wait = [...this.users.keys()].sort((a, b) => a - b)
  }
  used(point: number): boolean {
    return this.users.has(point)
  }
  /** まだ出ていない、番号のいちばん小さい点から始める。すべて出ていれば、残りの三角形をどれでも。 */
  start(): void {
    while (this.wait.length && this.met[this.wait[0]]) this.wait.shift()
    if (this.wait.length) return this.go(this.users.get(this.wait[0])!.find((i) => !this.done[Math.floor(i / 3)])!)
    while (this.done[this.next]) this.next++
    this.go(this.next * 3)
  }
  across(b: number, a: number): boolean {
    return this.along(b, a)
  }
  target(k: number): number {
    return this.points[this.now[k]]
  }
  point(k: number): number {
    const p = this.target(k)
    return this.met[p] ? p : -1
  }
  corner(k: number): number {
    return this.corners[this.now[k]]
  }
  meet(_k: number, point: number): void {
    this.met[point] = 1
  }
}
