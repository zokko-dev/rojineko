import { Box3, Vector3 } from 'three'
import { clamp } from '../core/math'
import { Rng } from '../core/rng'

/**
 * 焼き物の形と、その割れ方。輪郭を軸のまわりに回した器を、厚みのある殻として作り、同じ殻を破片に分ける。
 * 長さは m。原点は高さのまん中で、+y が上。描画には触れない。
 */

/** 輪郭の 1 段。外側と内側の、軸からの距離と、底からの高さ。底の中心から口へ向かって並べる。 */
export interface Ring {
  out: [r: number, y: number]
  in: [r: number, y: number]
}
/** 面の種類。seat の 4 つめに入れる。 */
export const OUTSIDE = 0,
  BROKEN = 1,
  INSIDE = 2,
  SOIL = 3

export interface Shell {
  position: number[]
  normal: number[]
  /** 割れる前の器の中での位置（x・y・z）と、面の種類。絵柄はこれで決めるので、割れ目でもつながる。 */
  seat: number[]
  /** 何番目の破片か。 */
  piece: number[]
  index: number[]
}
/** 破片 1 つ。at は器の中での中心、pts は物理に使う出っ張りの点、r は中心からいちばん遠い点まで、area は大きさの目安、mid・half は破片を囲む箱のまん中と半分の長さ。 */
export interface Piece {
  mid: Vector3
  half: Vector3
  at: Vector3
  pts: Vector3[]
  r: number
  area: number
}
export interface Pottery {
  whole: Shell
  /** 破片を全部まとめた形。頂点は、それぞれの破片の中心を原点にした座標で持つ。 */
  broken: Shell
  pieces: Piece[]
  /** こぼれる土の山が付いているか。 */
  soil?: boolean
}

/** まわりの分け方の数。 */
const SEG = 40
const shell = (): Shell => ({ position: [], normal: [], seat: [], piece: [], index: [] })

/** 輪郭の上の点。j は段の番号で、間の値なら 2 つの段をつなぐ。 */
function on(rings: Ring[], side: 'out' | 'in', a: number, j: number, h: number): Vector3 {
  const y = clamp(j, 0, rings.length - 1),
    k = Math.min(rings.length - 2, Math.floor(y)),
    t = y - k,
    p = rings[k][side],
    q = rings[k + 1][side],
    r = p[0] + (q[0] - p[0]) * t
  return new Vector3(Math.cos(a) * r, p[1] + (q[1] - p[1]) * t - h, Math.sin(a) * r)
}

/** 点の集まりを囲む箱。 */
function boxOf(pts: Vector3[]): { mid: Vector3; half: Vector3 } {
  const b = new Box3().setFromPoints(pts)
  return { mid: b.getCenter(new Vector3()), half: b.getSize(new Vector3()).multiplyScalar(0.5) }
}

/** 器を count 個くらいに割る。 */
export function pottery(rings: Ring[], seed: number, count: number): Pottery {
  const g = new Rng(seed),
    rows = rings.length - 1,
    h = rings[rows].out[1] / 2,
    angle = (i: number) => (i / SEG) * Math.PI * 2,
    outer = (i: number, j: number) => on(rings, 'out', angle(i), j, h)

  // ---- どの升がどの破片か。種を散らし、いちばん近い種のものにする。底に 2 つ、残りは胴のまわりへ均等に
  const seeds = Array.from({ length: count }, (_, k) =>
      k < 2
        ? outer(g.next() * SEG, 1 + k)
        : outer(((k - 2 + g.span(-0.3, 0.3)) / (count - 2)) * SEG, 3 + ((k * 0.618) % 1) * (rows - 3.5) + g.span(0, 0.5)),
    ),
    weight = seeds.map(() => g.span(0.8, 1.25)),
    order = (p: Vector3) => seeds.map((s, k) => ({ d: p.distanceTo(s) * weight[k], k })).sort((a, b) => a.d - b.d),
    owner = Array.from({ length: SEG }, (_, i) => Array.from({ length: rows }, (_, j) => order(outer(i + 0.5, j + 0.5))[0].k)),
    own = (i: number, j: number) => owner[((i % SEG) + SEG) % SEG][j]

  // ---- 升目のままだと割れ目が階段になるので、境に近い格子点を、ちょうど境目の上へ寄せる
  const shift = Array.from({ length: SEG }, (_, i) =>
    rings.map((_, j) => {
      const [{ k: A }, { k: B }] = order(outer(i, j)),
        gap = (x: number, y: number) => {
          const p = outer(x, y)
          return p.distanceTo(seeds[A]) * weight[A] - p.distanceTo(seeds[B]) * weight[B]
        }
      let x = 0,
        y = 0
      for (let k = 0; k < 3; k++) {
        const v = gap(i + x, j + y),
          gx = (gap(i + x + 0.1, j + y) - gap(i + x - 0.1, j + y)) / 0.2,
          gy = (gap(i + x, j + y + 0.1) - gap(i + x, j + y - 0.1)) / 0.2,
          l = gx * gx + gy * gy || 1
        x -= (v * gx) / l
        y -= (v * gy) / l
      }
      if (Math.hypot(x, y) > 0.72) return [0, 0]
      // 口と底の縁は、段からずらさない
      const free = j > 1 && j < rows
      return [clamp(x, -0.49, 0.49) + g.span(-0.05, 0.05), free ? clamp(y, -0.49, 0.49) + g.span(-0.05, 0.05) : 0]
    }),
  )

  /** 器の一部を out に足す。has は作る升、cut は割れ目へ寄せるか。at を引いた座標で書く。 */
  const build = (out: Shell, has: (i: number, j: number) => boolean, cut: boolean, at: Vector3, piece: number): void => {
    const point = (i: number, j: number, side: 'out' | 'in') => {
        const [x, y] = cut ? shift[((i % SEG) + SEG) % SEG][j] : [0, 0]
        return on(rings, side, angle(i + x), j + y, h)
      },
      vert = (p: Vector3, n: Vector3, kind: number) => {
        out.position.push(p.x - at.x, p.y - at.y, p.z - at.z)
        out.normal.push(n.x, n.y, n.z)
        out.seat.push(p.x, p.y, p.z, kind)
        out.piece.push(piece)
        return out.piece.length - 1
      },
      quad = (a: number, b: number, c: number, d: number) => out.index.push(a, b, c, a, c, d),
      /** 回した面の向き。前後の段の傾きから求める。 */
      lean = (i: number, j: number, side: 'out' | 'in') => {
        const p = rings[Math.max(0, j - 1)][side],
          q = rings[Math.min(rows, j + 1)][side],
          dr = q[0] - p[0],
          dy = q[1] - p[1],
          s = (side === 'out' ? 1 : -1) / (Math.hypot(dr, dy) || 1),
          a = angle(i)
        return new Vector3(Math.cos(a) * dy * s, -dr * s, Math.sin(a) * dy * s)
      },
      skin = (i: number, j: number, side: 'out' | 'in') => vert(point(i, j, side), lean(i, j, side), side === 'out' ? OUTSIDE : INSIDE),
      /** 外の面と内の面の間を埋める、縁や割れ目の帯。 */
      band = (i0: number, j0: number, i1: number, j1: number, kind: number) => {
        const p = [point(i0, j0, 'out'), point(i1, j1, 'out'), point(i1, j1, 'in'), point(i0, j0, 'in')],
          n = new Vector3().subVectors(p[1], p[0]).cross(new Vector3().subVectors(p[2], p[0]))
        if (n.lengthSq() < 1e-16) return
        n.normalize()
        quad(...(p.map((q) => vert(q, n, kind)) as [number, number, number, number]))
      }
    for (let i = 0; i < SEG; i++)
      for (let j = 0; j < rows; j++) {
        if (!has(i, j)) continue
        quad(skin(i, j, 'out'), skin(i, j + 1, 'out'), skin(i + 1, j + 1, 'out'), skin(i + 1, j, 'out'))
        quad(skin(i + 1, j, 'in'), skin(i + 1, j + 1, 'in'), skin(i, j + 1, 'in'), skin(i, j, 'in'))
        if (j === rows - 1) band(i, rows, i + 1, rows, OUTSIDE)
        else if (!has(i, j + 1)) band(i, j + 1, i + 1, j + 1, BROKEN)
        if (j > 0 && !has(i, j - 1)) band(i + 1, j, i, j, BROKEN)
        if (!has(i - 1, j)) band(i, j, i, j + 1, BROKEN)
        if (!has(i + 1, j)) band(i + 1, j + 1, i + 1, j, BROKEN)
      }
  }

  const whole = shell(),
    broken = shell(),
    pieces: Piece[] = []
  build(whole, () => true, false, new Vector3(), 0)
  for (let k = 0; k < count; k++) {
    const cells: Vector3[] = []
    for (let i = 0; i < SEG; i++) for (let j = 0; j < rows; j++) if (own(i, j) === k) cells.push(outer(i + 0.5, j + 0.5))
    if (cells.length < 4) continue
    const at = cells.reduce((s, p) => s.add(p), new Vector3()).divideScalar(cells.length),
      from = broken.piece.length,
      tris = broken.index.length
    build(broken, (i, j) => own(i, j) === k, true, at, pieces.length)
    // ---- 物理に使う点。いろいろな向きに、いちばん出っ張った所を選ぶ。反った腹で接地できるよう、外の面の平均の向きも必ず調べる
    const pts: Vector3[] = [],
      v = new Vector3(),
      out = new Vector3()
    for (let q = from; q < broken.piece.length; q++) if (broken.seat[q * 4 + 3] === OUTSIDE) out.add(v.fromArray(broken.normal, q * 3))
    const ways = [out.normalize(), out.clone().negate()]
    for (let i = 0; i < 16; i++) {
      const y = 1 - (2 * (i + 0.5)) / 16,
        a = i * 2.399963
      ways.push(new Vector3(Math.cos(a) * Math.sqrt(1 - y * y), y, Math.sin(a) * Math.sqrt(1 - y * y)))
    }
    for (const d of ways) {
      const far = new Vector3()
      let top = -Infinity
      for (let q = from; q < broken.piece.length; q++) {
        const e = v.fromArray(broken.position, q * 3).dot(d)
        if (e > top) {
          top = e
          far.copy(v)
        }
      }
      if (pts.every((o) => o.distanceTo(far) > 0.004)) pts.push(far)
    }
    pieces.push({ at, pts, r: Math.max(...pts.map((p) => p.length())), area: broken.index.length - tris, ...boxOf(pts) })
  }
  return { whole, broken, pieces }
}

/** りんごの表面までの、中心からの距離。d は向き、r は半径、long は縦の半径。上下のへこみと、わずかないびつさを付ける。 */
function appleSkin(d: Vector3, r: number, long: number): number {
  const c = Math.abs(d.y),
    dip = 1 - 0.34 * Math.exp(-(((1 - c) / 0.075) ** 2)),
    turn = Math.atan2(d.z, d.x)
  return (1 / Math.sqrt((d.y / long) ** 2 + (1 - d.y * d.y) / (r * r))) * dip * (1 + 0.02 * Math.sin(turn * 5) * (1 - c))
}

/**
 * 中まで詰まった実（りんご）を、ぐしゃっと割ったもの。大きさの違う count 個の塊に分ける。
 * 中に置いた点ごとに、いちばん近い所を 1 つの塊とし、境の面はでこぼこにする。割っていない形は作らない。
 */
export function crushed(r: number, long: number, seed: number, count: number): Pottery {
  const g = new Rng(seed),
    broken = shell(),
    seeds = Array.from({ length: count }, (_, k) => {
      const a = (k / count) * Math.PI * 2 + g.span(-0.5, 0.5),
        q = r * (count === 2 ? 0.36 : 0.46) * g.span(0.7, 1.2)
      return new Vector3(Math.cos(a) * q, g.span(-0.4, 0.4) * long, Math.sin(a) * q)
    }),
    // 大きい塊と小さい塊ができるよう、境を片寄せる
    pull = seeds.map((_, k) => (k ? g.span(-0.006, 0.002) : 0.007)),
    N = 26,
    M = 16,
    rough = (p: Vector3, k: number) =>
      0.0026 * Math.sin(p.x * 520 + k * 2) * Math.sin(p.y * 460 + k) +
      0.0021 * Math.sin(p.z * 900 + p.x * 310 + k * 3) * Math.sin(p.y * 820 - p.z * 260) +
      0.0012 * Math.sin(p.x * 1900 + p.y * 1500) * Math.sin(p.z * 1700 + k)
  const pieces = seeds.map((at, k): Piece => {
    /** 塊の中心から向き d へ進んで、表面か、隣との境に出る所。 */
    const reach = (d: Vector3): [p: Vector3, inner: boolean] => {
        let lo = 0,
          hi = r * 2.2
        for (let i = 0; i < 18; i++) {
          const t = (lo + hi) / 2,
            p = d.clone().multiplyScalar(t).add(at),
            L = p.length()
          if (L < 1e-6 || L < appleSkin(p.clone().divideScalar(L), r, long)) lo = t
          else hi = t
        }
        let far = lo,
          inner = false
        seeds.forEach((o, j) => {
          if (j === k) return
          const n = o.clone().sub(at),
            half = n.length() / 2 + (pull[k] - pull[j]) / 2,
            along = d.dot(n.normalize())
          if (along <= 1e-3) return
          const t = half / along,
            p = d.clone().multiplyScalar(Math.min(t, far)).add(at),
            u = t + rough(p, k + j)
          if (u < far) {
            far = Math.max(0.002, u)
            inner = true
          }
        })
        return [d.clone().multiplyScalar(far), inner]
      },
      way = (i: number, j: number) => {
        const f = (i / N) * Math.PI * 2,
          t = (j / M) * Math.PI
        return new Vector3(Math.cos(f) * Math.sin(t), Math.cos(t), Math.sin(f) * Math.sin(t))
      },
      grid = Array.from({ length: M + 1 }, (_, j) => Array.from({ length: N + 1 }, (_, i) => reach(way(i % N, j)))),
      base = broken.piece.length,
      first = broken.index.length,
      pts: Vector3[] = [],
      n = new Vector3()
    for (let j = 0; j <= M; j++)
      for (let i = 0; i <= N; i++) {
        const [p, inner] = grid[j][i],
          across = grid[j][(i + 1) % N][0].clone().sub(grid[j][(i + N - 1) % N][0]),
          down = grid[Math.min(M, j + 1)][i][0].clone().sub(grid[Math.max(0, j - 1)][i][0])
        n.crossVectors(across, down)
        if (n.lengthSq() < 1e-16) n.copy(p)
        if (n.dot(p) < 0) n.negate()
        n.normalize()
        broken.position.push(p.x, p.y, p.z)
        broken.normal.push(n.x, n.y, n.z)
        broken.seat.push(p.x + at.x, p.y + at.y, p.z + at.z, inner ? BROKEN : OUTSIDE)
        broken.piece.push(k)
      }
    for (let j = 0; j < M; j++)
      for (let i = 0; i < N; i++) {
        const a = base + j * (N + 1) + i
        broken.index.push(a, a + 1, a + N + 2, a, a + N + 2, a + N + 1)
      }
    for (const [j, step] of [
      [0, 26],
      [4, 5],
      [8, 4],
      [12, 5],
      [16, 26],
    ])
      for (let i = 0; i < N; i += step) pts.push(grid[j][i][0].clone())
    return { at, pts, r: Math.max(...pts.map((p) => p.length())), area: (broken.index.length - first) * (k ? 0.6 : 1), ...boxOf(pts) }
  })
  return { whole: broken, broken, pieces }
}

/** こぼれた土の山を、半径 1 の形で足す。破片の番号は、いちばん後ろになる。mushy なら、つぶれて飛び散った果肉のように、厚みのある丸い塊が寄り集まった形にする。 */
export function withSoil(p: Pottery, mushy = false): Pottery {
  const { broken } = p,
    g = new Rng(21),
    N = mushy ? 64 : 30,
    M = mushy ? 22 : 9,
    wob = Array.from({ length: 6 }, () => [g.span(0, 6.28), g.span(0.04, 0.16)]),
    /** 果肉の塊。[x, z, 半径, 高さ]。まん中ほど大きく厚い。 */
    blobs = Array.from({ length: 17 }, (_, i) => {
      const f = i * 2.4 + g.span(-0.4, 0.4),
        d = i < 5 ? g.span(0.05, 0.3) : g.span(0.4, 0.95),
        R = i < 5 ? g.span(0.24, 0.38) : g.span(0.07, 0.2)
      return [Math.cos(f) * d, Math.sin(f) * d, R, R * g.span(0.6, 0.95)]
    }),
    at = (a: number, t: number) => {
      const r = (1 + wob.reduce((s, [q, k], i) => s + Math.sin(a * (i + 1) + q) * k, 0)) * t
      if (mushy) {
        // 塊のない所は床より下に沈めて、離れたしぶきのように見せる
        const x = Math.cos(a) * r,
          z = Math.sin(a) * r,
          high = blobs.reduce((h, [bx, bz, R, tall]) => {
            const d = Math.hypot(x - bx, z - bz) / R
            return d < 1 ? h + (tall * Math.sqrt(1 - d * d)) ** 3 : h
          }, 0)
        return new Vector3(x, high > 0 ? Math.cbrt(high) : -0.06, z)
      }
      return new Vector3(
        Math.cos(a) * r,
        0.26 * (1 - t * t) ** 1.5 + 0.14 * Math.sin(a * 5 + t * 9) * (1 - t) * t - (t >= 1 ? 0.05 : 0),
        Math.sin(a) * r,
      )
    },
    base = broken.piece.length
  for (let j = 0; j <= M; j++)
    for (let i = 0; i <= N; i++) {
      const a = (i / N) * Math.PI * 2,
        t = j / M,
        q = Math.max(t, 0.05),
        v = at(a, t),
        n = at(a, Math.min(1, q + 0.05))
          .sub(at(a, q - 0.05))
          .cross(at(a + 0.05, q).sub(at(a - 0.05, q)))
      if (n.y < 0) n.negate()
      n.normalize()
      broken.position.push(v.x, v.y, v.z)
      broken.normal.push(n.x, n.y, n.z)
      broken.seat.push(v.x, v.y, v.z, SOIL)
      broken.piece.push(p.pieces.length)
    }
  for (let j = 0; j < M; j++)
    for (let i = 0; i < N; i++) {
      const a = base + j * (N + 1) + i
      broken.index.push(a, a + 1, a + N + 2, a, a + N + 2, a + N + 1)
    }
  return { ...p, soil: true }
}

/** 輪郭を、厚み thick の殻にする。line は底の縁から口までの外側の [半径, 高さ]。 */
export function hollow(line: [number, number][], thick: number): Ring[] {
  const [r0, y0] = line[0],
    ring = (out: [number, number], inside: [number, number]): Ring => ({ out, in: inside })
  return [
    ring([0, y0], [0, y0 + thick]),
    ring([r0 * 0.45, y0], [(r0 - thick) * 0.45, y0 + thick]),
    ring([r0 * 0.85, y0], [(r0 - thick) * 0.85, y0 + thick]),
    ...line.map(([r, y], i) => ring([r, y], [r - thick, i ? y : y0 + thick * 1.2])),
  ]
}

/** 一輪挿しより少し大きい、肩の張った花瓶。高さ 21 cm、いちばん太い所で直径 11 cm。 */
export const VASE = hollow(
  [
    [0.0335, 0],
    [0.0355, 0.004],
    [0.036, 0.014],
    [0.0405, 0.034],
    [0.0463, 0.06],
    [0.0515, 0.088],
    [0.0545, 0.114],
    [0.0525, 0.136],
    [0.0435, 0.154],
    [0.0305, 0.166],
    [0.0215, 0.176],
    [0.0188, 0.187],
    [0.0205, 0.198],
    [0.0262, 0.207],
    [0.0278, 0.21],
  ],
  0.0042,
)
