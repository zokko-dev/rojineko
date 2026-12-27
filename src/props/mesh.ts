/**
 * 三角形の網を、短く書く・読む。書く側と読む側で同じプログラムを使い、書く側だけが、答えを知っている係（Teller）を渡す。
 * 三角形は、すでにある辺の向こう側へ、となりづたいに 1 枚ずつ増やしていく。新しい点の位置・向き・絵の座標は、
 * まわりの三角形から見込みを立て、見込みからのずれだけを書く。滑らかにつながった形ほど、ずれが小さくなって縮む。
 * 見込みが 1 つでも食い違うと、続きが読めなくなる。計算には、どの機械でも同じ答えになる四則と平方根だけを使う。
 */
import { blend, digits, type Coder } from './coder.ts'

/** 書く側の係。k は、いま書いている三角形の角（0・1 が渡ってきた辺、2 がその向かい）。点は位置、角はそれに向きと絵の座標を加えた物。 */
export interface Teller {
  /** 刻み（1/100 mm）、絵の座標の桁、向きの細かさ、三角形の数、角の数。 */
  head: [step: number, bits: number, oct: number, faces: number, corners: number]
  /** 辺 b→a を持つ、まだ書いていない三角形へ進む。なければ false。 */
  across(b: number, a: number): boolean
  /** となりにつながらない、次の三角形へ進む。 */
  start(): void
  /** 点・角の、読む側での番号。まだ書いていなければ -1。 */
  point(k: number): number
  corner(k: number): number
  /** 点・角に、読む側での番号を付ける。 */
  meet(k: number, point: number): void
  born(k: number, corner: number): void
  /** 点の位置（刻み単位）と、角（読む側での番号）の向き・絵の座標。 */
  place(k: number): ArrayLike<number>
  turn(corner: number): ArrayLike<number>
  paint(corner: number): ArrayLike<number>
}
/** 遠くの形を書く側の係。点と角の番号は、近くの形と同じ。target は、まだ書いていない点も含めた番号、used は、その点を使うか。 */
export type FarTeller = Pick<Teller, 'across' | 'start' | 'point' | 'corner' | 'meet'> & {
  faces: number
  target(k: number): number
  used(point: number): boolean
}

/** 読み出した網。位置は刻み step（m）の何倍か、向きは八面体に開いた座標、絵の座標は 1/2^bits 単位。 */
export interface Net {
  step: number
  bits: number
  oct: number
  /** 点の位置。 */
  spots: Float64Array
  /** 角ごとの、点の番号・向き・絵の座標。 */
  home: Int32Array
  turn: Int32Array
  paint: Int32Array
  index: Uint32Array
  /** 同じ点にある、1 つ前にできた角（なければ -1）と、点ごとの、最後にできた角。 */
  prior: Int32Array
  head: Int32Array
}

const { abs, floor, max, min, sqrt } = Math

/** 向きと、八面体に開いた座標の変換。r の at 番めから書く。 */
export function fold(x: number, y: number, z: number, q: number, r: Float64Array | Int32Array, at: number): void {
  const s = abs(x) + abs(y) + abs(z) || 1
  let a = x / s,
    b = y / s
  if (z < 0) {
    const c = (1 - abs(b)) * (a >= 0 ? 1 : -1)
    b = (1 - abs(a)) * (b >= 0 ? 1 : -1)
    a = c
  }
  r[at] = floor(a * q + 0.5)
  r[at + 1] = floor(b * q + 0.5)
}
export function unfold(a: number, b: number, q: number, r: Float32Array | Float64Array, at: number): void {
  let x = a / q,
    y = b / q
  const z = 1 - abs(x) - abs(y)
  if (z < 0) {
    const c = (1 - abs(y)) * (x >= 0 ? 1 : -1)
    y = (1 - abs(x)) * (y >= 0 ? 1 : -1)
    x = c
  }
  const s = 1 / sqrt(x * x + y * y + z * z)
  r[at] = x * s
  r[at + 1] = y * s
  r[at + 2] = z * s
}

/** たどっている縁。まだ向かいの三角形がない、向きの付いた辺の集まり。 */
class Rim {
  /** 辺 a→b と、その三角形の残りの点 c。w は、それぞれの角。 */
  readonly a: Int32Array
  readonly b: Int32Array
  readonly c: Int32Array
  readonly w: Int32Array
  private readonly open: Uint8Array
  /** 点から出る辺・点へ入る辺の、つながった一覧。 */
  private readonly out: Int32Array
  private readonly in: Int32Array
  private readonly nextOut: Int32Array
  private readonly nextIn: Int32Array
  /** 点から出る、開いた辺の数。 */
  readonly doors: Uint16Array
  private readonly stack: Int32Array
  private n = 0
  private top = 0

  constructor(faces: number, points: number) {
    const edges = () => new Int32Array(faces * 3)
    this.a = edges()
    this.b = edges()
    this.c = edges()
    this.w = new Int32Array(faces * 9)
    this.open = new Uint8Array(faces * 3)
    this.out = new Int32Array(points).fill(-1)
    this.in = new Int32Array(points).fill(-1)
    this.nextOut = edges()
    this.nextIn = edges()
    this.doors = new Uint16Array(points)
    this.stack = edges()
  }
  add(a: number, b: number, c: number, wa: number, wb: number, wc: number): void {
    const g = this.n++
    this.a[g] = a
    this.b[g] = b
    this.c[g] = c
    this.w[g * 3] = wa
    this.w[g * 3 + 1] = wb
    this.w[g * 3 + 2] = wc
    this.open[g] = 1
    this.doors[a]++
    this.nextOut[g] = this.out[a]
    this.out[a] = g
    this.nextIn[g] = this.in[b]
    this.in[b] = g
    this.stack[this.top++] = g
  }
  shut(g: number): void {
    this.open[g] = 0
    this.doors[this.a[g]]--
  }
  /** いちばん新しい、開いた辺。閉じて返す。なければ -1。 */
  take(): number {
    while (this.top) {
      const g = this.stack[--this.top]
      if (!this.open[g]) continue
      this.shut(g)
      return g
    }
    return -1
  }
  /** a から出る・b へ入る、開いた辺。 */
  leaving(a: number): number {
    let g = this.out[a]
    while (g >= 0 && !this.open[g]) g = this.nextOut[g]
    return g
  }
  entering(b: number): number {
    let g = this.in[b]
    while (g >= 0 && !this.open[g]) g = this.nextIn[g]
    return g
  }
  /** 向かいの辺 a→b が開いていれば、閉じて true。 */
  meet(a: number, b: number): boolean {
    for (let g = this.out[a]; g >= 0; g = this.nextOut[g])
      if (this.open[g] && this.b[g] === b) {
        this.shut(g)
        return true
      }
    return false
  }
}

/** list の n 個の点のうち、(x, y, z) に近い順で want が何番めかを書き、その点を返す。list にない点なら -1。 */
function nearest(
  c: Coder,
  X: Float64Array,
  list: Int32Array,
  n: number,
  x: number,
  y: number,
  z: number,
  want: number,
  mix: number,
): number {
  // ** は、値の下の桁が機械によって違うことがあるので使わない。順番が変わると、続きが全部読めなくなる
  const far = (p: number) => {
    const u = X[p * 3] - x,
      v = X[p * 3 + 1] - y,
      w = X[p * 3 + 2] - z
    return u * u + v * v + w * w
  }
  let rank = 0
  if (want >= 0) {
    const d = far(want)
    for (let i = 0; i < n; i++) {
      const e = far(list[i])
      if (e < d || (e === d && list[i] < want)) rank++
    }
    if (!list.subarray(0, n).includes(want)) rank = n
  }
  rank = c.value(rank, mix)
  if (rank >= n) return -1
  // 近い順に、rank 番めまでを残す
  const kept: number[] = [],
    away: number[] = []
  for (let i = 0; i < n; i++) {
    const p = list[i],
      d = far(p)
    if (kept.length > rank && d > away[rank]) continue
    let k = kept.length
    while (k > 0 && (away[k - 1] > d || (away[k - 1] === d && kept[k - 1] > p))) k--
    kept.splice(k, 0, p)
    away.splice(k, 0, d)
    if (kept.length > rank + 1) {
      kept.pop()
      away.pop()
    }
  }
  return kept[rank]
}

/** 三角形をたどる間の、点と角の置き方。近くの形では新しく作り、遠くの形では近くの形から選ぶ。 */
interface Layer {
  X: Float64Array
  /** はじめの三角形の、新しい点。p は、先に決まった角の点。 */
  first(k: number, p: Int32Array): number
  /** 辺 a→b（向かいが o）の向こうの、新しい点。 */
  across(a: number, b: number, o: number, mode: number): number
  /** 点 p の角。beside は、辺でつながる三角形の角（なければ -1）。 */
  corner(k: number, p: number, beside: number, last: number): number
  /** 離れた、すでにある点の候補（開いた縁の上にある点）を list に入れ、数を返す。 */
  known(rim: Rim, list: Int32Array): number
}

/** たどった跡。index は角の番号を 3 つずつ。from は、三角形ごとの、渡ってきた辺の番号（なければ -1）で、rim で引く。 */
interface Trail {
  index: Uint32Array
  from: Int32Array
  rim: Rim
}

/** 三角形をとなりづたいにたどる。faces は三角形の数、points は点の数の上限。 */
function walk(c: Coder, T: Pick<Teller, 'across' | 'start' | 'point'> | undefined, faces: number, points: number, L: Layer): Trail {
  const { X } = L,
    index = new Uint32Array(faces * 3),
    from = new Int32Array(faces),
    rim = new Rim(faces, points),
    list = new Int32Array(points),
    p = new Int32Array(3),
    beside = new Int32Array(3),
    w = new Int32Array(3)
  /** 辺 (ux, uy, uz) と、そこから点 q へ向かう線との開き（10 段）と、長さの比（8 段）。 */
  const spread = (q: number, at: number, ux: number, uy: number, uz: number, l: number): number => {
    const x = X[q * 3] - X[at * 3],
      y = X[q * 3 + 1] - X[at * 3 + 1],
      z = X[q * 3 + 2] - X[at * 3 + 2],
      d = sqrt(x * x + y * y + z * z)
    return d ? min(9, floor(((x * ux + y * uy + z * uz) / (d * l) + 1) * 5)) * 8 + min(7, digits(floor((8 * d) / l))) : 80
  }
  let last = 0,
    last2 = 0,
    any = false
  for (let t = 0; t < faces; t++) {
    const g = rim.take()
    p.fill(-1)
    beside.fill(-1)
    if (g < 0) {
      T?.start()
      for (let k = 0; k < 3; k++) {
        let old = T && T.point(k) >= 0 ? 1 : 0
        if (any) {
          c.seen(10, k * 4 + (p[0] >= 0 ? 1 : 0) + (p[1] >= 0 ? 2 : 0), last)
          old = c.bit(old, 0, 0)
        }
        if (!old) continue
        c.seen(11)
        p[k] = c.value(T ? T.point(k) : 0, 2)
      }
      for (let k = 0; k < 3; k++) if (p[k] < 0) p[k] = L.first(k, p)
      any = true
      last2 = last
      last = 1
    } else {
      const a = rim.a[g],
        b = rim.b[g],
        o = rim.c[g],
        R = rim.entering(a),
        F = rim.leaving(b),
        r = R >= 0 ? rim.a[R] : -1,
        f = F >= 0 ? rim.b[F] : -1,
        ex = X[b * 3] - X[a * 3],
        ey = X[b * 3 + 1] - X[a * 3 + 1],
        ez = X[b * 3 + 2] - X[a * 3 + 2],
        l = sqrt(ex * ex + ey * ey + ez * ez) || 1,
        // となりの縁との、すきまの角度と長さ。狭ければ、となりの点とつながる
        sr = r >= 0 ? spread(r, a, ex, ey, ez, l) : 88,
        sf = f >= 0 ? spread(f, b, -ex, -ey, -ez, l) : 88,
        same = r >= 0 && r === f ? 1 : 0,
        gap = ((sr >> 3) * 16 + (sf >> 3)) * 2 + same
      const want = T ? (T.across(b, a) ? T.point(2) : -2) : 0
      c.seen(12, last * 8 + last2, gap, blend(gap, last), blend(sr * 128 + sf, same), blend(last * 8 + last2, digits(floor(l))))
      // 0 縁、1 新しい点、2・3 となりの点、4 離れた点
      let kind = 4
      if (same) {
        if (c.bit(want === r ? 1 : 0, 20, 5)) kind = 2
        else if (c.bit(want === -2 ? 1 : 0, 21, 6)) kind = 0
        else if (c.bit(want === -1 ? 1 : 0, 22, 7)) kind = 1
      } else if (c.bit(want === -1 ? 1 : 0, 23, 1)) kind = 1
      else if (c.bit(want === -2 ? 1 : 0, 24, 2)) kind = 0
      else if (r >= 0 && c.bit(want === r ? 1 : 0, 25, 3)) kind = 2
      else if (f >= 0 && c.bit(want === f ? 1 : 0, 26, 4)) kind = 3
      last2 = last
      last = kind + 2
      if (!kind) {
        t--
        continue
      }
      p[0] = b
      p[1] = a
      beside[0] = rim.w[g * 3 + 1]
      beside[1] = rim.w[g * 3]
      if (kind === 1) p[2] = L.across(a, b, o, (r >= 0 ? 1 : 0) + (f >= 0 ? 2 : 0))
      else if (kind === 2) {
        p[2] = r
        beside[2] = rim.w[R * 3]
      } else if (kind === 3) {
        p[2] = f
        beside[2] = rim.w[F * 3 + 1]
      } else {
        const at = (z: number) => X[a * 3 + z] + X[b * 3 + z] - X[o * 3 + z],
          n = L.known(rim, list)
        c.seen(13, digits(n))
        p[2] = nearest(c, X, list, n, at(0), at(1), at(2), T ? want : -1, 30)
        if (p[2] < 0) {
          c.seen(14)
          p[2] = c.value(want, 2)
        }
      }
    }
    for (let k = 0; k < 3; k++) index[t * 3 + k] = w[k] = L.corner(k, p[k], beside[k], last)
    from[t] = g
    for (let k = g < 0 ? 0 : 1; k < 3; k++) {
      const a = p[k],
        b = p[(k + 1) % 3]
      if (!rim.meet(b, a)) rim.add(a, b, p[(k + 2) % 3], w[k], w[(k + 1) % 3], w[(k + 2) % 3])
    }
  }
  return { index, from, rim }
}

/** 近くの形を読む。T を渡すと書く。 */
export function readNet(c: Coder, T?: Teller): Net {
  const num = (k: number) => (c.seen(1, k), c.value(T ? T.head[k] : 0, 40)),
    step = num(0) / 1e5,
    bits = num(1),
    oct = num(2),
    faces = num(3),
    corners = num(4),
    X = new Float64Array(corners * 3),
    net: Net = {
      step,
      bits,
      oct,
      spots: X,
      home: new Int32Array(corners),
      turn: new Int32Array(corners * 2),
      paint: new Int32Array(corners * 2),
      index: new Uint32Array(0),
      prior: new Int32Array(corners).fill(-1),
      head: new Int32Array(corners).fill(-1),
    },
    { home, prior, head } = net,
    /** その角が初めて出た所（三角形の番号 × 3 + 角）。 */
    born = new Int32Array(corners),
    /** 前の点のずれと、ずれの大きさのならし。 */
    miss = [0, 0, 0],
    start = [0, 0, 0]
  let points = 0,
    made = 0,
    size = 0,
    seams = 0
  const point = (k: number) => (T?.meet(k, points), points++)

  const trail = walk(c, T, faces, corners, {
    X,
    first(k, p) {
      // 1 点めは前の三角形から、残りは 1 点めから
      const S = T?.place(k),
        off = [0, 0, 0],
        n = point(k),
        q = p[0] * 3,
        base = k ? [X[q], X[q + 1], X[q + 2]] : start,
        reach = k === 2 ? digits(floor(abs(X[p[1] * 3] - X[q]) + abs(X[p[1] * 3 + 1] - X[q + 1]) + abs(X[p[1] * 3 + 2] - X[q + 2]))) : size
      for (let z = 0; z < 3; z++) {
        c.seen(20 + k, z, reach * 4 + z, blend(digits(off[0]), digits(off[1])) + z)
        const from = floor(base[z] + 0.5)
        X[n * 3 + z] = from + (off[z] = c.value(S ? S[z] - from : 0, k ? 70 : 55))
        if (!k) start[z] = X[n * 3 + z]
      }
      if (k === 1) size = digits(abs(off[0]) + abs(off[1]) + abs(off[2]))
      return n
    },
    across(a, b, o, mode) {
      // 辺に沿う向き u・面の中 v・面から外 w の 3 つに分けて書く
      const ax = X[a * 3],
        ay = X[a * 3 + 1],
        az = X[a * 3 + 2],
        ex = X[b * 3] - ax,
        ey = X[b * 3 + 1] - ay,
        ez = X[b * 3 + 2] - az,
        l = sqrt(ex * ex + ey * ey + ez * ez) || 1,
        ux = ex / l,
        uy = ey / l,
        uz = ez / l,
        ox = X[o * 3] - ax,
        oy = X[o * 3 + 1] - ay,
        oz = X[o * 3 + 2] - az,
        along = ox * ux + oy * uy + oz * uz
      let vx = along * ux - ox,
        vy = along * uy - oy,
        vz = along * uz - oz
      const h = sqrt(vx * vx + vy * vy + vz * vz)
      if (h > 1e-9) {
        vx /= h
        vy /= h
        vz /= h
      } else {
        // つぶれた三角形。辺に垂直な、決まった向きを使う
        const s = sqrt(ux * ux + uy * uy)
        vx = s > 1e-9 ? -uy / s : 1
        vy = s > 1e-9 ? ux / s : 0
        vz = 0
      }
      const wx = uy * vz - uz * vy,
        wy = uz * vx - ux * vz,
        wz = ux * vy - uy * vx,
        S = T?.place(2),
        dx = S ? S[0] - ax : 0,
        dy = S ? S[1] - ay : 0,
        dz = S ? S[2] - az : 0,
        gu = l - along,
        long = digits(floor(l)),
        tall = long * 32 + digits(floor(h)),
        way = blend(mode, long)
      c.seen(30, tall, way, blend(digits(miss[2]), long), blend(size, mode), blend(digits(miss[1]), tall))
      const w = c.value(S ? floor(dx * wx + dy * wy + dz * wz + 0.5) : 0, 85)
      c.seen(31, tall, way, blend(digits(w), long), blend(size, mode), blend(digits(miss[1]), digits(floor(h))))
      const v = c.value(S ? floor(dx * vx + dy * vy + dz * vz - h + 0.5) : 0, 100)
      c.seen(32, tall, way, blend(digits(v), long), blend(size, mode), blend(digits(miss[0]), digits(v) * 32 + digits(w)))
      const u = c.value(S ? floor(dx * ux + dy * uy + dz * uz - gu + 0.5) : 0, 115)
      miss[0] = u
      miss[1] = v
      miss[2] = w
      size = (size + digits(abs(u) + abs(v))) >> 1
      const n = point(2),
        au = gu + u,
        av = h + v
      X[n * 3] = ax + ux * au + vx * av + wx * w
      X[n * 3 + 1] = ay + uy * au + vy * av + wy * w
      X[n * 3 + 2] = az + uz * au + vz * av + wz * w
      return n
    },
    corner(k, p, beside, last) {
      const want = T ? T.corner(k) : -1
      if (beside >= 0) {
        c.seen(40, k, last, blend(seams, last * 4 + k))
        const hit = c.bit(want === beside ? 1 : 0, 41, 0)
        seams = ((seams << 1) | (1 - hit)) & 15
        if (hit) return beside
      }
      for (let y = head[p], n = 0; y >= 0; y = prior[y]) {
        if (y === beside) continue
        const rank = min(n++, 3) * 4 + k
        c.seen(41, rank, rank + (beside >= 0 ? 32 : 0), last * 4 + k)
        if (c.bit(want === y ? 1 : 0, 42, 0)) return y
      }
      const n = made++
      home[n] = p
      prior[n] = head[p]
      head[p] = n
      T?.born(k, n)
      return n
    },
    known(rim, list) {
      let n = 0
      for (let i = 0; i < points; i++) if (rim.doors[i]) list[n++] = i
      return n
    },
  })
  const { index } = trail
  net.index = index
  net.spots = X.slice(0, points * 3)
  for (let i = index.length - 1; i >= 0; i--) born[index[i]] = i
  turns(c, net, born, T)
  paints(c, net, born, trail, T)
  return net
}

/** 角の向き。まわりの三角形の向きの平均を見込みにする。 */
function turns(c: Coder, { spots: X, home, prior, index, oct, turn }: Net, born: Int32Array, T?: Teller): void {
  const n = home.length,
    /** 角ごと・点ごとに、まわりの三角形の向きを足した物。 */
    own = new Float64Array(n * 3),
    all = new Float64Array(X.length),
    miss = new Int32Array(n * 2),
    guess = new Int32Array(2),
    whole = new Int32Array(2)
  for (let t = 0; t < index.length; t += 3) {
    const a = home[index[t]] * 3,
      b = home[index[t + 1]] * 3,
      o = home[index[t + 2]] * 3,
      ex = X[b] - X[a],
      ey = X[b + 1] - X[a + 1],
      ez = X[b + 2] - X[a + 2],
      fx = X[o] - X[a],
      fy = X[o + 1] - X[a + 1],
      fz = X[o + 2] - X[a + 2]
    let x = ey * fz - ez * fy,
      y = ez * fx - ex * fz,
      z = ex * fy - ey * fx
    const s = 1 / sqrt(sqrt(x * x + y * y + z * z) || 1) // 大きな三角形ほど重く、ただし面積の平方根で
    x *= s
    y *= s
    z *= s
    for (let k = 0; k < 3; k++) {
      const w = index[t + k] * 3,
        p = home[index[t + k]] * 3
      own[w] += x
      own[w + 1] += y
      own[w + 2] += z
      all[p] += x
      all[p + 1] += y
      all[p + 2] += z
    }
  }
  let l1 = 0,
    l2 = 0,
    split = 0
  for (let i = 0; i < n; i++) {
    const want = T?.turn(i)
    // 同じ点の、先に決まった角と同じ向きか
    let y = prior[i],
      rank = 0
    for (; y >= 0; y = prior[y]) {
      c.seen(50, min(rank, 3), l1, min(rank, 3) * 4 + (split & 3))
      const hit = c.bit(want && turn[y * 2] === want[0] && turn[y * 2 + 1] === want[1] ? 1 : 0, 130, min(rank++, 1))
      split = (split << 1) | (1 - hit)
      if (hit) break
    }
    if (y >= 0) {
      turn[i * 2] = turn[y * 2]
      turn[i * 2 + 1] = turn[y * 2 + 1]
      continue
    }
    fold(own[i * 3], own[i * 3 + 1], own[i * 3 + 2], oct, guess, 0)
    const p = home[i] * 3
    fold(all[p], all[p + 1], all[p + 2], oct, whole, 0)
    const crease = digits(abs(guess[0] - whole[0]) + abs(guess[1] - whole[1])),
      t = born[i] - (born[i] % 3)
    let near = -1 // 同じ三角形の、先に決まった角
    for (let k = 0; k < 3; k++) if (index[t + k] < i) near = max(near, index[t + k])
    let first = 0
    for (let z = 0; z < 2; z++) {
      const e = near >= 0 ? miss[near * 2 + z] : 0
      c.seen(
        51 + z,
        l1,
        blend(l1, l2),
        blend(digits(first), max(-12, min(12, e))),
        blend(crease, l1),
        blend(z ? first : 99, digits(e)),
        z ? digits(first) : l1,
      )
      const r = c.value(want ? want[z] - guess[z] : 0, 131 + z * 13)
      miss[i * 2 + z] = r
      turn[i * 2 + z] = guess[z] + r
      if (!z) first = r
    }
    l2 = l1
    l1 = digits(abs(miss[i * 2]) + abs(miss[i * 2 + 1]))
  }
}

/** 角の絵の座標。となりの三角形の、絵の写し方をのばした所を見込みにする。 */
function paints(c: Coder, { spots: X, home, prior, turn, index, paint }: Net, born: Int32Array, { from, rim }: Trail, T?: Teller): void {
  const n = home.length
  let size = 0,
    lx = 0,
    ly = 0,
    side = 1 // 絵の裏表
  for (let i = 0; i < n; i++) {
    const want = T?.paint(i)
    let y = prior[i],
      rank = 0
    for (; y >= 0; y = prior[y]) {
      const same = turn[y * 2] === turn[i * 2] && turn[y * 2 + 1] === turn[i * 2 + 1] ? 1 : 0
      c.seen(60, min(rank, 3), size, min(rank++, 3) * 4 + same)
      if (c.bit(want && paint[y * 2] === want[0] && paint[y * 2 + 1] === want[1] ? 1 : 0, 160, 0)) break
    }
    if (y >= 0) {
      lx = paint[i * 2] = paint[y * 2]
      ly = paint[i * 2 + 1] = paint[y * 2 + 1]
      continue
    }
    const k = born[i] % 3,
      t = (born[i] - k) / 3,
      a = index[t * 3 + ((k + 1) % 3)],
      b = index[t * 3 + ((k + 2) % 3)]
    let x = lx,
      v = ly,
      mode = 5,
      reach = 0,
      other = false, // 裏返しの見込みも比べるか
      ax = 0,
      ay = 0
    if (a < i && b < i) {
      const pa = home[a] * 3,
        pb = home[b] * 3,
        ux = paint[b * 2] - paint[a * 2],
        uy = paint[b * 2 + 1] - paint[a * 2 + 1],
        dot = (f: number, g: number) =>
          (X[f] - X[pa]) * (X[g] - X[pa]) +
          (X[f + 1] - X[pa + 1]) * (X[g + 1] - X[pa + 1]) +
          (X[f + 2] - X[pa + 2]) * (X[g + 2] - X[pa + 2]),
        ee = dot(pb, pb),
        // 辺を 1 とした、足もとの位置と高さ
        foot = (p: number) => (ee ? dot(p, pb) / ee : 0),
        rise = (p: number, s: number) => (ee ? sqrt(max(0, dot(p, p) / ee - s * s)) : 0),
        pi = home[i] * 3,
        s = foot(pi),
        h = rise(pi, s)
      reach = digits(abs(ux) + abs(uy))
      x = paint[a * 2]
      v = paint[a * 2 + 1]
      if (s > 8 || s < -8 || h > 8) mode = 1
      else {
        x += s * ux
        v += s * uy
        const g = k === 2 ? from[t] : -1,
          o = g >= 0 ? rim.w[g * 3 + 2] : -1
        if (o >= 0 && o < i && rim.w[g * 3] === b && rim.w[g * 3 + 1] === a) {
          // 渡ってきた三角形の写し方と、形をそのまま写す写し方を混ぜる。渡ってきた三角形が細いほど、後のほうに寄せる
          const po = home[o] * 3,
            so = foot(po),
            ho = rise(po, so),
            dx = paint[o * 2] - paint[a * 2] - so * ux,
            dy = paint[o * 2 + 1] - paint[a * 2 + 1] - so * uy,
            turned = ux * dy - uy * dx >= 0 ? -1 : 1,
            f = ho > 0.02 ? min(1, ho / 0.35) * 0.7 : 0
          x += h * ((f ? (-f * dx) / ho : 0) - (1 - f) * uy * turned)
          v += h * ((f ? (-f * dy) / ho : 0) + (1 - f) * ux * turned)
          mode = ho > 0.35 ? 3 : 2
        } else {
          x -= h * uy * side
          v += h * ux * side
          ax = x + 2 * h * uy * side
          ay = v - 2 * h * ux * side
          other = true
          mode = 0
        }
      }
    } else if (a < i || b < i) {
      const w = a < i ? a : b
      x = paint[w * 2]
      v = paint[w * 2 + 1]
      mode = 4
    }
    x = floor(x + 0.5)
    v = floor(v + 0.5)
    const near = prior[i] >= 0 ? 1 : 0
    let first = 0,
      total = 0
    for (let z = 0; z < 2; z++) {
      const d = z ? digits(first) : size
      c.seen(
        61 + z,
        mode,
        blend(mode, reach),
        blend(mode, size),
        blend(mode * 2 + near, blend(reach, d)),
        blend(mode, z ? d * 32 + size : 77),
      )
      const r = c.value(want ? want[z] - (z ? v : x) : 0, 161 + (mode > 3 ? 26 : 0) + z * 13)
      paint[i * 2 + z] = (z ? v : x) + r
      total += abs(r)
      if (!z) first = r
    }
    lx = paint[i * 2]
    ly = paint[i * 2 + 1]
    if (other && abs(lx - ax) + abs(ly - ay) < total / 2) side = -side
    size = (size + digits(total)) >> 1
  }
}

/** 遠くの形を読む。近くの形の角だけを使うので、書くのは、どの点を残すかと、つながり方だけになる。 */
export function readFar(c: Coder, net: Net, T?: FarTeller): Uint32Array {
  const { spots: X, prior, head } = net,
    points = X.length / 3,
    /** まだ出ていない、残す点。 */
    rest = new Int32Array(points),
    met = new Uint8Array(points)
  let n = 0
  c.seen(70)
  const faces = c.value(T ? T.faces : 0, 215)
  for (let i = 0, run = 0; i < points; i++) {
    c.seen(71, run & 7, run & 255)
    const hit = c.bit(T?.used(i) ? 1 : 0, 228, 0)
    run = (run << 1) | hit
    if (hit) rest[n++] = i
  }
  const pick = (k: number, p: number) => {
    let i = 0
    while (rest[i] !== p) i++
    rest.copyWithin(i, i + 1, n--)
    met[p] = 1
    T?.meet(k, p)
    return p
  }
  return walk(c, T, faces, points, {
    X,
    first(k, p) {
      if (!k) return pick(k, rest[0])
      const q = p[0] * 3
      c.seen(72, k)
      return pick(k, nearest(c, X, rest, n, X[q], X[q + 1], X[q + 2], T ? T.target(k) : -1, 230))
    },
    across(a, b, o, mode) {
      const at = (z: number) => X[a * 3 + z] + X[b * 3 + z] - X[o * 3 + z]
      c.seen(73, mode, digits(n))
      return pick(2, nearest(c, X, rest, n, at(0), at(1), at(2), T ? T.target(2) : -1, 245))
    },
    corner(k, p, beside) {
      const want = T ? T.corner(k) : -1
      if (beside >= 0) {
        c.seen(74, k)
        if (c.bit(want === beside ? 1 : 0, 260, 0)) return beside
      }
      let y = head[p]
      for (; prior[y] >= 0; y = prior[y]) {
        if (y === beside) continue
        c.seen(75, k, beside >= 0 ? 1 : 0)
        if (c.bit(want === y ? 1 : 0, 261, 0)) break
      }
      return y
    },
    known(rim, list) {
      let m = 0
      for (let i = 0; i < points; i++) if (met[i] && rim.doors[i]) list[m++] = i
      return m
    },
  }).index
}
