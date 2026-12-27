import { Euler, Matrix4, Vector3 } from 'three'
import { clamp, lerp, step } from '../core/math'
import { Rng } from '../core/rng'

/**
 * キャベツの形。葉を 1 枚ずつ重ねた玉で、つぶれ方の段階ごとに、同じ頂点の位置を持つ。描くときに 2 つの段階の間をつなぐ。
 * 長さは玉の半径を 1 とし、株元を原点、上を +y とする。描画には触れない。
 */

/** つぶれ方の段階。0 もとのまま、1 へこむ、2 つぶれて開く、3 ばらばら。 */
export const STAGES = 4

export interface Morph {
  count: number
  /** 段階ごとの、位置（x・y・z）と、まわりに空をさえぎられていない度合い（w）。頂点の順に 4 つずつ。 */
  pos: Float32Array[]
  /** 段階ごとの向き（x・y・z）と、余り。 */
  nor: Float32Array[]
  /** 葉の絵の番地。切り口では、芯からの距離と高さ。 */
  uv: Float32Array
  /** 緑の濃さ（0 芯の白 〜 1 外葉）、面の種類（0 葉、0.25 玉の中に隠れているかけら、1 芯、2 土）、つぶれるときに跳ねる高さ、葉ごとの乱数。 */
  look: Float32Array
  index: Uint32Array
}

/** 葉 1 枚ぶんの曲面。a は葉の幅（-1〜1）、b は付け根から先（0〜1）。 */
type Pose = (a: number, b: number) => Vector3
type Look = [green: number, kind: number, hop: number, tone: number]

const { PI, abs, cos, exp, hypot, max, min, sin } = Math
/** 切れ目のない、ゆるやかなでこぼこ（-1〜1）。葉のしわに使う。 */
const wrinkle = (x: number, y: number, k: number): number =>
  (sin(x * 2.3 + k * 1.7 + sin(y * 1.9 + k) * 1.3) * sin(y * 2.7 - k * 2.3 + sin(x * 1.6) * 1.1) +
    0.5 * sin(x * 5.1 - k + sin(y * 4.3) * 0.8) * sin(y * 5.9 + k * 3.1)) /
  1.5

class Builder {
  private readonly pos: number[][] = Array.from({ length: STAGES }, () => [])
  private readonly nor: number[][] = Array.from({ length: STAGES }, () => [])
  private readonly uv: number[] = []
  private readonly look: number[] = []
  private readonly idx: number[] = []

  /** 段階ごとの曲面から、升目の面を 1 枚作る。 */
  sheet(na: number, nb: number, poses: Pose[], look: Look, sky: (p: Vector3, stage: number) => number, flip = false): void {
    const base = this.uv.length / 2,
      w = na + 1,
      A = (i: number) => (i / na) * 2 - 1,
      du = new Vector3(),
      dv = new Vector3()
    poses.forEach((pose, k) => {
      const P: Vector3[] = []
      for (let j = 0; j <= nb; j++) for (let i = 0; i <= na; i++) P.push(pose(A(i), j / nb))
      const at = (i: number, j: number) => P[clamp(j, 0, nb) * w + clamp(i, 0, na)]
      for (let j = 0; j <= nb; j++)
        for (let i = 0; i <= na; i++) {
          const p = at(i, j)
          du.subVectors(at(i + 1, j), at(i - 1, j))
          dv.subVectors(at(i, j + 1), at(i, j - 1))
          dv.cross(du)
          // 軸の上などでは点が 1 か所に集まって向きが求まらないので、1 つ内側の升で求める。それでもだめなら上向きにする
          for (const [x, y] of [
            [i + 1, j],
            [i, j - 1],
            [i - 1, j],
          ]) {
            if (dv.lengthSq() > 1e-12) break
            du.subVectors(at(x + 1, y), at(x - 1, y))
            dv.subVectors(at(x, y + 1), at(x, y - 1)).cross(du)
          }
          if (dv.lengthSq() > 1e-12) dv.normalize()
          else dv.set(0, 1, 0)
          if (flip) dv.negate()
          this.pos[k].push(p.x, p.y, p.z, sky(p, k))
          this.nor[k].push(dv.x, dv.y, dv.z, 0)
        }
    })
    for (let j = 0; j <= nb; j++) for (let i = 0; i <= na; i++) this.uv.push(i / na, j / nb)
    for (let i = 0; i < w * (nb + 1); i++) this.look.push(...look)
    for (let j = 0; j < nb; j++)
      for (let i = 0; i < na; i++) {
        const a = base + j * w + i
        if (flip) this.idx.push(a, a + 1, a + w + 1, a, a + w + 1, a + w)
        else this.idx.push(a, a + w + 1, a + 1, a, a + w, a + w + 1)
      }
  }

  done(): Morph {
    const f = (q: number[]) => new Float32Array(q)
    return {
      count: this.uv.length / 2,
      pos: this.pos.map(f),
      nor: this.nor.map(f),
      uv: f(this.uv),
      look: f(this.look),
      // 玉、上の外葉、下の外葉の順に、上にある物から並べ直す。隠れる所の色の計算を省くため
      index: new Uint32Array(
        Array.from({ length: this.idx.length / 3 }, (_, i) => this.idx.slice(this.idx.length - 3 * i - 3, this.idx.length - 3 * i)).flat(),
      ),
    }
  }
}

/** 幅の移り変わり。付け根が細く、まん中より先が広く、先は丸い。 */
const wide = (b: number): number => (b < 0.56 ? lerp(0.3, 1, step(-0.12, 0.56, b)) : Math.sqrt(max(0.004, 1 - ((b - 0.56) / 0.44) ** 2.3)))

/** 葉の縁の、虫食いのようなぎざぎざ。まん中では 1、縁へ近づくほど幅が乱れる。 */
const ragged = (a: number, b: number, k: number): number =>
  1 - 0.13 * a ** 6 * (0.5 + 0.5 * Math.sin(b * 61 + k * 7 + Math.sign(a) * 2)) * (0.5 + 0.5 * Math.sin(b * 23 + k * 3))
/** 葉先の、同じようなぎざぎざ。長さを少し縮める。 */
const notched = (a: number, b: number, k: number): number => b * (1 - 0.05 * b ** 8 * (1 + Math.sin(a * 17 + k * 5) * Math.sin(a * 7 + k)))

/** 升目の行を葉先に寄せて、丸い先を細かく描く。 */
const toTip = (b: number): number => 0.4 * b + 0.6 * sin((b * PI) / 2)

/** 葉の中心線。s は付け根からの長さ、angle(s) はその場所の傾き（ラジアン）。戻り値は、外への距離と高さと傾き。 */
function spine(length: number, angle: (s: number) => number, out: number, up: number): (b: number) => [number, number, number] {
  const N = 40,
    line: [number, number, number][] = [[out, up, angle(0)]]
  for (let i = 1; i <= N; i++) {
    const [r, y] = line[i - 1],
      t = angle(((i - 0.5) / N) * length)
    line.push([r + (cos(t) * length) / N, y + (sin(t) * length) / N, t])
  }
  return (b) => {
    const x = clamp(b, 0, 1) * N,
      i = min(N - 1, Math.floor(x)),
      t = x - i,
      p = line[i],
      q = line[i + 1]
    return [lerp(p[0], q[0], t), lerp(p[1], q[1], t), lerp(p[2], q[2], t)]
  }
}

/** 中心線に沿って、幅を持たせた葉。cup は縁の持ち上がり、frill は縁の波。 */
function blade(line: (b: number) => [number, number, number], turn: number, W: number, cup: number, frill: number, k: number): Pose {
  const c = cos(turn),
    s = sin(turn)
  return (a, row) => {
    const b = notched(a, toTip(row), k),
      [r, y, t] = line(b),
      w = a * W * wide(b) * ragged(a, b, k),
      m = abs(a),
      lift = cup * a * a * W + frill * m ** 3 * sin(b * 23 + a * 2 + k * 5) + 0.035 * wrinkle(a * 3, b * 5, k) * step(0, 0.3, b),
      // 葉の面に垂直な向き（中心線の傾きに直角で、上か内側）
      R = r - sin(t) * lift,
      Y = y + cos(t) * lift
    return new Vector3(c * R - s * w, Y, s * R + c * w)
  }
}

/** 地面に寝た葉。もとの反りが少し残り、しわが寄る。 */
function flat(turn: number, r0: number, r1: number, W: number, curl: number, k: number, y = 0.03): Pose {
  const c = cos(turn),
    s = sin(turn)
  return (a, row) => {
    const b = notched(a, toTip(row), k),
      r = lerp(r0, r1, b) * (1 - 0.1 * a * a),
      w = a * W * wide(b) * ragged(a, b, k) * (0.92 + 0.08 * sin(b * 9 + k)),
      h =
        y +
        curl * (0.16 * a * a + 0.3 * b ** 4) +
        0.05 * (1 + wrinkle(a * 4, b * 6, k)) +
        0.05 * max(0, sin(a * 5 + b * 4 + k * 2)) * (0.5 + 0.5 * b)
    return new Vector3(c * r - s * w, h, s * r + c * w)
  }
}

/** 玉を巻く葉。経線に沿って下から上へのび、てっぺんを少し越える。 */
function wrap(turn: number, R: number, k: number): Pose {
  const c = cos(turn),
    s = sin(turn)
  return (a, row) => {
    const b = notched(a, toTip(row), k),
      ph = PI * (0.94 - 1.05 * b),
      w = a * 1.12 * wide(b) * ragged(a, b, k),
      // 経線の上の点から、横へ w だけ回した向き
      x = sin(ph) * cos(w),
      y = cos(ph) * cos(w),
      z = sin(w),
      m = abs(a),
      q = R * (1 + 0.02 * a + 0.03 * step(0.75, 1, max(m, b * 0.98)) + 0.012 * wrinkle(a * 3, b * 6, k) + 0.012 * m * sin(b * 19 + k))
    return new Vector3((c * x - s * z) * q, 0.9 + y * q * 0.88, (s * x + c * z) * q)
  }
}

/** 玉の芯を、縦に割ったかけら。外の丸い面 1 枚と、葉の層が見える切り口 2 枚。 */
function wedge(b: Builder, turn: number, open: number, detail: number, k: number, g: Rng): void {
  const R = 0.84,
    skin: Pose = (a, v) => {
      const f = turn + (a * open) / 2,
        ph = PI * (1 - v),
        q = R * (1 + 0.035 * wrinkle(f * 2, v * 4, k))
      return new Vector3(cos(f) * sin(ph) * q, 0.9 + cos(ph) * q * 0.88, sin(f) * sin(ph) * q)
    },
    cut =
      (side: number): Pose =>
      (a, v) => {
        // 割れ目はまっすぐではなく、層に沿ってちぎれる
        const f = turn + (side * open) / 2,
          ph = PI * (1 - v),
          q = ((a + 1) / 2) * R,
          bend =
            (0.07 * sin(q * 8 + v * 6 + k) + 0.05 * sin(q * 17 - v * 13 + k * 2) + 0.03 * wrinkle(q * 9, v * 9, k)) *
            sin(PI * v) *
            side *
            // 芯の軸と、外の皮につながる所ではずらさない。ずらすと、間が裂けて空洞に見える
            step(0, 0.25, q) *
            step(R, R * 0.8, q)
        return new Vector3(cos(f) * sin(ph) * q - sin(f) * bend, 0.9 + cos(ph) * q * 0.88, sin(f) * sin(ph) * q + cos(f) * bend)
      },
    faces = [skin, cut(-1), cut(1)],
    n = Math.round(9 * detail),
    shear = g.span(-0.35, 0.35),
    out = new Vector3(cos(turn), 0, sin(turn)),
    axis = new Vector3(-out.z, 0, out.x)
  /** 芯を軸に倒し、つぶしてから、いちばん低い点が地面に着くように置く。 */
  const place = (tilt: number, away: number, squash: number, spin: number): ((p: Vector3) => Vector3) => {
    const m = new Matrix4()
        .makeRotationY(spin)
        .multiply(new Matrix4().makeRotationAxis(axis, -tilt))
        .multiply(new Matrix4().makeTranslation(-out.x * 0.42, -0.9, -out.z * 0.42)),
      put = (p: Vector3) => {
        p.applyMatrix4(m)
        // 押しつぶされて、上ほど横へずれる
        p.x += 0.1 * wrinkle(p.y * 2.2, p.z * 1.7, k) + shear * p.y * axis.x
        p.z += 0.1 * wrinkle(p.x * 1.9, p.y * 2.4, k + 3) + shear * p.y * axis.z
        p.y *= squash * (1 + 0.16 * wrinkle(p.x * 2.4, p.z * 2.4, k + 5))
        return p
      }
    let low = Infinity
    for (const f of faces) for (let i = 0; i <= 8; i++) for (let j = 0; j <= 8; j++) low = min(low, put(f(i / 4 - 1, j / 8)).y)
    return (p) => {
      put(p)
      p.y += 0.015 - low
      return p.addScaledVector(out, away)
    }
  }
  const sink = (p: Vector3) => p.set(p.x * 1.05, p.y * 0.8, p.z * 1.05),
    // 大きいかけらは押しつぶされ、小さいかけらは外へ倒れて切り口を見せる
    broken = open > 1.3 ? place(g.span(0.05, 0.3), 0.34, 0.42, 0) : place(g.span(0.7, 1.35), g.span(0.5, 0.75), 0.66, g.span(-0.35, 0.35)),
    far = place(g.span(1.15, 1.6), g.span(0.95, 1.45), 0.78, g.span(-0.9, 0.9)),
    tone = g.next()
  faces.forEach((f, i) =>
    b.sheet(
      i ? Math.round(7 * detail) : Math.round(6 * detail),
      n,
      [f, (a, v) => sink(f(a, v)), (a, v) => broken(f(a, v)), (a, v) => far(f(a, v))],
      [i ? 0.05 : 0.3, i ? 1 : 0.25, 0.35, tone],
      (p, s) => (s < 2 ? 0.35 : 0.45 + 0.55 * step(0, 0.35, p.y)),
      i === 1,
    ),
  )
}

/** 株の下で踏み荒らされた土。つぶれるまでは地面の下にある。もとの地面には株の影が焼き込まれているので、株がなくなった所を覆う。 */
const churned =
  (up: number): Pose =>
  (a, v) => {
    const f = (a + 1) * PI,
      edge = 1.3 + 0.13 * sin(f * 3 + 1) + 0.09 * sin(f * 7),
      r = (1 - v) * edge,
      y = up < 0 ? up : (1 - (1 - v) ** 2) ** 0.7 * (up + 0.05 * wrinkle(cos(f) * r * 4, sin(f) * r * 4, 2)) - 0.03 * step(0.12, 0, v)
    return new Vector3(cos(f) * r, y, sin(f) * r)
  }

/** detail は升目の細かさ。1 が目の前、0.4 が離れたとき用。 */
export function cabbage(seed: number, detail: number): Morph {
  const g = new Rng(seed),
    b = new Builder(),
    na = max(4, Math.round(14 * detail)),
    nb = max(5, Math.round(26 * detail)),
    rad = PI / 180
  // ---- 外葉。下の 4 枚は横へ広がり、上の 4 枚は玉に寄り添って、先だけ外へ反る
  const low = (s: number) => rad * (s < 0.7 ? lerp(12, 34, s / 0.7) : lerp(34, -30, step(0.7, 2.1, s))),
    high = (s: number) => rad * (s < 1.25 ? lerp(4, 80, step(0, 1.25, s)) : lerp(80, 12, step(1.25, 2.15, s))),
    ground = (p: Vector3, s: number) =>
      s < 2 ? 0.3 + 0.7 * step(0.7, 1.7, hypot(p.x, p.z)) + 0.2 * step(0.6, 1.2, p.y) : 0.5 + 0.5 * step(0, 0.16, p.y)
  for (let i = 0; i < 8; i++) {
    const upper = i >= 4,
      turn = (i / 4) * 2 * PI + (upper ? 0.75 : 0) + g.span(-0.16, 0.16),
      size = g.span(0.92, 1.1),
      k = g.span(0, 9),
      line = spine((upper ? 2.05 : 2.0) * size, upper ? high : low, 0.22, upper ? 0.05 : 0.02),
      // へこんだとき: 下の葉は押しつけられ、上の葉は外へ倒れる
      bent = spine(2.0 * size, (s) => rad * lerp(upper ? 16 : 3, upper ? -12 : -4, s / 2), 0.25, 0.06),
      W = (upper ? 0.92 : 0.86) * size,
      fallen = i % 3 === 1
    b.sheet(
      na,
      nb,
      [
        blade(line, turn, W, upper ? 0.32 : 0.2, 0.09, k),
        fallen || !upper ? blade(bent, turn, W, 0.1, 0.08, k) : blade(line, turn + 0.05, W * 1.05, 0.2, 0.09, k),
        flat(turn + g.span(-0.2, 0.2), 0.3, (upper ? 1.95 : 2.15) * size, W, g.span(0.1, 0.7), k),
        flat(turn + g.span(-0.5, 0.5), g.span(0.4, 0.8), (upper ? 2.3 : 2.45) * size, W, g.span(0, 0.6), k),
      ],
      [upper ? 0.86 : 1, 0, 0.06, g.next()],
      ground,
    )
  }
  // ---- 玉を巻く葉。外の葉ほど緑が濃い
  const order = [0, 2, 4, 1, 3]
  for (let i = 0; i < 5; i++) {
    const turn = (order[i] / 5) * 2 * PI + g.span(-0.1, 0.1),
      k = g.span(0, 9),
      round = wrap(turn, 0.94 + 0.026 * i, k),
      dent: Pose = (a, v) => {
        // 上から押されて平たくなり、てっぺんの片側がくぼむ
        const p = round(a, v),
          f = Math.atan2(p.z - 0.15, p.x - 0.25),
          d = exp(-((p.x - 0.25) ** 2 + (p.z - 0.15) ** 2) / 0.62) * step(0.5, 1.6, p.y),
          // くぼみの斜面に、放射状のしわが寄る
          fold = 0.045 * sin(f * 6 + 1) * sin(f * 11 + k) * 4 * d * (1 - d)
        return new Vector3(p.x * (1.07 + fold), p.y * 0.82 - 0.3 * d + fold, p.z * (1.07 + fold))
      },
      open = turn + g.span(-0.45, 0.45),
      curl = i % 2 ? g.span(0.9, 1.5) : g.span(0.1, 0.5)
    b.sheet(
      na + 2,
      nb + 2,
      [
        round,
        // いちばん外の 1 枚は、裂けて外へ開く
        i === 4
          ? blade(
              spine(1.9, (s) => rad * lerp(30, 66, s / 1.9), 0.55, 0.1),
              turn,
              0.9,
              0.42,
              0.05,
              k,
            )
          : dent,
        flat(open, 0.35, g.span(1.5, 1.85), g.span(0.78, 0.95), curl, k, 0.07),
        // 株元には、もとの玉の影が焼き込まれている。はじめの 2 枚は中央に残して、そこを覆う
        i < 2
          ? flat(open + i * 1.4, -0.95, g.span(0.95, 1.2), 0.95, curl * 0.5, k, 0.04 + 0.03 * i)
          : flat(open + g.span(-0.6, 0.6), g.span(0.55, 1.0), g.span(2.0, 2.5), g.span(0.72, 0.9), curl * 0.7, k, 0.05),
      ],
      [0.36 + 0.06 * i, 0, 0.16, g.next()],
      (p, s) => (s < 2 ? 0.35 + 0.65 * step(0.1, 1.1, p.y) : 0.5 + 0.5 * step(0, 0.25, p.y)),
    )
  }
  b.sheet(
    Math.round(20 * detail),
    Math.round(7 * detail),
    [churned(-0.9), churned(-0.4), churned(0.09), churned(0.12)],
    [0, 2, 0, 0],
    (_, s) => (s < 2 ? 0.2 : 0.9),
    true,
  )
  // ---- 芯。5 つに割れる
  let from = 0.3
  for (const [i, open] of [1.85, 0.95, 1.55, 0.72, 1.21].entries()) {
    wedge(b, from + open / 2, open, detail, i * 1.7, g)
    from += open
  }
  // ---- ちぎれた葉。はじめは玉の中に隠れている。大きいものは割れた芯のまわりでくしゃくしゃになり、小さいかけらは散る
  const bits = detail > 0.7 ? 26 : 12
  for (let i = 0; i < bits; i++) {
    const large = i % 3 === 0,
      size = large ? g.span(0.38, 0.62) : g.span(0.12, 0.32),
      lean = large ? 1.0 : 0.25,
      k = g.span(0, 9),
      f = g.span(0, 2 * PI),
      near = large ? g.span(0.25, 1.05) : g.span(0.75, 1.75),
      far = near * g.span(1.1, 1.5),
      jag = Array.from({ length: 8 }, () => g.span(0.6, 1.1)),
      spin = new Euler(g.span(-lean, lean), g.span(0, 6.28), g.span(-lean, lean)),
      high = 0.03 + size * (large ? 0.55 : 0.25),
      piece = (at: Vector3, s: number, e: Euler): Pose => {
        return (a, v) => {
          // 縁をぎざぎざにした、少し反った小片
          const x = a,
            z = v * 2 - 1,
            edge = max(abs(x), abs(z)),
            t = ((Math.atan2(z, x) / (2 * PI) + 1) % 1) * 8,
            j = jag[Math.floor(t) % 8] + (jag[(Math.floor(t) + 1) % 8] - jag[Math.floor(t) % 8]) * (t % 1),
            r = edge > 0 ? (j * edge) / hypot(x, z) : 0
          return new Vector3(
            x * r * s,
            s * ((large ? 0.6 : 0.25) * (x * x + z * z * 0.6 - 0.3) + (large ? 0.22 : 0.06) * wrinkle(x * 3, z * 3, k)),
            z * r * s,
          )
            .applyEuler(e)
            .add(at)
        }
      },
      inside = piece(new Vector3(cos(f) * 0.2, 0.8, sin(f) * 0.2), size * 0.5, spin)
    const n = detail > 0.7 ? (large ? 6 : 3) : 2
    b.sheet(
      n,
      n,
      [
        inside,
        inside,
        piece(new Vector3(cos(f) * near, high, sin(f) * near), size, spin),
        piece(new Vector3(cos(f) * far, high, sin(f) * far), size, spin),
      ],
      [g.span(0.1, 0.75), 0.25, g.span(0.6, 1.5), g.next()],
      (_, s) => (s < 2 ? 0.4 : 0.85),
    )
  }
  return b.done()
}

/** 葉脈の絵の一辺（画素）。 */
export const VEINS = 512
/** 葉脈の絵。r が葉脈の白さ、g が葉脈の間のふくらみ、b・a が細かい凹凸の向き。横が葉の幅、縦が付け根から先。 */
export function veins(): Uint8Array {
  const N = VEINS,
    h = new Float32Array(N * N),
    pale = new Float32Array(N * N),
    puff = new Float32Array(N * N),
    g = new Rng(41)
  /** 升目に 1 つずつ置いた点の、近い 2 つまでの距離の差。0 になる線が、細かい葉脈の網になる。 */
  const net = (cell: number): ((x: number, y: number) => number) => {
    const nx = Math.ceil(2.4 / cell) + 3,
      ny = Math.ceil(2.6 / cell) + 3,
      px = new Float32Array(nx * ny),
      py = new Float32Array(nx * ny)
    for (let i = 0; i < nx * ny; i++) {
      px[i] = (i % nx) + g.span(0.12, 0.88)
      py[i] = Math.floor(i / nx) + g.span(0.12, 0.88)
    }
    return (x, y) => {
      const u = (x + 1.2) / cell + 1,
        v = y / cell + 1,
        iu = Math.floor(u),
        iv = Math.floor(v)
      let d1 = 9,
        d2 = 9
      for (let j = max(0, iv - 1); j <= min(ny - 1, iv + 1); j++)
        for (let i = max(0, iu - 1); i <= min(nx - 1, iu + 1); i++) {
          const k = j * nx + i,
            d = (px[k] - u) ** 2 + (py[k] - v) ** 2
          if (d < d1) {
            d2 = d1
            d1 = d
          } else if (d < d2) d2 = d
        }
      return Math.sqrt(d2) - Math.sqrt(d1)
    }
  }
  const big = net(0.17),
    small = net(0.065)
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const b = (j + 0.5) / N,
        x = (((i + 0.5) / N) * 2 - 1) * 0.86,
        y = b * 2.1,
        m = abs(x),
        // 太い中央の葉脈と、そこから左右へ互い違いに出る葉脈
        mid = exp(-((m / (0.075 * (1 - 0.82 * b) + 0.006)) ** 2)),
        q = (y - 0.62 * m - 0.3 * m * m + 0.03 * sin(m * 11 + y * 3)) / 0.23 + (x > 0 ? 0.45 : 0),
        d = abs(q - Math.round(q)) * 0.23,
        side = q > 0.4 ? exp(-((d / (0.02 * (1 - 0.75 * min(1, m / 0.86)) * (1 - 0.5 * b) + 0.004)) ** 2)) : 0,
        e1 = big(x, y),
        e2 = small(x, y),
        fine = step(0.12, 0, e1),
        k = j * N + i
      pale[k] = min(1, max(mid, side * 0.8, fine * 0.34, step(0.14, 0, e2) * 0.13))
      puff[k] = step(0, 0.55, e1) * (1 - max(mid, side))
      h[k] = 0.02 * mid + 0.011 * side + 0.012 * puff[k] - 0.002 * fine + 0.0016 * step(0, 0.5, e2)
    }
  const out = new Uint8Array(N * N * 4)
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const k = j * N + i,
        at = (x: number, y: number) => h[clamp(y, 0, N - 1) * N + clamp(x, 0, N - 1)],
        sx = ((at(i + 1, j) - at(i - 1, j)) * N) / (2 * 1.72),
        sy = ((at(i, j + 1) - at(i, j - 1)) * N) / (2 * 2.1),
        l = hypot(sx, sy, 1)
      out[k * 4] = pale[k] * 255
      out[k * 4 + 1] = puff[k] * 255
      out[k * 4 + 2] = 127.5 - (sx / l) * 127
      out[k * 4 + 3] = 127.5 + (sy / l) * 127
    }
  return out
}
