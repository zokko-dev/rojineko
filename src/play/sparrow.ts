import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import { clamp, lerp, step } from '../core/math'
import { Rng } from '../core/rng'
import type { N, Shading } from '../render/shading'
import type { Bird } from './flock'
import {
  CT,
  EYE,
  Loft,
  NR,
  NT,
  ST,
  TILE,
  bodyUv,
  grad,
  headWeight,
  lift,
  plainUv,
  sdf,
  tileUv,
  type P3,
  type Plumage,
  SIZE,
} from './plumage'
import { solid } from './solid'

const {
  Fn,
  abs,
  attribute,
  cameraPosition,
  cos,
  dot,
  float,
  instanceIndex,
  max,
  mix,
  normalize,
  positionGeometry,
  positionPrevious,
  positionWorld,
  select,
  sin,
  smoothstep,
  texture,
  uniformArray,
  uv,
  varying,
  vec3,
  vec4,
  cross,
} = TSL as unknown as Record<string, N>
const add = (a: P3, b: P3, k = 1): P3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k]
const sub = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const cro = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const uni = (a: P3): P3 => {
  const l = Math.hypot(...a) || 1
  return [a[0] / l, a[1] / l, a[2] / l]
}
const lin = (a: P3, b: P3, t: number): P3 => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]
const bez = (p: P3[], t: number): P3 => {
  let q = p
  while (q.length > 1) q = q.slice(1).map((b, i) => lin(q[i], b, t))
  return q[0]
}

/** 部位: 頭と回る度合い（足は -1）、地面に着いている度合い、翼（左右 ±1）、尾。 */
type Part = [head: number, foot: number, wing: number, tail: number]

class Mesh {
  readonly pos: number[] = []
  readonly nor: number[] = []
  readonly posB: number[] = []
  readonly norB: number[] = []
  readonly uv: number[] = []
  readonly part: number[] = []
  readonly idx: number[] = []
  vert(p: P3, n: P3, t: [number, number], w: Part, pb = p, nb = n): number {
    this.pos.push(...p)
    this.nor.push(...n)
    this.posB.push(...pb)
    this.norB.push(...nb)
    this.uv.push(...t)
    this.part.push(...w)
    return this.pos.length / 3 - 1
  }
  /** (m+1)×(n+1) の網。f(i, j) が頂点を作る。 */
  grid(m: number, n: number, f: (a: number, b: number) => number): void {
    const id: number[] = []
    for (let i = 0; i <= m; i++) for (let j = 0; j <= n; j++) id.push(f(i / m, j / n))
    for (let i = 0; i < m; i++)
      for (let j = 0; j < n; j++) {
        const a = i * (n + 1) + j
        this.idx.push(id[a], id[a + 1], id[a + n + 2], id[a], id[a + n + 2], id[a + n + 1])
      }
  }
  /** 羽 1 枚。A がたたんだ形、B が広げた形。t はつけ根 0 → 先 1、e は幅 -1〜1。 */
  card(kind: number, rows: number, w: Part, A: (t: number, e: number) => P3, B: (t: number, e: number) => P3, outA: P3, outB: P3): void {
    const nr = (f: (t: number, e: number) => P3, t: number, e: number, out: P3) => {
      const d = 0.04,
        n = uni(cro(sub(f(t + d, e), f(t - d, e)), sub(f(t, e + d * 2), f(t, e - d * 2))))
      return n[0] * out[0] + n[1] * out[1] + n[2] * out[2] < 0 ? ([-n[0], -n[1], -n[2]] as P3) : n
    }
    this.grid(rows, 2, (t, b) => {
      const e = b * 2 - 1
      return this.vert(A(t, e), nr(A, t, e, outA), tileUv(kind, t, e), w, B(t, e), nr(B, t, e, outB))
    })
  }
  tube(path: { p: P3; r: number; pb?: P3 }[], seg: number, tex: 'leg' | 'arm', w: (i: number) => Part, flat = 1): void {
    const L = path.length - 1,
      frame = (i: number, k: 'p' | 'pb') => {
        const at = (j: number) => path[clamp(j, 0, L)][k] ?? path[clamp(j, 0, L)].p,
          t = uni(sub(at(i + 1), at(i - 1))),
          x = uni(cro(Math.abs(t[1]) > 0.9 ? [0, 0, 1] : [0, 1, 0], t))
        return { x, y: cro(t, x), c: at(i) }
      }
    const fr = path.map((_, i) => [frame(i, 'p'), frame(i, 'pb')])
    this.grid(L, seg, (u, v) => {
      const i = Math.round(u * L),
        a = v * Math.PI * 2,
        r = path[i].r,
        [f, g] = fr[i],
        n = (q: typeof f) => uni(add(add([0, 0, 0], q.x, Math.cos(a)), q.y, Math.sin(a) / flat)),
        p = (q: typeof f) => add(add(q.c, q.x, Math.cos(a) * r), q.y, Math.sin(a) * r * flat)
      return this.vert(p(f), n(f), plainUv(tex, v, u), w(i), p(g), n(g))
    })
  }
  build(): THREE.InstancedBufferGeometry {
    const g = new THREE.InstancedBufferGeometry()
    for (const [k, a, n] of [
      ['position', this.pos, 3],
      ['normal', this.nor, 3],
      ['posB', this.posB, 3],
      ['norB', this.norB, 3],
      ['uv', this.uv, 2],
      ['part', this.part, 4],
    ] as const)
      g.setAttribute(k, new THREE.Float32BufferAttribute(a as number[], n))
    g.setIndex(this.idx)
    g.instanceCount = 0
    return g
  }
}

const BODY = (p: P3): Part => [headWeight(p), 0, 0, 0]
const HEAD: Part = [1, 0, 0, 0],
  AXIS: P3 = [0, ST, CT],
  UPB: P3 = [0, CT, -ST]
const SHOULDER: P3 = [1.45, 5.1, 1.25],
  TAIL: P3 = [0, 3.3, -3.9],
  HIP: P3 = [0, 3.0, -0.2],
  NECK: P3 = [0, 5.45, 1.85]

function body(m: Mesh, loft: Loft, near: boolean): void {
  const di = near ? 1 : 3,
    dj = near ? 1 : 3,
    rows = NR / di,
    cols = Math.round((NT * 2) / dj)
  m.grid(rows, cols, (a, b) => {
    const u = a,
      th = b * 2,
      v = th <= 1 ? th : 2 - th,
      s = th <= 1 ? 1 : -1,
      p = loft.at(u, v),
      n = loft.at(u, v, 'n')
    p[0] *= s
    n[0] *= s
    return m.vert(p, n, bodyUv(u, v), BODY(p))
  })
  // 輪の両端をふさぐ
  for (const u of [0, 1]) {
    const c = loft.at(u, 0),
      d = loft.at(u, 1),
      mid = lin(c, d, 0.5),
      n: P3 = u ? [0, -0.1, -1] : [0, 0, 1],
      k = m.vert(add(mid, n, 0.03), n, bodyUv(u, 0.5), BODY(mid)),
      ring: number[] = []
    for (let j = 0; j <= 12; j++) {
      const th = (j / 12) * 2,
        v = th <= 1 ? th : 2 - th,
        p = loft.at(u, v)
      p[0] *= th <= 1 ? 1 : -1
      ring.push(m.vert(p, uni(add(loft.at(u, v, 'n'), n)), bodyUv(u, v), BODY(mid)))
    }
    for (let j = 0; j < 12; j++) m.idx.push(k, ring[j], ring[j + 1])
  }
  // 輪郭に出る、やわらかい綿毛
  if (near) {
    const g = new Rng(5)
    for (let i = 0; i < 4600; i++) {
      const u = g.next() ** 0.9,
        v = g.next(),
        s = g.next() < 0.5 ? 1 : -1,
        p = loft.at(u, v),
        n = loft.at(u, v, 'n'),
        q = loft.at(Math.min(1, u + 0.02), v),
        h = headWeight(p),
        under = step(0.35, 0.65, v)
      if (h < 0.5 && under < 0.2 && g.next() < 0.6) continue
      const f = uni(sub(q, p)),
        L = lerp(lerp(0.2, 0.38, under), 0.13, h) * g.span(0.6, 1.25),
        up = lerp(0.18, 0.17, under) * g.span(0.3, 1.4),
        side = uni(cro(f, n)),
        w = lerp(0.0085, 0.006, h)
      const at = (t: number, e: number): P3 => {
        const o = add(add(add(p, n, -0.02 + L * up * t), f, L * t * (1 - 0.2 * t)), side, e * w * 1.25 + (v - 0.5) * 0.02 * t)
        return [o[0] * s, o[1], o[2]]
      }
      const nn: P3 = [n[0] * s, n[1], n[2]],
        tx = bodyUv(u, v),
        W = BODY(p),
        a = m.vert(at(0, -1), nn, tx, W),
        b = m.vert(at(0, 1), nn, tx, W),
        c = m.vert(at(1, 0), nn, tx, W)
      m.idx.push(a, b, c)
    }
  }
  // 目と、まぶたの縁
  for (const s of [-1, 1]) {
    const c = EYE,
      n = uni(grad(...c)),
      base = lift(c, 0),
      o = add(base, n, -0.165),
      x = uni(cro([0, 1, 0], n)),
      y = cro(n, x),
      R = 0.262,
      mir = (p: P3): P3 => [p[0] * s, p[1], p[2]]
    m.grid(near ? 7 : 3, near ? 18 : 8, (a, b) => {
      const th = a * 1.45,
        ph = b * Math.PI * 2,
        d = add(
          add([n[0] * Math.cos(th), n[1] * Math.cos(th), n[2] * Math.cos(th)], x, Math.sin(th) * Math.cos(ph)),
          y,
          Math.sin(th) * Math.sin(ph),
        )
      return m.vert(mir(add(o, d, R)), mir(d), plainUv('eye', 0.5, 0.5), HEAD)
    })
    if (near)
      m.grid(20, 6, (a, b) => {
        const ph = a * Math.PI * 2,
          q = b * Math.PI * 2,
          rr = 0.222,
          d = add(add([0, 0, 0], x, Math.cos(ph)), y, Math.sin(ph) * 0.95),
          k = add([0, 0, 0], d, Math.cos(q))
        const nn = add(k, n, Math.sin(q))
        return m.vert(mir(add(add(add(base, d, rr), n, -0.03), nn, 0.024)), mir(nn), plainUv('lid', a, b), HEAD)
      })
  }
  // くちばし: 上と下を分ける
  for (const up of [1, -1]) {
    const A: P3 = [0, 6.36, 3.98],
      L = up > 0 ? 1.16 : 1.03,
      seg = near ? 10 : 5
    m.grid(near ? 9 : 4, seg, (a, b) => {
      const w = 0.36 * (1 - a) ** 0.82 + 0.012,
        h = (up > 0 ? 0.4 : 0.3) * (1 - a) ** (up > 0 ? 0.72 : 0.9) + 0.01,
        th = b * Math.PI,
        z = A[2] + a * L,
        y = A[1] - 0.1 * a - (up > 0 ? 0.1 * a * a : 0.0) + up * (0.012 + Math.sin(th) * h),
        p: P3 = [Math.cos(th) * w, y, z]
      return m.vert(p, uni([(Math.cos(th) / w) * 0.36, ((up * Math.sin(th)) / h) * 0.3, 0.42]), plainUv('bill', b, a), HEAD)
    })
  }
}

/** 体の表面から off の高さに合わせる。翼の前と下の縁は、胸や脇の羽の下へもぐらせる。 */
const fit = (p: P3, off: number): P3 => {
  let q = lift(p, off)
  for (let i = 0; i < 3; i++) {
    const d = sdf(...q)
    if (d <= off + 0.02) break
    q = add(q, grad(...q), (off + 0.02 - d) * 0.9)
  }
  return q
}
/** たたんだ翼の面。a は前 0 → 翼の先 1、b は下 0 → 上 1。 */
const LOW: P3[] = [
    [1.75, 4.45, 1.75],
    [2.35, 3.5, 0.3],
    [2.0, 3.25, -2.2],
    [0.55, 3.55, -5.9],
  ],
  HIGH: P3[] = [
    [1.05, 5.65, 1.35],
    [1.45, 5.9, -0.3],
    [0.95, 5.0, -2.9],
    [0.22, 3.92, -6.0],
  ]
const folded = (a: number, b: number, off: number): P3 => {
  const p = lin(bez(LOW, a), bez(HIGH, a), b),
    bulge = Math.sin(clamp(b, 0, 1) * Math.PI) * 0.1 * (1 - a * 0.7)
  p[0] += bulge
  if (p[2] > -3) off = lerp(-0.2, off, step(-0.05, 0.12, a) * step(-0.12, 0.16, b))
  return p[2] > -4.4 ? fit(p, off) : [p[0] + off * 0.6, p[1] + off * 0.4, p[2]]
}

function wings(m: Mesh, near: boolean): void {
  /** 広げた翼の座標: 外へ o、前へ c、上へ h（肩から）。 */
  const spread = (o: number, c: number, h: number): P3 => add(add(add(SHOULDER, [1, 0, 0], o), AXIS, c), UPB, h)
  for (const s of [-1, 1]) {
    const mir = (p: P3): P3 => [p[0] * s, p[1], p[2]],
      rows = near ? 6 : 2,
      W: Part = [0, 0, s, 0]
    const put = (
      kind: number,
      a0: number,
      b0: number,
      a1: number,
      b1: number,
      wide: number,
      off: number,
      root: [number, number],
      ang: number,
      len: number,
      wideB: number,
      high: number,
      sweep = 0,
    ) => {
      const dir = [Math.sin(ang), -Math.cos(ang)],
        span = Math.hypot(...sub(bez(HIGH, (a0 + a1) / 2), bez(LOW, (a0 + a1) / 2)))
      m.card(
        kind,
        rows,
        W,
        (t, e) =>
          mir(folded(lerp(a0, a1, t), lerp(b0, b1, t) + (e * wide) / 2 / span + sweep * t * t, off + 0.035 * t * (1 - e * e) - 0.02 * e)),
        (t, e) => {
          const l = len * t,
            x = (e * wideB) / 2,
            bow = 0.1 * Math.sin(t * Math.PI)
          return mir(
            spread(root[0] + dir[0] * l - dir[1] * -x * 1, root[1] + dir[1] * l + dir[0] * -x * 1, high + bow - 0.035 * l * 0.4 - 0.03 * e),
          )
        },
        [s, 0.35, 0],
        UPB,
      )
    }
    // 風切羽: 外から内へ重ねる
    for (let i = 0; i < 8; i++) {
      const k = i / 7
      put(
        TILE.primary + (i % 3),
        0.46 + 0.02 * k,
        0.1 + 0.035 * i,
        1.0 - 0.055 * i,
        0.12 + 0.07 * i,
        0.44,
        0.045 + i * 0.008,
        [lerp(4.6, 3.1, k), lerp(0.45, 0.6, k)],
        lerp(1.36, 0.24, k ** 0.85),
        lerp(4.7, 4.5, k) + Math.sin(k * 3) * 0.7,
        0.92,
        -0.01 * i,
      )
    }
    for (let i = 0; i < 6; i++) {
      const k = i / 5
      put(
        TILE.secondary + (i % 3),
        0.32,
        0.16 + 0.085 * i,
        0.7 - 0.02 * i,
        0.1 + 0.105 * i,
        0.6,
        0.085 + i * 0.008,
        [lerp(2.9, 0.7, k), lerp(0.58, 0.1, k)],
        lerp(0.18, -0.05, k),
        4.25,
        0.95,
        -0.09 - 0.012 * i,
      )
    }
    for (let i = 0; i < 3; i++)
      put(
        TILE.tertial + (i % 2),
        0.3,
        0.6 + 0.13 * i,
        0.74 - 0.075 * i,
        0.6 + 0.12 * i,
        0.86,
        0.135 + i * 0.018,
        [0.55 - 0.42 * i, 0.05 - 0.05 * i],
        -0.06 - 0.05 * i,
        3.9 - 0.5 * i,
        1.0,
        -0.14 + 0.05 * i,
      )
    // 雨覆: 前の縁に近いほど短く、上に重なる
    for (let i = 0; i < 9; i++) {
      const k = i / 8
      put(
        TILE.greater + (i % 2),
        0.19 + 0.02 * k,
        0.05 + 0.1 * i,
        0.46 - 0.03 * k,
        0.02 + 0.105 * i,
        0.5,
        0.165 + i * 0.005,
        [lerp(3.9, 0.35, k), lerp(0.72, 0.2, k)],
        lerp(0.6, 0, k),
        2.0,
        0.72,
        0.05 + 0.004 * i,
      )
    }
    for (let i = 0; i < 8; i++) {
      const k = i / 7
      put(
        TILE.median,
        0.115 + 0.01 * k,
        0.05 + 0.115 * i,
        0.285 - 0.02 * k,
        0.03 + 0.12 * i,
        0.54,
        0.205 + i * 0.004,
        [lerp(3.6, 0.3, k), lerp(0.86, 0.45, k)],
        lerp(0.45, 0, k),
        1.15,
        0.72,
        0.11 + 0.004 * i,
      )
    }
    for (let r = 0; r < 5; r++)
      for (let i = 0; i < 9; i++) {
        const k = i / 8,
          o = r % 2 ? 0.05 : 0
        put(
          TILE.lesser,
          -0.05 + r * 0.028,
          0.02 + 0.11 * i + o,
          0.045 + r * 0.03,
          0.02 + 0.11 * i + o,
          0.4,
          0.262 - r * 0.01,
          [lerp(3.5, 0.2, k) + o, lerp(1.02, 0.75, k) - r * 0.11],
          lerp(0.35, 0, k),
          0.72,
          0.62,
          0.15 - r * 0.006,
        )
      }
    for (let i = 0; i < 6; i++)
      put(
        TILE.scapular,
        0.06 + 0.055 * i,
        0.98 + 0.02 * (i % 2),
        0.27 + 0.062 * i,
        0.93 - 0.02 * i,
        0.7,
        0.235 - i * 0.008,
        [0.15 - i * 0.1, 0.5 - i * 0.35],
        -0.05,
        1.3,
        0.8,
        0.14 - i * 0.012,
      )
    // 裏側と、前の縁の腕
    for (let i = 0; i < 7; i++) {
      const k = i / 6
      put(
        TILE.lining,
        0.2,
        0.2 + 0.08 * i,
        0.42,
        0.2 + 0.08 * i,
        0.4,
        0.02,
        [lerp(4.0, 0.2, k), lerp(0.78, 0.5, k)],
        lerp(0.5, 0, k),
        2.1,
        0.9,
        -0.16,
      )
    }
    const arm: [number, number, number][] = [
      [-0.3, 0.55, 0.3],
      [0.7, 0.62, 0.27],
      [1.9, 0.8, 0.22],
      [3.0, 0.98, 0.18],
      [3.9, 0.92, 0.13],
      [4.6, 0.66, 0.05],
    ]
    m.tube(
      arm.map(([o, c, r], i) => ({ p: mir(folded(0.05 + i * 0.05, 0.2 + i * 0.1, -0.35)), pb: mir(spread(o, c, 0.02)), r })),
      7,
      'arm',
      () => W,
      0.7,
    )
  }
}

function tail(m: Mesh, near: boolean): void {
  const W: Part = [0, 0, 0, 1]
  for (let i = 0; i < 10; i++) {
    const k = (i - 4.5) / 4.5,
      off = 0.03 * (4.5 - Math.abs(i - 4.5)),
      L = 5.0 - 0.28 * (1 - Math.abs(k)),
      card =
        (fan: number, wide: number) =>
        (t: number, e: number): P3 => {
          const a = k * fan,
            l = L * t + 0.2,
            x = Math.sin(a) * l + k * 0.32 + (e * wide * lerp(0.6, 1, t)) / 2
          return [x, TAIL[1] + 0.12 + off - l * 0.055 - x * x * 0.1, TAIL[2] - Math.cos(a) * l]
        }
    m.card(TILE.tail + (i % 2), near ? 4 : 1, W, card(0.055, 0.6), card(0.52, 0.86), [0, 1, 0], [0, 1, 0])
  }
}

function legs(m: Mesh, near: boolean): void {
  for (const s of [-1, 1]) {
    const x = 0.82 * s,
      W = (foot: number): Part => [-1, foot, 0, 0],
      tuck = (z: number, y: number): P3 => [0.62 * s, y, z]
    // すね（羽に埋もれる）→ かかと → 足首
    m.tube(
      [
        { p: [x * 0.8, 3.0, 0.35], r: 0.62 },
        { p: [x * 0.95, 2.45, -0.05], r: 0.44, pb: tuck(-0.4, 2.5) },
        { p: [x, 1.98, -0.45], r: 0.17, pb: tuck(-0.9, 2.2) },
      ],
      near ? 9 : 5,
      'arm',
      (i) => W(i * 0.12),
    )
    m.tube(
      [
        { p: [x, 2.05, -0.52], r: 0.115, pb: tuck(-0.9, 2.2) },
        { p: [x, 1.1, -0.18], r: 0.078, pb: tuck(-1.8, 2.05) },
        { p: [x, 0.28, 0.14], r: 0.085, pb: tuck(-2.7, 1.95) },
        { p: [x, 0.09, 0.22], r: 0.09, pb: tuck(-2.9, 1.92) },
      ],
      near ? 7 : 4,
      'leg',
      (i) => W([0.3, 0.7, 1, 1][i]),
    )
    for (const [a, L] of [
      [0.02, 1.25],
      [0.52, 1.0],
      [-0.52, 1.0],
      [Math.PI, 0.85],
    ] as const) {
      const d: P3 = [Math.sin(a) * s, 0, Math.cos(a)],
        at = (t: number, y: number): P3 => [x + d[0] * L * t, y, 0.22 + d[2] * L * t],
        pb = (t: number): P3 => tuck(-2.95 - t * 0.7, 1.95 - 0.1 * t)
      const pts = [
        [0, 0.1, 0.07],
        [0.32, 0.105, 0.062],
        [0.62, 0.075, 0.055],
        [0.84, 0.07, 0.045],
        [0.9, 0.085, 0.03],
        [1.08, 0.012, 0.006],
      ].map(([t, y, r]) => ({ p: at(t, y), r, pb: pb(t) }))
      m.tube(pts, near ? 6 : 3, 'leg', () => W(1))
    }
  }
}

const SLOTS = 5
/** 1 段ぶん（近い鳥・遠い鳥）の描画。姿勢は配列で渡し、頂点の計算で羽や首を動かす。 */
class Layer {
  readonly mesh: THREE.Mesh
  private readonly data: THREE.Vector4[]
  private readonly geo: THREE.InstancedBufferGeometry

  constructor(
    S: Shading,
    geo: THREE.InstancedBufferGeometry,
    private readonly room: number,
    color: THREE.Texture,
    detail: THREE.Texture,
  ) {
    this.geo = geo
    this.data = Array.from({ length: room * SLOTS * 2 }, () => new THREE.Vector4())
    const arr = uniformArray(this.data),
      part = attribute('part', 'vec4'),
      rotX = (v: N, a: N) => {
        const c = cos(a),
          s = sin(a)
        return vec3(v.x, v.y.mul(c).sub(v.z.mul(s)), v.y.mul(s).add(v.z.mul(c)))
      },
      rotY = (v: N, a: N) => {
        const c = cos(a),
          s = sin(a)
        return vec3(v.x.mul(c).add(v.z.mul(s)), v.y, v.z.mul(c).sub(v.x.mul(s)))
      },
      rotZ = (v: N, a: N) => {
        const c = cos(a),
          s = sin(a)
        return vec3(v.x.mul(c).sub(v.y.mul(s)), v.x.mul(s).add(v.y.mul(c)), v.z)
      }
    const spin = (v: N, k: N, a: N) => {
        const c = cos(a),
          s = sin(a)
        return v
          .mul(c)
          .add(cross(k, v).mul(s))
          .add(k.mul(dot(k, v).mul(float(1).sub(c))))
      },
      quat = (v: N, q: N) => {
        const t = cross(q.xyz, v).mul(2)
        return v.add(t.mul(q.w)).add(cross(q.xyz, t))
      }
    /** 姿勢 o（0 いま、5 ひとつ前）で頂点を動かす。point が false なら向き。 */
    const pose = (o: number, a: N, b: N, point: boolean): N => {
      const i = instanceIndex.mul(SLOTS * 2).add(o),
        P0 = arr.element(i),
        Q = arr.element(i.add(1)),
        H = arr.element(i.add(2)),
        F = arr.element(i.add(3)),
        E = arr.element(i.add(4))
      const leg = select(part.x.lessThan(-0.5), 1, 0),
        head = max(part.x, 0),
        wing = abs(part.z),
        side = part.z,
        open = F.x,
        c = (q: P3) => (point ? vec3(...q) : vec3(0))
      const k = wing.mul(open).add(part.w.mul(open).mul(0.75)).add(leg.mul(E.y))
      let v: N = mix(a, b, k)
      if (point)
        v = v.add(
          attribute('normal', 'vec3').mul(
            E.z
              .mul(0.2)
              .mul(float(1).sub(leg))
              .mul(float(1).sub(part.w))
              .mul(float(1).sub(wing.mul(open)))
              .mul(float(1).sub(head.mul(0.55))),
          ),
        )
      const S0 = vec3(side.mul(SHOULDER[0]), SHOULDER[1], SHOULDER[2]),
        far = smoothstep(0.8, 6.2, abs(positionB.x).sub(SHOULDER[0])),
        flap = side.mul(mix(F.y, F.z, far)).mul(open)
      const w = spin(point ? v.sub(S0) : v, vec3(...AXIS), flap).add(point ? S0 : vec3(0))
      v = mix(v, w, wing)
      v = mix(v, rotX(v.sub(c(TAIL)), E.x).add(c(TAIL)), part.w)
      v = rotY(rotX(rotZ(v.sub(c(NECK)), H.z.mul(head)), H.y.negate().mul(head)), H.x.mul(head)).add(c(NECK))
      const still = v
      v = rotX(v.sub(c(HIP)), H.w).add(c(HIP))
      if (point) v = v.sub(vec3(0, F.w, 0))
      v = mix(v, still, part.y.mul(leg).mul(float(1).sub(E.y)))
      return point ? quat(v.mul(P0.w.mul(0.01)), Q).add(P0.xyz) : quat(v, Q)
    }
    const positionB = attribute('posB', 'vec3')
    const n0 = varying(pose(0, attribute('normal', 'vec3'), attribute('norB', 'vec3'), false)),
      sheet = varying(abs(part.z).add(part.w)),
      open = varying(arr.element(instanceIndex.mul(SLOTS * 2).add(3)).x.mul(abs(part.z)))
    const t = texture(color, uv()).bias(-0.5).toVar(),
      d = texture(detail, uv()).bias(-0.5).toVar()
    const colour = Fn(() => {
      const n = normalize(n0).toVar(),
        away = dot(n, cameraPosition.sub(positionWorld)).lessThan(0).and(sheet.greaterThan(0.5))
      n.assign(select(away, n.negate(), n))
      // 翼の裏は淡い灰色
      const alb = mix(t.rgb, vec3(0.3, 0.27, 0.23), select(away, open.mul(0.55), 0)),
        nm = S.bump(n, uv(), d, 0.85)
      return vec4(
        S.shade({ albedo: alb, rough: d.z, normal: nm, geo: n, ao: d.w, translucency: alb.mul(open.mul(0.4).add(0.05)), bias: 1.2 }),
        t.a,
      )
    })()
    const m = solid('sparrow', colour)
    m.alphaTest = 0.45
    m.positionNode = Fn(() => {
      positionPrevious.assign(pose(SLOTS, positionGeometry, positionB, true))
      return pose(0, positionGeometry, positionB, true)
    })()
    this.mesh = new THREE.Mesh(geo, m)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 6
  }

  write(birds: Bird[], last: Map<Bird, Float32Array>): void {
    this.geo.instanceCount = Math.min(birds.length, this.room)
    this.mesh.visible = birds.length > 0
    birds.slice(0, this.room).forEach((b, i) => {
      const now = state(b),
        old = last.get(b) ?? now
      for (let k = 0; k < SLOTS; k++) {
        this.data[i * SLOTS * 2 + k].fromArray(now, k * 4)
        this.data[i * SLOTS * 2 + SLOTS + k].fromArray(old, k * 4)
      }
    })
  }
}
const state = (b: Bird): Float32Array => {
  const p = b.pose
  return Float32Array.of(
    b.pos.x,
    b.pos.y,
    b.pos.z,
    b.size,
    b.rot.x,
    b.rot.y,
    b.rot.z,
    b.rot.w,
    p.headYaw,
    p.headPitch,
    p.headRoll,
    p.lean,
    p.open,
    p.flap,
    p.lag,
    p.low + 0.38 * (1 - p.tuck),
    p.tail,
    p.tuck,
    p.fluff,
    0,
  )
}

/** 羽の絵を GPU に置く。送り終えたら、元の絵を手放す。 */
function sheet(data: Uint8Array<ArrayBuffer>): THREE.DataTexture {
  const t = new THREE.DataTexture(data, SIZE, SIZE)
  t.onUpdate = () => ((t.image as { data: Uint8Array | null }).data = null)
  t.magFilter = THREE.LinearFilter
  t.minFilter = THREE.LinearMipmapLinearFilter
  t.generateMipmaps = true
  t.anisotropy = 4
  t.needsUpdate = true
  return t
}

/** 雀の群れを描く。2.5 m より近い 5 羽だけ、綿毛まで持つ細かい形にする。 */
export class Sparrows {
  readonly group = new THREE.Group()
  private readonly near: Layer
  private readonly far: Layer
  private readonly last = new Map<Bird, Float32Array>()

  constructor(S: Shading, count: number, plumage: Plumage) {
    const loft = new Loft(),
      [color, detail] = [plumage.color, plumage.detail].map(sheet)
    color.colorSpace = THREE.SRGBColorSpace
    const make = (fine: boolean) => {
      const m = new Mesh()
      body(m, loft, fine)
      wings(m, fine)
      tail(m, fine)
      legs(m, fine)
      return m.build()
    }
    this.near = new Layer(S, make(true), 5, color, detail)
    this.far = new Layer(S, make(false), Math.max(count, 1), color, detail)
    this.group.add(this.near.mesh, this.far.mesh)
  }

  update(birds: Bird[], eye: THREE.Vector3): void {
    const d = birds
        .map((b) => ({ b, d: b.pos.distanceToSquared(eye) }))
        .filter((x) => x.d < 60 * 60)
        .sort((a, b) => a.d - b.d),
      k = d.filter((x) => x.d < 2.5 * 2.5).slice(0, 5).length
    this.near.write(
      d.slice(0, k).map((x) => x.b),
      this.last,
    )
    this.far.write(
      d.slice(k).map((x) => x.b),
      this.last,
    )
    for (const b of birds) this.last.set(b, state(b))
  }
}
