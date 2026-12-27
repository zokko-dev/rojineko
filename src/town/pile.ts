import { draws, type Head, type Value } from './table.ts'

/** 焼いた光を持つ大きな面か、光の格子で照らす細い物か。 */
export type Lit = 'L' | 'V'

/** 足りなくなるたびに、倍に伸ばす。 */
const grown = <T extends Float64Array | Float32Array | Uint32Array | Uint8Array>(a: T, need: number): T => {
  if (need <= a.length) return a
  const b = new (a.constructor as new (n: number) => T)(Math.max(a.length * 2, need))
  b.set(a as never)
  return b
}

/** 材質とまとまりが同じ、頂点と三角形の山。座標は町を作る側の向き（x 東、y 北、z 上）。 */
export class Pile {
  readonly mat: string
  readonly kind: Lit
  /** まとまりの名前。遠くで描かない細い物には、後ろに +1 か +2 が付く。 */
  readonly part: string
  /** 頂点と、三角形の角の数。 */
  points = 0
  corners = 0
  pos = new Float64Array(768)
  nor = new Float32Array(768)
  uv = new Float32Array(512)
  /** 焼いた光の、チャートの番号と、その中の位置（m）。 */
  lit = new Float32Array(0)
  /** 色むら・陰・すり減り（布では揺れやすさ）。 */
  col = new Uint8Array(768)
  tri = new Uint32Array(1024)

  constructor(mat: string, kind: Lit, part: string) {
    this.mat = mat
    this.kind = kind
    this.part = part
  }

  /** 頂点を n 個足す場所を空け、その最初の番号を返す。中身は point と light で入れる。 */
  room(n: number): number {
    const from = this.points,
      m = (this.points += n)
    this.pos = grown(this.pos, m * 3)
    this.nor = grown(this.nor, m * 3)
    this.uv = grown(this.uv, m * 2)
    this.col = grown(this.col, m * 3)
    if (this.kind === 'L') this.lit = grown(this.lit, m * 3)
    return from
  }
  point(i: number, x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number): void {
    const { pos, nor, uv } = this,
      k = i * 3
    pos[k] = x
    pos[k + 1] = y
    pos[k + 2] = z
    nor[k] = nx
    nor[k + 1] = ny
    nor[k + 2] = nz
    uv[i * 2] = u
    uv[i * 2 + 1] = v
  }
  light(i: number, chart: number, u: number, v: number): void {
    const k = i * 3
    this.lit[k] = chart
    this.lit[k + 1] = u
    this.lit[k + 2] = v
  }
  /** 三角形を足す。base は頂点の番号に足す数。flip なら裏返す。 */
  faces(list: ArrayLike<number>, base: number, flip = false): void {
    const n = list.length,
      at = this.corners,
      tri = (this.tri = grown(this.tri, at + n))
    for (let i = 0; i < n; i += 3) {
      tri[at + i] = base + list[flip ? i + 2 : i]
      tri[at + i + 1] = base + list[i + 1]
      tri[at + i + 2] = base + list[flip ? i : i + 2]
    }
    this.corners += n
  }
}

/** 当たり判定の三角形。 */
export class Solids {
  count = 0
  positions = new Float32Array(9 * 4096)
  tags = new Uint8Array(4096)

  private readonly names: string[]

  constructor(names: string[]) {
    this.names = names
  }
  /**
   * 三角形を足す。at は、点を x・y・z の順に、三角形ごとに 9 つずつ並べた物。
   * 三角関数の末尾の桁は、ブラウザーごとに違うことがある。どの機械でも同じ当たり方になるよう、1/65536 m に丸めて持つ。
   */
  add(at: ArrayLike<number>, tag: string, lift = 0): void {
    const n = at.length / 9,
      from = this.count
    this.count += n
    this.positions = grown(this.positions, this.count * 9)
    this.tags = grown(this.tags, this.count)
    this.tags.fill(this.names.indexOf(tag), from, this.count)
    for (let i = 0, k = from * 9; i < at.length; i += 3, k += 3) {
      this.positions[k] = Math.round(at[i] * 65536) / 65536
      this.positions[k + 1] = Math.round((at[i + 2] + lift) * 65536) / 65536
      this.positions[k + 2] = Math.round(-at[i + 1] * 65536) / 65536
    }
  }
}

/** 組み立てている途中の町。pipeline/kit.py の Kit のうち、部品から使う所。 */
export class Site {
  /** 使い始めた順の山。shelf は、まとまり・材質・細かさから引く表。 */
  readonly piles: Pile[] = []
  private readonly shelf = new Map<string, Map<string, Pile[]>>()
  /** 焼いた光の絵の中の長方形。3 つずつ、幅・高さ（m）・1 m あたりの画素数。 */
  readonly charts: number[] = []
  readonly solids: Solids
  /** いま作っている物のまとまりと、底上げの高さ。 */
  part = 'main'
  lift = 0
  /** 乱数と、次に引く番号。 */
  private readonly random: Float64Array
  turn = 0

  constructor(head: Head, drawn: number) {
    this.solids = new Solids(head.tags)
    this.random = draws(head.rng, drawn)
  }
  draw(): number {
    return this.random[this.turn++]
  }
  /** 直前に引いた乱数。 */
  drawn(): number {
    return this.random[this.turn - 1]
  }
  chart(w: number, h: number, dens: number): number {
    return this.charts.push(w, h, dens) / 3 - 1
  }
  /** size は見た目の太さ（m）。細い物は、遠くでは描かない組に分ける。 */
  pile(mat: string, kind: Lit, size = 9): Pile {
    const lod = kind === 'L' || this.part !== 'main' || size >= 0.062 ? 0 : size >= 0.022 ? 1 : 2,
      k = kind === 'L' ? 3 : lod
    let mats = this.shelf.get(this.part)
    if (!mats) this.shelf.set(this.part, (mats = new Map()))
    let row = mats.get(mat)
    if (!row) mats.set(mat, (row = []))
    if (!row[k]) this.piles.push((row[k] = new Pile(mat, kind, this.part + (lod ? `+${lod}` : ''))))
    return row[k]
  }
  /** from から to の前までの頂点を仕上げる。底上げして、色むら・陰・すり減りを入れる。wear が 3 つ組なら、[上の端の高さ, 下の端での値, 長さ]。 */
  finish(p: Pile, from: number, tint: number, ao: number, wear: Value | Float64Array, to = p.points): void {
    const { pos, col } = p,
      byte = (v: number) => Math.min(Math.max(v, 0), 1) * 255 + 0.5,
      t = byte(tint),
      a = byte(ao),
      hung = Array.isArray(wear),
      each = wear instanceof Float64Array,
      w = typeof wear === 'number' ? byte(wear) : 0
    for (let i = from; i < to; i++) {
      const k = i * 3
      col[k] = t
      col[k + 1] = a
      col[k + 2] = hung ? byte(wear[1] * Math.min(Math.max((wear[0] - pos[k + 2]) / wear[2], 0), 1)) : each ? byte(wear[i - from]) : w
      pos[k + 2] += this.lift
    }
  }
  collide(at: ArrayLike<number>, tag: string | null): void {
    if (tag) this.solids.add(at, tag, this.lift)
  }
}
