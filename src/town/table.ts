/**
 * 町の「組み立ての手順」（town.bin）を読む。pipeline/record.py が書いた、部品の呼び出しの表。
 * 値は列ごとに分けて並べてあり、どの列も、はじめから順に読む。読む関数の名前は、record.py の書く関数とそろえてある。
 */
export interface Head {
  /** 列の名前と長さ。中身は、見出しの後にこの順で並ぶ。3 つめの数があれば、それを単位に数えた数の列の後ろに、残りの列が続く。 */
  cols: [string, number, number?][]
  /** 長さ・管の太さ・向き・小物の当たり判定の形の刻み。 */
  q: number
  fine: number
  axis: number
  solid: number
  /** 種類の少ない値の表。 */
  names: (string | null)[]
  values: (number | number[] | null)[]
  axes: number[][]
  /** 部品の名前。order の列は、この番号で書いてある。 */
  kinds: string[]
  /** 乱数（numpy の PCG64）の、はじめの状態と足す数。drawn は引く数。 */
  rng: [string, string]
  drawn: number
  /** 材質 -> [描画の組, 色見本の番号, 模様の座標を使うか]。 */
  mats: Record<string, [string, number, number]>
  /** 当たり判定の、面の種類の名前。 */
  tags: string[]
  /** 焼いた光の絵の [幅, 高さ, チャートのまわりの余白]。 */
  atlas: [number, number, number]
  /** 丸めたために画素数が変わるチャートの、[番号, 幅の差, 高さの差]。 */
  resized: [number, number, number][]
  /** 遊べる範囲の区画。升目の角と数、一辺、上下の分け目、分け目の上に少し外れた物も上とみなす幅。 */
  cells: { x0: number; y0: number; nx: number; ny: number; d: number; split: number }
  /** その外の区画。まとまりの名前と升目の番号で、番号の小さい順。 */
  outer: [string, number][]
  /** 丸めたために境目を越えて隣の区画へ移る三角形の、[番号, 元の区画]。番号は、描く三角形の通し番号。 */
  moved: [number, number][]
  /** 瓦の面ごとの、横の間隔と、登る向きの間隔。 */
  tiles: { du: number[]; dv: number }
  /** 1 つだけ別に書き出す自転車の、置き場所・向き・材質ごとの色と粗さ・金属か・塗り替えるか。 */
  spare: { p: number[]; d: number[]; mats: Record<string, number[]> }
}

/** 列を、はじめから順に読む。 */
export class Column {
  private i = 0
  private readonly a: Int32Array
  constructor(a: Int32Array) {
    this.a = a
  }
  next(): number {
    return this.a[this.i++]
  }
  take(n: number): Int32Array {
    return this.a.subarray(this.i, (this.i += n))
  }
}
/** 部品 1 つにつき 1 回呼ぶと、次の値を返す関数。 */
export type Reader<T> = () => T

/** 手順の表。列の名前を渡すと、その列を読む関数を返す。 */
export class Table {
  readonly head: Head
  private readonly cols = new Map<string, Int32Array>()
  private readonly rows: Float64Array[]

  constructor(buf: ArrayBuffer) {
    const size = new Uint32Array(buf, 0, 1)[0]
    this.head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, size))) as Head
    let at = 4 + size
    for (const [name, n, unit] of this.head.cols) {
      const v = new Int32Array(buf, at, n)
      at += n * 4
      if (unit) {
        const rest = new Int32Array(buf, at, n)
        for (let i = 0; i < n; i++) v[i] = v[i] * unit + rest[i]
        at += n * 4
      }
      this.cols.set(name, v)
    }
    // 向きの組。3 つめがないときは、前の 2 つに直角な向き
    this.rows = this.head.axes.map((row) => {
      const v = row.map((x) => x * this.head.axis),
        [a, b, c, d, e, f] = v
      return Float64Array.from(v.length > 6 ? v : [...v, b * f - c * e, c * d - a * f, a * e - b * d])
    })
  }

  /** 列の中身。どの部品も使わなかった値の列は、ない。 */
  all(name: string): Int32Array {
    return this.cols.get(name) ?? new Int32Array(0)
  }
  col(name: string): Column {
    return new Column(this.all(name))
  }
  int(name: string): Reader<number> {
    const c = this.col(name)
    return () => c.next()
  }
  private lookup<T>(name: string, table: ArrayLike<T>): Reader<T> {
    const c = this.col(name)
    return () => table[c.next()]
  }
  name(name: string): Reader<string | null> {
    return this.lookup(name, this.head.names)
  }
  /** 数か、数の組か、なし。 */
  value(name: string): Reader<Value> {
    return this.lookup(name, this.head.values)
  }
  /** 数が 1 つだけの値。ないときは 0。 */
  number(name: string): Reader<number> {
    return this.lookup(
      name,
      this.head.values.map((v) => (typeof v === 'number' ? v : 0)),
    )
  }
  /** 3 つの向きを並べた 9 つの数。 */
  axes(name: string): Reader<Float64Array> {
    return this.lookup(name, this.rows)
  }
  metres(name: string, q = this.head.q): Reader<number> {
    const c = this.col(name)
    return () => c.next() * q
  }
  /** 位置や大きさなど、3 つ組の長さ。 */
  place(name: string): Reader<Vec> {
    const [x, y, z] = [0, 1, 2].map((a) => this.metres(name + a))
    return () => [x(), y(), z()]
  }
  /** 点の列。戻り値は、dim 個ずつの座標。はじめの点は前の列のはじめの点との差、続きは 1 つ前の点との差で書いてある。 */
  points(name: string, dim: number, q = this.head.q): Reader<Float64Array> {
    const count = this.col(`${name}.n`),
      axes = Array.from({ length: dim }, (_, a) => ({ first: this.col(`${name}.first${a}`), step: this.col(`${name}.step${a}`), last: 0 }))
    return () => {
      const n = count.next(),
        out = new Float64Array(n * dim)
      axes.forEach((c, a) => {
        let v = (c.last += c.first.next())
        out[a] = v * q
        for (let i = a + dim; i < out.length; i += dim) out[i] = (v += c.step.next()) * q
      })
      return out
    }
  }
}
export type Vec = [number, number, number]
export type Value = number | number[] | null

/** numpy の default_rng（PCG64）と同じ並びの、0〜1 の乱数。 */
export function draws([state, inc]: [string, string], n: number): Float64Array {
  const out = new Float64Array(n),
    all = (1n << 128n) - 1n,
    low = (1n << 64n) - 1n,
    add = BigInt(inc)
  let s = BigInt(state)
  for (let i = 0; i < n; i++) {
    s = (s * 0x2360ed051fc65da44385df649fccf645n + add) & all
    const x = (s >> 64n) ^ (s & low),
      r = s >> 122n
    out[i] = Number((((x >> r) | (x << (64n - r))) & low) >> 11n) / 2 ** 53
  }
  return out
}
