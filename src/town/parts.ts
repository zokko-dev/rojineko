/**
 * 町の部品。pipeline/kit.py の、@part の付いた関数と同じ計算をする。片方を直したら、もう片方も同じに直す。
 * ずれていないことは、npm run world の終わりと tests/town.test.ts で確かめている。
 */
import type { Site } from './pile.ts'
import type { Reader, Table, Value, Vec } from './table.ts'

const { abs, cos, max, min, sin, sqrt, PI } = Math
/** 木目が画像の横方向に走る材と、模様の始まりをずらさない材。 */
const GRAIN_X = new Set(['beam', 'deck', 'hinoki', 'hinoki_dark', 'hinoki_aged', 'planks_new', 'cedar_bark'])
const STILL = new Set(['cblock', 'mortar_white', 'mortar_beige'])

/** 四角い面の 2 枚の三角形。 */
const SQUARE = [0, 1, 2, 0, 2, 3]
/** 縦 rows × 横 cols の升目を三角形に分ける。点は 1 行に cols + 1 個ずつ。 */
function grid(rows: number, cols: number): number[] {
  const out: number[] = [],
    w = cols + 1
  for (let i = 0; i < rows; i++)
    for (let j = 0; j < cols; j++) {
      const k = i * w + j
      out.push(k, k + 1, k + w + 1, k, k + w + 1, k + w)
    }
  return out
}

/** 箱の 12 枚の三角形。角の番号は、1 の位が 1 つめの軸、2 の位が 2 つめ、4 の位が 3 つめの、端（0 か 1）。 */
const CORNERS = [0, 2, 1, 1, 2, 3, 4, 5, 6, 5, 7, 6, 0, 1, 4, 1, 5, 4, 2, 6, 3, 3, 6, 7, 0, 4, 2, 2, 4, 6, 1, 3, 5, 3, 7, 5]
/** 面取りした箱の接続。頂点は、角（0〜7）× 面の軸（0〜2）の 24 個。はじめの 12 枚が 6 つの面で、残りが面取りの帯と角。 */
const BOX = (() => {
  const out: number[] = [],
    id = (corner: number, axis: number) => corner * 3 + axis,
    others = (axis: number) => [0, 1, 2].filter((a) => a !== axis),
    at = (v: number, a: number) => ((((v / 3) | 0) >> a) & 1 ? 1 : -1) * (v % 3 === a ? 1 : 0.8)
  const add = (a: number, b: number, c: number) => {
    const p = (v: number) => [at(v, 0), at(v, 1), at(v, 2)],
      [A, B, C] = [p(a), p(b), p(c)],
      n = [0, 1, 2].map((k) => {
        const [i, j] = [(k + 1) % 3, (k + 2) % 3]
        return (B[i] - A[i]) * (C[j] - A[j]) - (B[j] - A[j]) * (C[i] - A[i])
      }),
      outward = n.reduce((s, v, k) => s + v * (A[k] + B[k] + C[k]), 0) > 0
    out.push(a, ...(outward ? [b, c] : [c, b]))
  }
  const square = (a: number, b: number, c: number, d: number) => {
    add(a, b, c)
    add(a, c, d)
  }
  for (const k of [0, 1, 2]) {
    const [a, b] = others(k)
    for (const s of [0, 1]) {
      const v = (i: number, j: number) => id((s << k) | (i << a) | (j << b), k)
      square(v(0, 0), v(1, 0), v(1, 1), v(0, 1))
    }
  }
  for (const e of [0, 1, 2]) {
    const [a, b] = others(e)
    for (const i of [0, 1])
      for (const j of [0, 1]) {
        const p = (i << a) | (j << b),
          q = p | (1 << e)
        square(id(p, a), id(q, a), id(q, b), id(p, b))
      }
  }
  for (let i = 0; i < 8; i++) add(id(i, 0), id(i, 1), id(i, 2))
  return out
})()
const FACES = BOX.slice(0, 36),
  /** 面取りの帯の頂点と、その三角形が光を借りる面の側の頂点。 */
  BEVEL = BOX.slice(36),
  LENDER = BEVEL.map((v, i) => ((v / 3) | 0) * 3 + (BEVEL[i - (i % 3)] % 3)),
  BEVEL_FACES = BEVEL.map((_, i) => i)

/** 手順の表から、部品を 1 つずつ作る関数。名前は record.py の PARTS と同じ。 */
export function makers(t: Table, site: Site): Record<string, () => void> {
  const { fine } = t.head
  /** 色むら。0 はその場で乱数を引く（undefined）、1 は直前に引いた乱数、ほかは表の値。 */
  const tint = (name: string): Reader<number | undefined> => {
    const c = t.col(name)
    return () => {
      const k = c.next()
      return k === 0 ? undefined : k === 1 ? site.drawn() : (t.head.values[k - 2] as number)
    }
  }
  /** 管の太さ。全体で 1 つか、点ごと。 */
  const thick = (name: string): Reader<Float64Array> => {
    const n = t.col(`${name}.n`),
      r = t.col(name)
    return () => Float64Array.from(r.take(n.next()), (v) => v * fine)
  }
  const mat = (kind: string) => t.name(`${kind}.mat`) as Reader<string>

  const box = {
    mat: mat('box'),
    tag: t.name('box.tag'),
    axes: t.axes('box.eu'),
    p: t.place('box.p'),
    su: t.metres('box.su'),
    sv: t.metres('box.sv'),
    sn: t.metres('box.sn'),
    ch: t.number('box.ch'),
    dens: t.number('box.dens'),
    tint: tint('box.tint'),
    ao: t.number('box.ao'),
    wear: t.value('box.wear'),
    along: t.value('box.along'),
  }
  const corners = new Float64Array(108),
    pick = (a: number, x: number, y: number, z: number) => (a === 0 ? x : a === 1 ? y : z)
  /** 角 p から広がる、面取りした箱。数が多いので、小さな配列を作らずに計算する。 */
  const makeBox = () => {
    const m = box.mat(),
      tag = box.tag(),
      B = box.axes(),
      [px, py, pz] = box.p(),
      su = box.su(),
      sv = box.sv(),
      sn = box.sn(),
      ch = min(box.ch(), min(su, sv, sn) * 0.45),
      dens = box.dens(),
      fixed = box.tint(),
      ao = box.ao(),
      wear = box.wear(),
      grain = (box.along() as number | null) ?? (su >= sv && su >= sn ? 0 : sv >= sn ? 1 : 2),
      still = STILL.has(m),
      ou = still ? 0 : site.draw() * 3,
      ov = still ? 0 : site.draw() * 3,
      cx = px + (su / 2) * B[0] + (sv / 2) * B[3] + (sn / 2) * B[6],
      cy = py + (su / 2) * B[1] + (sv / 2) * B[4] + (sn / 2) * B[7],
      cz = pz + (su / 2) * B[2] + (sv / 2) * B[5] + (sn / 2) * B[8],
      pile = site.pile(m, dens ? 'L' : 'V', max(min(su, sv), min(max(su, sv), sn))),
      bevel = dens > 0 && ch > 0,
      from = pile.room(bevel ? 24 + BEVEL.length : 24),
      cross = GRAIN_X.has(m),
      first = site.charts.length / 3
    for (let k = 0; k < 3; k++) {
      // 面の横と縦の軸と、木目に沿う軸
      const r = k === 0 ? 1 : 0,
        s = k === 2 ? 1 : 2,
        long = grain === k ? r : grain,
        short = long === r ? s : r,
        w = pick(r, su, sv, sn),
        h = pick(s, su, sv, sn),
        hx = su / 2 - (k === 0 ? 0 : ch),
        hy = sv / 2 - (k === 1 ? 0 : ch),
        hz = sn / 2 - (k === 2 ? 0 : ch)
      if (dens) for (let e = 0; e < 2; e++) site.chart(w, h, dens)
      for (let i = 0; i < 8; i++) {
        const x = i & 1 ? hx : -hx,
          y = i & 2 ? hy : -hy,
          z = i & 4 ? hz : -hz,
          out = (i >> k) & 1 ? 1 : -1,
          across = pick(short, x, y, z) + k * 0.37 + ou,
          down = pick(long, x, y, z) + ov,
          v = from + i * 3 + k
        pile.point(
          v,
          cx + x * B[0] + y * B[3] + z * B[6],
          cy + x * B[1] + y * B[4] + z * B[7],
          cz + x * B[2] + y * B[5] + z * B[8],
          B[k * 3] * out,
          B[k * 3 + 1] * out,
          B[k * 3 + 2] * out,
          cross ? down : across,
          cross ? across : down,
        )
        if (dens) pile.light(v, first + k * 2 + ((i >> k) & 1), pick(r, x, y, z) + w / 2, pick(s, x, y, z) + h / 2)
      }
    }
    const hand = (B[1] * B[5] - B[2] * B[4]) * B[6] + (B[2] * B[3] - B[0] * B[5]) * B[7] + (B[0] * B[4] - B[1] * B[3]) * B[8] < 0
    if (bevel) {
      // 光を持つ箱では、面取りの帯が 2 つの面をまたがないよう頂点を分け、帯ごとに 1 つの面の光を使う
      const { pos, nor, uv, lit } = pile
      for (let i = 0; i < BEVEL.length; i++) {
        const a = from + BEVEL[i],
          b = from + 24 + i,
          l = from + LENDER[i]
        for (let c = 0; c < 3; c++) {
          pos[b * 3 + c] = pos[a * 3 + c]
          nor[b * 3 + c] = nor[a * 3 + c]
          lit[b * 3 + c] = lit[l * 3 + c]
        }
        uv[b * 2] = uv[a * 2]
        uv[b * 2 + 1] = uv[a * 2 + 1]
      }
      pile.faces(FACES, from, hand)
      pile.faces(BEVEL_FACES, from + 24, hand)
    } else pile.faces(ch > 0 ? BOX : FACES, from, hand)
    site.finish(pile, from, fixed ?? site.draw(), ao, wear)
    if (!tag) return
    for (let i = 0; i < 36; i++) {
      const e = CORNERS[i],
        x = e & 1 ? su / 2 : -su / 2,
        y = e & 2 ? sv / 2 : -sv / 2,
        z = e & 4 ? sn / 2 : -sn / 2
      corners[i * 3] = cx + x * B[0] + y * B[3] + z * B[6]
      corners[i * 3 + 1] = cy + x * B[1] + y * B[4] + z * B[7]
      corners[i * 3 + 2] = cz + x * B[2] + y * B[5] + z * B[8]
    }
    site.collide(corners, tag)
  }

  const quad = {
    mat: mat('quad'),
    tag: t.name('quad.tag'),
    axes: t.axes('quad.eu'),
    p: t.place('quad.p'),
    w: t.metres('quad.w'),
    h: t.metres('quad.h'),
    dens: t.number('quad.dens'),
    tint: tint('quad.tint'),
    ao: t.number('quad.ao'),
    wear: t.value('quad.wear'),
    rot: t.number('quad.rot'),
    noShift: t.int('quad.uvo.no'),
    shiftU: t.metres('quad.uvo0'),
    shiftV: t.metres('quad.uvo1'),
    holeCount: t.int('quad.holes.n'),
    holes: t.col('quad.holes'),
  }
  /** 穴の端で切った、区切りの位置。 */
  const cuts = (size: number, holes: number[][], a: number) =>
    holes.length
      ? [...new Set([0, size, ...holes.flatMap((h) => [h[a], h[a + 1]].map((v) => min(max(v, 0), size)))])].sort((x, y) => x - y)
      : [0, size]
  /** 角 p から 2 つの向きに広がる長方形。穴は抜く。 */
  const makeQuad = () => {
    const m = quad.mat(),
      tag = quad.tag(),
      B = quad.axes(),
      p = quad.p(),
      w = quad.w(),
      h = quad.h(),
      dens = quad.dens(),
      fixed = quad.tint(),
      ao = quad.ao(),
      wear = quad.wear(),
      turned = quad.rot(),
      [ou, ov] = quad.noShift()
        ? [p[0] * B[0] + p[1] * B[1] + p[2] * B[2], p[0] * B[3] + p[1] * B[4] + p[2] * B[5]]
        : [quad.shiftU(), quad.shiftV()],
      holes = Array.from({ length: quad.holeCount() }, () => Array.from(quad.holes.take(4), (v) => v * t.head.q)),
      chart = dens ? site.chart(w, h, dens) : 0,
      us = cuts(w, holes, 0),
      vs = cuts(h, holes, 2),
      pile = site.pile(m, dens ? 'L' : 'V'),
      from = pile.points,
      solid: number[] = []
    for (let i = 1; i < us.length; i++)
      for (let j = 1; j < vs.length; j++) {
        const a = us[i - 1],
          b = us[i],
          d = vs[j - 1],
          e = vs[j],
          x = (a + b) / 2,
          y = (d + e) / 2
        if (b - a < 1e-6 || e - d < 1e-6 || holes.some((o) => o[0] < x && x < o[1] && o[2] < y && y < o[3])) continue
        const k = pile.room(4)
        for (let n = 0; n < 4; n++) {
          const u = n === 0 || n === 3 ? a : b,
            v = n < 2 ? d : e
          pile.point(
            k + n,
            p[0] + B[0] * u + B[3] * v,
            p[1] + B[1] * u + B[4] * v,
            p[2] + B[2] * u + B[5] * v,
            B[6],
            B[7],
            B[8],
            turned ? ov + v : ou + u,
            turned ? ou + u : ov + v,
          )
          if (dens) pile.light(k + n, chart, u, v)
        }
        pile.faces(SQUARE, k)
        if (tag) for (const n of SQUARE) for (let c = 0; c < 3; c++) solid.push(pile.pos[(k + n) * 3 + c])
      }
    if (from === pile.points) return
    site.finish(pile, from, fixed ?? site.draw(), ao, wear)
    site.collide(solid, tag)
  }

  const face = {
    mat: mat('face'),
    tag: t.name('face.tag'),
    axes: t.axes('face.eu'),
    pts: t.points('face.pts', 3),
    dens: t.number('face.dens'),
    tint: tint('face.tint'),
    wear: t.value('face.wear'),
    own: t.number('face.own'),
  }
  /** 凸多角形。 */
  const makeFace = () => {
    const m = face.mat(),
      tag = face.tag(),
      // 向きは、模様の横方向と、面の向き。3 つめの、前の 2 つに直角な向きは、模様の縦方向の逆
      [a, b, c, nx, ny, nz, d, e, f] = face.axes(),
      pts = face.pts(),
      dens = face.dens(),
      fixed = face.tint(),
      wear = face.wear(),
      own = face.own(),
      n = pts.length / 3,
      us = new Float64Array(n),
      vs = new Float64Array(n)
    for (let i = 0; i < n; i++) {
      const [x, y, z] = pts.subarray(i * 3, i * 3 + 3)
      us[i] = x * a + y * b + z * c
      vs[i] = -(x * d + y * e + z * f)
    }
    const u0 = min(...us),
      v0 = min(...vs),
      chart = dens ? site.chart(max(...us) - u0, max(...vs) - v0, dens) : 0,
      pile = site.pile(m, dens ? 'L' : 'V'),
      from = pile.room(n),
      fan: number[] = []
    for (let i = 0; i < n; i++) {
      pile.point(from + i, pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2], nx, ny, nz, us[i] - (own && us[0]), vs[i] - (own && vs[0]))
      if (dens) pile.light(from + i, chart, us[i] - u0, vs[i] - v0)
      if (i > 1) fan.push(0, i - 1, i)
    }
    pile.faces(fan, from)
    site.finish(pile, from, fixed ?? site.draw(), 1, wear)
    if (tag)
      site.collide(
        fan.flatMap((i) => [...pts.subarray(i * 3, i * 3 + 3)]),
        tag,
      )
  }

  const unit = (x: number, y: number, z: number): Vec => {
    const l = sqrt(x * x + y * y + z * z) + 1e-12
    return [x / l, y / l, z / l]
  }
  /** 断面の円の、角度・cos・sin。同じ物を何度も使う。 */
  const rings = new Map<string, Float64Array>()
  const ring = (seg: number, a0 = 0, a1 = 2 * PI): Float64Array => {
    const key = `${seg} ${a0} ${a1}`
    let r = rings.get(key)
    if (!r) {
      rings.set(key, (r = new Float64Array(seg * 3 + 3)))
      for (let i = 0; i <= seg; i++) {
        const h = a0 + ((a1 - a0) * i) / seg
        r.set([h, cos(h), sin(h)], i * 3)
      }
    }
    return r
  }
  const grids = new Map<string, number[]>(),
    net = (rows: number, cols: number): number[] => {
      const key = `${rows} ${cols}`
      let g = grids.get(key)
      if (!g) grids.set(key, (g = grid(rows, cols)))
      return g
    }

  /** 折れ線に沿う管。arc があれば断面を開き、内側の面も作る。 */
  const pipe = (
    m: string,
    pts: Float64Array,
    radius: Float64Array,
    seg: number,
    caps: boolean,
    fixed: number | undefined,
    ao: number,
    arc: number[] | null,
    wear: Value,
    size?: number,
  ) => {
    const n = pts.length / 3,
      r = (i: number) => radius[radius.length > 1 ? i : 0],
      wide = max(...radius),
      pile = site.pile(m, 'V', size ?? 2 * wide),
      leg = (i: number) => unit(pts[i * 3 + 3] - pts[i * 3], pts[i * 3 + 4] - pts[i * 3 + 1], pts[i * 3 + 5] - pts[i * 3 + 2]),
      round = arc ? ring(seg, arc[0], arc[1]) : ring(seg),
      row = seg + 1,
      from = pile.room(n * row),
      side: Vec[] = [],
      way: Vec[] = []
    for (let i = 0; i < n; i++) {
      if (i === 0) way.push(leg(0))
      else if (i === n - 1) way.push(leg(n - 2))
      else {
        const [a, b] = [leg(i), leg(i - 1)]
        way.push(unit(a[0] + b[0], a[1] + b[1], a[2] + b[2]))
      }
    }
    // 断面の向き。前の点の向きを引きつぐので、ねじれない
    const [sx, sy, sz] = way[0]
    let [ax, ay, az] = abs(sz) < 0.9 ? unit(-sy, sx, 0) : unit(0, -sz, sy),
      along = 0
    for (let i = 0; i < n; i++) {
      const [tx, ty, tz] = way[i],
        d = ax * tx + ay * ty + az * tz,
        x = pts[i * 3],
        y = pts[i * 3 + 1],
        z = pts[i * 3 + 2],
        w = r(i)
      ;[ax, ay, az] = unit(ax - tx * d, ay - ty * d, az - tz * d)
      const bx = ty * az - tz * ay,
        by = tz * ax - tx * az,
        bz = tx * ay - ty * ax
      side.push([ax, ay, az])
      if (i) along += sqrt((x - pts[i * 3 - 3]) ** 2 + (y - pts[i * 3 - 2]) ** 2 + (z - pts[i * 3 - 1]) ** 2)
      for (let s = 0; s <= seg; s++) {
        const c = round[s * 3 + 1],
          e = round[s * 3 + 2],
          nx = c * ax + e * bx,
          ny = c * ay + e * by,
          nz = c * az + e * bz
        pile.point(from + i * row + s, x + nx * w, y + ny * w, z + nz * w, nx, ny, nz, round[s * 3] * max(wide, 0.02), along)
      }
    }
    const body = net(n - 1, seg)
    pile.faces(body, from)
    if (arc) {
      const back = pile.room(n * row),
        { pos, nor, uv } = pile
      pos.copyWithin(back * 3, from * 3, back * 3)
      uv.copyWithin(back * 2, from * 2, back * 2)
      for (let i = from * 3; i < back * 3; i++) nor[i + n * row * 3] = -nor[i]
      pile.faces(body, back, true)
      site.finish(pile, from, fixed ?? site.draw(), ao, wear, back)
      site.finish(pile, back, fixed ?? site.draw(), ao * 0.7, wear)
      return
    }
    // 端のふた。側面を仕上げると底上げされるので、先に点を写しておく
    const ends = caps ? [0, n - 1].filter((i) => r(i) > 0.004) : [],
      rims = ends.map((i) => pile.pos.slice((from + i * row) * 3, (from + i * row + seg) * 3))
    site.finish(pile, from, fixed ?? site.draw(), ao, wear)
    ends.forEach((i, e) => {
      const at = pile.room(seg + 1),
        sign = i ? 1 : -1,
        [tx, ty, tz] = way[i].map((v) => v * sign),
        [x, y, z] = [pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2]],
        [px, py, pz] = side[i],
        [wx, wy, wz] = way[i],
        [qx, qy, qz] = [wy * pz - wz * py, wz * px - wx * pz, wx * py - wy * px],
        fan: number[] = []
      pile.point(at, x, y, z, tx, ty, tz, 0, 0)
      for (let s = 0; s < seg; s++) {
        const X = rims[e][s * 3],
          Y = rims[e][s * 3 + 1],
          Z = rims[e][s * 3 + 2],
          next = 1 + ((s + 1) % seg),
          u = (X - x) * px + (Y - y) * py + (Z - z) * pz,
          v = (X - x) * qx + (Y - y) * qy + (Z - z) * qz
        pile.point(at + 1 + s, X, Y, Z, tx, ty, tz, u, v)
        fan.push(0, i ? 1 + s : next, i ? next : 1 + s)
      }
      pile.faces(fan, at)
      site.finish(pile, at, fixed ?? site.draw(), ao, wear)
    })
  }
  const tube = {
    mat: mat('tube'),
    pts: t.points('tube.pts', 3),
    r: thick('tube.r'),
    seg: t.number('tube.seg'),
    caps: t.number('tube.caps'),
    tint: tint('tube.tint'),
    ao: t.number('tube.ao'),
    arc: t.value('tube.arc'),
    wear: t.value('tube.wear'),
    size: t.value('tube.size'),
  }
  const makeTube = () =>
    pipe(
      tube.mat(),
      tube.pts(),
      tube.r(),
      tube.seg(),
      tube.caps() > 0,
      tube.tint(),
      tube.ao(),
      tube.arc() as number[] | null,
      tube.wear(),
      (tube.size() as number | null) ?? undefined,
    )

  const wire = {
    mat: mat('wire'),
    a: t.place('wire.a'),
    b: t.place('wire.b'),
    sag: t.metres('wire.sag'),
    r: thick('wire.r'),
    n: t.number('wire.n'),
  }
  /** たるんだ電線。 */
  const makeWire = () => {
    const m = wire.mat(),
      a = wire.a(),
      b = wire.b(),
      sag = wire.sag(),
      r = wire.r(),
      n = wire.n(),
      pts = new Float64Array(n * 3)
    for (let i = 0; i < n; i++) {
      const f = i / (n - 1)
      for (let k = 0; k < 3; k++) pts[i * 3 + k] = a[k] + (b[k] - a[k]) * f
      pts[i * 3 + 2] -= 4 * sag * f * (1 - f)
    }
    pipe(m, pts, r, 5, false, 0.5, 1, null, 0)
  }

  const lathe = {
    mat: mat('lathe'),
    prof: t.points('lathe.prof', 2),
    c: t.place('lathe.c'),
    seg: t.number('lathe.seg'),
    tint: tint('lathe.tint'),
    wear: t.value('lathe.wear'),
  }
  /** 輪郭を回した形。 */
  const makeLathe = () => {
    const m = lathe.mat(),
      prof = lathe.prof(),
      [cx, cy, cz] = lathe.c(),
      seg = lathe.seg(),
      fixed = lathe.tint(),
      wear = lathe.wear(),
      size = 2 * prof.reduce((w, v, i) => (i % 2 ? w : max(w, v)), 0),
      round = ring(seg)
    let along = 0
    for (let i = 0; i + 3 < prof.length; i += 2) {
      const [r0, z0, r1, z1] = prof.subarray(i, i + 4),
        d = sqrt((r1 - r0) ** 2 + (z1 - z0) ** 2)
      if (d < 1e-6) continue
      const pile = site.pile(m, 'V', size),
        from = pile.room(2 * seg + 2),
        [nr, nz, rm] = [(z1 - z0) / d, -(r1 - r0) / d, max(r0, r1)]
      for (let s = 0; s <= seg; s++) {
        const h = round[s * 3],
          c = round[s * 3 + 1],
          e = round[s * 3 + 2]
        pile.point(from + s, cx + c * r0, cy + e * r0, cz + z0, c * nr, e * nr, nz, h * rm, along)
        pile.point(from + seg + 1 + s, cx + c * r1, cy + e * r1, cz + z1, c * nr, e * nr, nz, h * rm, along + d)
      }
      pile.faces(net(1, seg), from)
      site.finish(pile, from, fixed ?? site.draw(), 1, wear)
      along += d
    }
  }

  const mesh = {
    mat: mat('add'),
    pos: t.points('add.pos', 3),
    nor: t.points('add.nor', 3, 1e-3),
    uv: t.points('add.uv', 2, fine),
    dark: t.int('add.lc.no'),
    back: t.int('add.lc.back'),
    lc: t.points('add.lc', 2),
    triCount: t.int('add.tri.n'),
    tri: t.col('add.tri'),
    tint: tint('add.tint'),
    ao: t.number('add.ao'),
    wearCount: t.int('add.wear.n'),
    wears: t.col('add.wear.of'),
    wear: t.value('add.wear'),
    size: t.number('add.size'),
  }
  /** 点の一覧で渡された形。 */
  const makeMesh = () => {
    const m = mesh.mat(),
      pos = mesh.pos(),
      nor = mesh.nor(),
      uv = mesh.uv(),
      dark = mesh.dark(),
      chart = dark ? 0 : site.charts.length / 3 - mesh.back(),
      lc = dark ? null : mesh.lc(),
      tri = mesh.tri.take(mesh.triCount() * 3),
      fixed = mesh.tint(),
      ao = mesh.ao(),
      each = mesh.wearCount(),
      wear = each ? Float64Array.from(mesh.wears.take(each), (v) => v / 255) : mesh.wear(),
      pile = site.pile(m, lc ? 'L' : 'V', mesh.size()),
      n = pos.length / 3,
      from = pile.room(n)
    for (let i = 0; i < n; i++) {
      const j = nor.length > 3 ? i * 3 : 0
      pile.point(from + i, pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2], nor[j], nor[j + 1], nor[j + 2], uv[i * 2], uv[i * 2 + 1])
      if (lc) pile.light(from + i, chart, lc[i * 2], lc[i * 2 + 1])
    }
    pile.faces(tri, from)
    site.finish(pile, from, fixed ?? site.draw(), ao, wear)
  }

  const waves = {
    mat: mat('waves'),
    tag: t.name('waves.tag'),
    A: t.place('waves.A'),
    axes: t.axes('waves.eu'),
    L: t.metres('waves.L'),
    S: t.metres('waves.S'),
    m: t.number('waves.m'),
    pitch: t.number('waves.pitch'),
    amp: t.number('waves.amp'),
    dens: t.number('waves.dens'),
  }
  /** 波板。表は焼いた光を持ち、裏は光の格子で照らす。 */
  const makeWaves = () => {
    const m = waves.mat(),
      tag = waves.tag(),
      A = waves.A(),
      [ex, ey, ez, sx, sy, sz, nx, ny, nz] = waves.axes(),
      L = waves.L(),
      S = waves.S(),
      n = waves.m(),
      pitch = waves.pitch(),
      amp = waves.amp(),
      chart = site.chart(L, S, waves.dens()),
      row = n + 1,
      front = site.pile(m, 'L'),
      back = site.pile(m, 'V'),
      f = front.room(2 * row),
      b = back.room(2 * row)
    for (let j = 0; j < 2; j++)
      for (let i = 0; i <= n; i++) {
        const u = (L * i) / n,
          s = j * S,
          h = amp * sin((2 * PI * u) / pitch),
          slope = ((amp * 2 * PI) / pitch) * cos((2 * PI * u) / pitch),
          [x, y, z] = [A[0] + ex * u + nx * h + sx * s, A[1] + ey * u + ny * h + sy * s, A[2] + ez * u + nz * h + sz * s],
          [p, q, r] = unit(nx - ex * slope, ny - ey * slope, nz - ez * slope),
          k = j * row + i
        front.point(f + k, x, y, z, p, q, r, u, s)
        front.light(f + k, chart, u, s)
        back.point(b + k, x - nx * 0.002, y - ny * 0.002, z - nz * 0.002, -p, -q, -r, u, s)
      }
    front.faces(net(1, n), f)
    back.faces(net(1, n), b, true)
    site.finish(front, f, 0.5, 1, 0)
    site.finish(back, b, 0.5, 0.6, 0)
    const corner = (u: number, s: number) => [A[0] + ex * u + sx * s, A[1] + ey * u + sy * s, A[2] + ez * u + sz * s],
      [a, c] = [corner(0, 0), corner(L, S)]
    site.collide([...a, ...corner(L, 0), ...c, ...a, ...c, ...corner(0, S)], tag)
  }

  const edge = { P: t.points('stone_edge.P', 3), C: t.place('stone_edge.C') }
  /** 飛石の、落とした縁と側面。 */
  const makeEdge = () => {
    const P = edge.P(),
      [cx, cy] = edge.C(),
      n = P.length / 3,
      pile = site.pile('stone', 'V'),
      from = pile.room(n * 6)
    for (let i = 0; i < n; i++) {
      const at = from + i * 6,
        ends = [i, (i + 1) % n].map((j) => {
          const [x, y, z] = P.subarray(j * 3, j * 3 + 3)
          return { x, y, z, out: unit(x - cx, y - cy, 0) }
        })
      ends.forEach(({ x, y, z, out: [nx, ny] }, e) => {
        const [ix, iy] = [cx + (x - cx) * 0.9, cy + (y - cy) * 0.9]
        pile.point(at + e, x, y, z - 0.08, nx, ny, 0, x, y - 0.1)
        pile.point(at + 3 - e, x, y, z - 0.02, ...unit(nx, ny, 1), x, y)
        pile.point(at + 5 - e, ix, iy, z, 0, 0, 1, ix, iy)
      })
      pile.faces([0, 1, 2, 0, 2, 3, 3, 2, 4, 3, 4, 5], at)
    }
    site.finish(pile, from, 0.5, 1, 0)
  }

  const sticker = {
    mat: mat('sticker'),
    p: t.place('sticker.p'),
    axes: t.axes('sticker.eu'),
    w: t.metres('sticker.w'),
    h: t.metres('sticker.h'),
    r: t.value('sticker.r') as Reader<number[]>,
    ao: t.number('sticker.ao'),
  }
  /** 画像の範囲を貼った長方形。 */
  const makeSticker = () => {
    const pile = site.pile(sticker.mat(), 'V'),
      p = sticker.p(),
      B = sticker.axes(),
      w = sticker.w(),
      h = sticker.h(),
      r = sticker.r(),
      from = pile.room(4)
    for (let i = 0; i < 4; i++) {
      const [a, b] = [i === 0 || i === 3 ? 0 : 1, i < 2 ? 0 : 1],
        [x, y, z] = [0, 1, 2].map((k) => p[k] + B[k] * w * a + B[3 + k] * h * b)
      pile.point(from + i, x, y, z, B[6], B[7], B[8], r[a * 2], r[1 + b * 2])
    }
    pile.faces(SQUARE, from)
    site.finish(pile, from, 0.5, sticker.ao(), 0)
  }

  const drapery = {
    mat: mat('drapery'),
    p: t.place('drapery.p'),
    axes: t.axes('drapery.eu'),
    w: t.metres('drapery.w'),
    h: t.metres('drapery.h'),
    nx: t.number('drapery.nx'),
    ny: t.number('drapery.ny'),
    amp: t.number('drapery.amp'),
    a: t.value('drapery.a') as Reader<number[]>,
    r: t.value('drapery.r') as Reader<number[] | null>,
    sway: t.number('drapery.sway'),
  }
  /** つるした布。しわの波を付け、表と裏の 2 枚を作る。 */
  const makeDrapery = () => {
    const pile = site.pile(drapery.mat(), 'V'),
      p = drapery.p(),
      [ex, ey, ez] = drapery.axes(),
      w = drapery.w(),
      h = drapery.h(),
      nx = drapery.nx(),
      ny = drapery.ny(),
      amp = drapery.amp(),
      a = drapery.a(),
      r = drapery.r(),
      sway = drapery.sway(),
      n = nx * ny,
      at = new Float64Array(n * 3),
      wear = new Float64Array(n),
      faces: number[] = []
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const u = i / (nx - 1),
          v = j / (ny - 1),
          k = j * nx + i,
          q = amp * v * (sin(u * 9 + a[0]) + 0.6 * sin(u * 17 + a[1] + v * 2)) + min(0.012, amp) * sin(u * 30 + a[2]) * (1 - v * 0.4)
        at.set([p[0] + u * w * ex + q * ey, p[1] + u * w * ey - q * ex, p[2] + u * w * ez - v * h], k * 3)
        wear[k] = v * sway
        if (i && j) {
          const b = k - nx - 1
          faces.push(b, b + nx, b + nx + 1, b, b + nx + 1, b + 1)
        }
      }
    // 隣の点との差から、面の向きを出す
    const step = (i: number, n: number, k: number, by: number, c: number) => {
      const [lo, hi] = [max(i - 1, 0), min(i + 1, n - 1)]
      return (at[(k + (hi - i) * by) * 3 + c] - at[(k + (lo - i) * by) * 3 + c]) / (hi - lo)
    }
    for (const s of [1, -1]) {
      const from = pile.room(n)
      for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++) {
          const k = j * nx + i,
            [ax, ay, az, bx, by, bz] = [0, 1, 2, 3, 4, 5].map((c) => (c < 3 ? step(j, ny, k, nx, c) : step(i, nx, k, 1, c - 3))),
            [X, Y, Z] = unit(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx),
            [u, v] = [i / (nx - 1), j / (ny - 1)],
            o = 0.001 * s
          pile.point(
            from + k,
            at[k * 3] + X * o,
            at[k * 3 + 1] + Y * o,
            at[k * 3 + 2] + Z * o,
            X * s,
            Y * s,
            Z * s,
            r ? r[0] + (r[2] - r[0]) * (s > 0 ? u : 1 - u) : u * w,
            r ? r[3] + (r[1] - r[3]) * v : -v * h,
          )
        }
      pile.faces(faces, from, s < 0)
      site.finish(pile, from, 0.5, 1, wear)
    }
  }

  const paper = {
    p: t.place('paper.p'),
    r: t.metres('paper.r'),
    h: t.metres('paper.h'),
    rc: t.value('paper.rc') as Reader<number[]>,
    swing: t.number('paper.swing'),
  }
  /** 提灯の、紙の胴。 */
  const makePaper = () => {
    const pile = site.pile('noren', 'V', 0.3),
      p = paper.p(),
      r = paper.r(),
      h = paper.h(),
      rc = paper.rc(),
      swing = paper.swing(),
      [m, n] = [14, 9],
      round = ring(m),
      from = pile.room(n * (m + 1)),
      wear = new Float64Array(n * (m + 1))
    for (let i = 0; i < n; i++) {
      const f = i / (n - 1),
        wide = r * sqrt(min(max(1 - ((f - 0.5) / 0.5) ** 2 * 0.72, 0), 1))
      for (let s = 0; s <= m; s++) {
        const [a, c, d] = round.subarray(s * 3, s * 3 + 3),
          k = i * (m + 1) + s
        pile.point(
          from + k,
          p[0] + c * wide,
          p[1] + d * wide,
          p[2] - (1 - f) * h,
          ...unit(c, d, (f - 0.5) * 0.9),
          rc[0] + ((rc[2] - rc[0]) * a) / (2 * PI),
          rc[1] + (rc[3] - rc[1]) * f,
        )
        wear[k] = (1 - f) * swing
      }
    }
    pile.faces(net(n - 1, m), from)
    site.finish(pile, from, 0.5, 1, wear)
  }

  const stripe = {
    mat: mat('stripe'),
    p: t.place('stripe.p'),
    axes: t.axes('stripe.eu'),
    w: t.metres('stripe.w'),
    depth: t.metres('stripe.depth'),
    drop: t.metres('stripe.drop'),
  }
  /** 日よけの縞 1 本。軽くたるんだ屋根と、丸く切った前垂れを、表と裏の 2 枚ずつ作る。 */
  const makeStripe = () => {
    const pile = site.pile(stripe.mat(), 'V'),
      p = stripe.p(),
      [ex, ey, ez, nx, ny, nz] = stripe.axes(),
      w = stripe.w(),
      depth = stripe.depth(),
      drop = stripe.drop(),
      [sx, sy, sz] = unit(-nx * depth, -ny * depth, drop - nz * depth),
      L = sqrt(depth * depth + drop * drop),
      [ux, uy, uz] = unit(ey * sz - ez * sy, ez * sx - ex * sz, ex * sy - ey * sx)
    /** cols 列 × 2 段の面。place は点の位置と模様の座標を返す。 */
    const sheet = (
      cols: number,
      place: (i: number, j: number) => number[],
      out: Vec,
      side: number,
      ao: number,
      wear: Value | Float64Array,
    ) => {
      const from = pile.room(cols * 2),
        faces: number[] = []
      for (let j = 0; j < 2; j++)
        for (let i = 0; i < cols; i++) {
          const [x, y, z, u, v] = place(i, j),
            o = 0.001 * side
          pile.point(from + j * cols + i, x + out[0] * o, y + out[1] * o, z + out[2] * o, out[0] * side, out[1] * side, out[2] * side, u, v)
          if (i && !j) faces.push(i - 1, cols + i - 1, cols + i, i - 1, cols + i, i)
        }
      pile.faces(faces, from, side < 0)
      site.finish(pile, from, 0.5, ao, wear)
    }
    const roof = (i: number, j: number) => {
      const d = (i / 4) * L,
        sag = 0.025 * sin((PI * i) / 4),
        u = j * w
      return [p[0] + ex * u + d * sx - sag * ux, p[1] + ey * u + d * sy - sag * uy, p[2] + ez * u + d * sz - sag * uz, u, d]
    }
    const hem = (i: number, j: number) => {
      const u = (i / 6) * w,
        low = j * (0.13 + 0.06 * sin((PI * i) / 6))
      return [p[0] + u * ex, p[1] + u * ey, p[2] + u * ez - low, u, -low]
    }
    const loose = Float64Array.from({ length: 14 }, (_, i) => (i < 7 ? 0 : 0.28))
    for (const s of [1, -1]) sheet(5, roof, [ux, uy, uz], s, s > 0 ? 1 : 0.8, 0)
    for (const s of [1, -1]) sheet(7, hem, [nx, ny, nz], s, 1, loose)
  }

  const collide = { tag: t.name('collide.tag'), tri: solids(t, 'collide.tri') },
    chart = { w: t.metres('chart.w'), h: t.metres('chart.h'), dens: t.number('chart.dens') }
  return {
    box: makeBox,
    quad: makeQuad,
    face: makeFace,
    tube: makeTube,
    wire: makeWire,
    lathe: makeLathe,
    add: makeMesh,
    waves: makeWaves,
    stone_edge: makeEdge,
    sticker: makeSticker,
    drapery: makeDrapery,
    paper: makePaper,
    stripe: makeStripe,
    collide: () => {
      const tag = collide.tag()
      site.collide(collide.tri(), tag)
    },
    chart: () => void site.chart(chart.w(), chart.h(), chart.dens()),
  }
}

/** 当たり判定の三角形。箱は 2 つの角だけ、ほかは点の一覧と番号で書いてある。戻り値は、三角形ごとに 9 つの座標。 */
export function solids(t: Table, name: string, q?: number): Reader<Float64Array> {
  const count = t.int(`${name}.faces`),
    back = t.col(`${name}.back`),
    points = t.points(name, 3, q)
  return () => {
    const n = count() * 3,
      pts = points(),
      out = new Float64Array((n || CORNERS.length) * 3)
    let next = 0
    for (let i = 0; i < out.length; i += 3) {
      if (n) {
        // 番号は、次に初めて使う番号から、いくつ戻るか
        const v = next - back.next()
        if (v === next) next++
        for (let a = 0; a < 3; a++) out[i + a] = pts[v * 3 + a]
      } // 箱の角は、番号の 2 進の桁ごとに、どちらの点の座標を使うかを表す
      else for (let a = 0; a < 3; a++) out[i + a] = pts[((CORNERS[i / 3] >> a) & 1) * 3 + a]
    }
    return out
  }
}
