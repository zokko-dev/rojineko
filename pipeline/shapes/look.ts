import { readFileSync } from 'node:fs'
import type { Shape } from '../../src/props/shape.ts'

/**
 * 遠くの形が、近くの形と同じに見えるかを確かめる。まわりのいくつかの向きから小さな絵に描き、画素ごとに比べる。
 * 面までの遠さの平均では、穴・切れ目・絵の引きのばしのような、狭くて目立つ傷を見落とす。
 */

/** 比べる向き（まわりの角度と、見下ろす角度）。猫の目の高さから 8 つ、塀や屋根の上から 4 つ。 */
export const VIEWS = [
  ...[0, 1, 2, 3, 4, 5, 6, 7].map((k) => [0.35 + (k * Math.PI) / 4, 0.12]),
  ...[0, 1, 2, 3].map((k) => [0.7 + (k * Math.PI) / 2, 0.75]),
]
/** 1 画素を、縦横いくつの点で描くか。 */
const FINE = 2

export type Look = Pick<Shape, 'pos' | 'nor' | 'uv'>
/** 材質の絵。mips は、色と透けを、半分ずつ縮めていった物。both は、裏も描くか。 */
export interface Paint {
  mips: { n: number; px: Float32Array }[]
  both: boolean
}
/** 裏も描く材質か。world.ts の propMat と同じに決める。 */
export const twoSided = (name: string, plant: boolean): boolean =>
  (plant && !/trunk|branches/.test(name)) ||
  /leaves/.test(name) ||
  (/_02$|bristles|crate_02/.test(name) && !/rusted_01|plant_02$|tree_small/.test(name))
/** 材質の絵（paints.py が書いた物）を読む。 */
export function paint(name: string, plant: boolean): Paint {
  const raw = readFileSync(new URL(`../../build/shapes/paints/${name}`, import.meta.url)),
    mips = [{ n: Math.sqrt(raw.length / 4), px: Float32Array.from(raw, (v) => v / 255) }]
  for (let { n, px } = mips[0]; n > 1; { n, px } = mips.at(-1)!) {
    const half = n / 2,
      to = new Float32Array(half * half * 4)
    for (let i = 0; i < to.length; i++) {
      const c = i % 4,
        at = (Math.floor(i / 4 / half) * n + (Math.floor(i / 4) % half)) * 8 + c
      to[i] = (px[at] + px[at + 4] + px[at + n * 4] + px[at + n * 4 + 4]) / 4
    }
    mips.push({ n: half, px: to })
  }
  return { mips, both: twoSided(name, plant) }
}

/** 描く物。uv は 0〜1 の数。tight は、三角形の中で絵がここまで縮んでいてもよいという割合（tightness）。 */
export interface Subject {
  look: Look
  index: Uint32Array
  paint: Paint
  tight: number
}
/** 写す所。まん中と、いちばん遠い点までの長さ（m）。scale は、1 m が何画素か。 */
export interface Frame {
  mid: number[]
  reach: number
  scale: number
}
export function frame({ pos }: Look, scale: number): Frame {
  const mid = [0, 1, 2].map((k) => {
    let lo = Infinity,
      hi = -Infinity
    for (let i = k; i < pos.length; i += 3) {
      lo = Math.min(lo, pos[i])
      hi = Math.max(hi, pos[i])
    }
    return (lo + hi) / 2
  })
  let reach = 0
  for (let i = 0; i < pos.length; i += 3) reach = Math.max(reach, Math.hypot(pos[i] - mid[0], pos[i + 1] - mid[1], pos[i + 2] - mid[2]))
  return { mid, reach, scale }
}

/** 三角形の広さと、絵がいちばん縮んでいる向きで、面の上の 1 m に入る絵の長さ。絵の継ぎ目をまたいだ三角形では、長さがけた違いに大きくなる。 */
function squeeze({ pos, uv }: Look, a: number, b: number, c: number): [area: number, long: number] {
  const e = [0, 1, 2].map((k) => pos[b * 3 + k] - pos[a * 3 + k]),
    f = [0, 1, 2].map((k) => pos[c * 3 + k] - pos[a * 3 + k]),
    p = [0, 1].map((k) => uv[b * 2 + k] - uv[a * 2 + k]),
    q = [0, 1].map((k) => uv[c * 2 + k] - uv[a * 2 + k]),
    dot = (x: number[], y: number[]) => x.reduce((n, v, k) => n + v * y[k], 0),
    [ee, ef, ff, pp, pq, qq] = [dot(e, e), dot(e, f), dot(f, f), dot(p, p), dot(p, q), dot(q, q)],
    det = ee * ff - ef * ef
  if (!(det > 1e-20)) return [0, 0]
  // 面の上の動きを絵の上の動きに直す表の、大きい方の特異値
  const sum = (ff * pp - 2 * ef * pq + ee * qq) / det,
    product = (pp * qq - pq * pq) / det
  return [Math.sqrt(det) / 2, Math.sqrt((sum + Math.sqrt(Math.max(0, sum * sum - 4 * product))) / 2)]
}
/** 近くの形の、面積の 99% が収まる縮み方の、3 倍までをよしとする。 */
export function tightness(look: Look, index: Uint32Array): number {
  const all = Array.from({ length: index.length / 3 }, (_, t) => squeeze(look, index[t * 3], index[t * 3 + 1], index[t * 3 + 2])).sort(
    (a, b) => b[1] - a[1],
  )
  let rest = all.reduce((n, q) => n + q[0], 0) * 0.01
  return 3 * (all.find((q) => (rest -= q[0]) <= 0)?.[1] ?? 0)
}

/** 1 方向から描いた絵。画素ごとの、明るさを掛けた色と、覆っている割合。hole は裏の見える割合、pull は絵がひどく縮んで見える割合。 */
interface Picture {
  w: number
  rgb: Float32Array
  cover: Float32Array
  hole: number
  pull: number
}
/** 1 方向から描く。shown を渡すと、三角形ごとに、見えている点の数を足す。 */
function draw({ look, index, paint, tight }: Subject, { mid, reach, scale }: Frame, [az, el]: number[], shown?: Float32Array): Picture {
  const { pos, nor, uv } = look,
    toward = [Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)],
    right = [Math.cos(az), 0, -Math.sin(az)],
    up = [-Math.sin(az) * Math.sin(el), Math.cos(el), -Math.cos(az) * Math.sin(el)],
    sun = toward.map((v, k) => v * 0.55 + right[k] * 0.6 + up[k] * 0.58),
    w = Math.ceil(reach * scale) * 2 + 4,
    n = w * FINE,
    /** 表の面の、いちばん手前の深さと、その三角形（なければ -1）。 */
    deep = new Float32Array(n * n).fill(-Infinity),
    who = new Int32Array(n * n).fill(-1),
    /** 裏も数えたときの、いちばん手前の深さと、それが裏か。 */
    front = new Float32Array(n * n).fill(-Infinity),
    behind = new Uint8Array(n * n),
    out: Picture = { w, rgb: new Float32Array(w * w * 3), cover: new Float32Array(w * w), hole: 0, pull: 0 },
    color = new Float32Array(n * n * 3),
    torn = new Uint8Array(index.length / 3),
    spot = Float32Array.from(pos, (_, i) => {
      const p = i - (i % 3),
        along = [right, up, toward][i % 3],
        v = [0, 1, 2].reduce((s, k) => s + (pos[p + k] - mid[k]) * along[k], 0)
      return i % 3 === 2 ? v : n / 2 + (i % 3 ? -v : v) * scale * FINE
    })
  for (let t = 0; t < index.length; t += 3) {
    const [p, q, r] = [index[t], index[t + 1], index[t + 2]],
      [px, py, pz] = [spot[p * 3], spot[p * 3 + 1], spot[p * 3 + 2]],
      [qx, qy, qz] = [spot[q * 3], spot[q * 3 + 1], spot[q * 3 + 2]],
      [rx, ry, rz] = [spot[r * 3], spot[r * 3 + 1], spot[r * 3 + 2]],
      area = (qx - px) * (ry - py) - (qy - py) * (rx - px),
      back = area > 0
    if (!area) continue
    // 絵は、描く細かさに合わせて縮めた物から取る
    const flat = Math.abs(
        (uv[q * 2] - uv[p * 2]) * (uv[r * 2 + 1] - uv[p * 2 + 1]) - (uv[q * 2 + 1] - uv[p * 2 + 1]) * (uv[r * 2] - uv[p * 2]),
      ),
      level = Math.round(Math.log2(Math.sqrt(flat / Math.abs(area)) * paint.mips[0].n * 0.7 + 1e-9)),
      mip = paint.mips[Math.min(paint.mips.length - 1, Math.max(0, level), 6)],
      x0 = Math.max(0, Math.ceil(Math.min(px, qx, rx) - 0.5)),
      x1 = Math.min(n - 1, Math.floor(Math.max(px, qx, rx) - 0.5)),
      y0 = Math.max(0, Math.ceil(Math.min(py, qy, ry) - 0.5)),
      y1 = Math.min(n - 1, Math.floor(Math.max(py, qy, ry) - 0.5))
    if (squeeze(look, p, q, r)[1] > tight) torn[t / 3] = 1
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const u = ((rx - qx) * (y + 0.5 - qy) - (ry - qy) * (x + 0.5 - qx)) / area,
          v = ((px - rx) * (y + 0.5 - ry) - (py - ry) * (x + 0.5 - rx)) / area,
          s = 1 - u - v
        if (u < 0 || v < 0 || s < 0) continue
        const z = u * pz + v * qz + s * rz,
          i = y * n + x
        if (z <= deep[i] && z <= front[i]) continue
        const a = u * uv[p * 2] + v * uv[q * 2] + s * uv[r * 2],
          b = u * uv[p * 2 + 1] + v * uv[q * 2 + 1] + s * uv[r * 2 + 1],
          at = (Math.floor((b - Math.floor(b)) * mip.n) * mip.n + Math.floor((a - Math.floor(a)) * mip.n)) * 4,
          hollow = back && !paint.both
        if (mip.px[at + 3] < 0.42) continue
        if (z > front[i]) {
          front[i] = z
          behind[i] = hollow ? 1 : 0
        }
        // 裏を描かない材質の裏は、向こうが透けて見える
        if (hollow || z <= deep[i]) continue
        deep[i] = z
        who[i] = t / 3
        let dot = 0,
          long = 0
        for (let c = 0; c < 3; c++) {
          const m = u * nor[p * 3 + c] + v * nor[q * 3 + c] + s * nor[r * 3 + c]
          dot += m * sun[c]
          long += m * m
        }
        // 面の向きの狂いが、日なたの陰として見える強さにする
        const light = 0.25 + 0.75 * Math.max(0, ((back ? -1 : 1) * dot) / Math.sqrt(long || 1))
        for (let c = 0; c < 3; c++) color[i * 3 + c] = mip.px[at + c] * light
      }
  }
  let whole = 0
  for (let i = 0; i < n * n; i++) {
    out.hole += behind[i]
    if (who[i] < 0) continue
    const o = Math.floor(i / n / FINE) * w + Math.floor((i % n) / FINE)
    whole++
    if (shown) shown[who[i]]++
    out.pull += torn[who[i]]
    out.cover[o] += 1 / FINE ** 2
    for (let c = 0; c < 3; c++) out.rgb[o * 3 + c] += color[i * 3 + c] / FINE ** 2
  }
  out.hole /= whole || 1
  out.pull /= whole || 1
  return out
}
export const pictures = (s: Subject, f: Frame, views = VIEWS): Picture[] => views.map((v) => draw(s, f, v))
/** 三角形ごとの、いちばんよく見える向きで見える画素の数。箱の内側のような、どこからも見えない物が分かる。 */
export function shown(s: Subject, f: Frame): Float32Array {
  const most = new Float32Array(s.index.length / 3)
  for (const el of [-0.35, 0, 0.3, 0.65, 1.1])
    for (let k = 0; k < 12; k++) {
      const one = new Float32Array(most.length)
      draw(s, f, [(k * Math.PI) / 6 + el, el], one)
      for (let t = 0; t < one.length; t++) most[t] = Math.max(most[t], one[t] / FINE ** 2)
    }
  return most
}

/**
 * 近くの形の絵 A と比べた、B の違い。
 * sore は、画素ごとの色の違いを、まわり 5 画素でならした物の 2 乗平均の根（固まった傷ほど大きく出る。1 で、まるごと違う）。
 * area は見える面積の比、hole と pull は、裏の見える割合と、絵がひどく縮んだ割合の増え方。
 */
export interface Gap {
  sore: number
  area: number
  hole: number
  pull: number
}
export function compare(A: Picture[], B: Picture[]): Gap {
  const mean = (of: (P: Picture) => number, all: Picture[]) => all.reduce((n, P) => n + of(P), 0) / all.length,
    ink = (P: Picture) => P.cover.reduce((a, b) => a + b, 0)
  let square = 0
  A.forEach((a, v) => {
    const { w } = a,
      gap = new Float32Array(w * w),
      row = new Float32Array(w * w)
    // 1 画素までの位置のずれは、違いに数えない
    for (const [P, Q] of [
      [a, B[v]],
      [B[v], a],
    ])
      for (let i = w + 1; i < w * (w - 1) - 1; i++) {
        let least = Infinity,
          beside = 0
        for (let j = -w; j <= w; j += w)
          for (let o = i + j - 1; o <= i + j + 1; o++) {
            // 暗い所と明るい所の、どちらの前に置いても違って見えないこと
            const veil = P.cover[i] - Q.cover[o]
            let dark = 0,
              light = 0
            for (let c = 0; c < 3; c++) {
              const d = P.rgb[i * 3 + c] - Q.rgb[o * 3 + c]
              dark += Math.abs(d)
              light += Math.abs(d - veil)
            }
            least = Math.min(least, Math.max(dark, light) / 3)
            beside = Math.max(beside, Q.cover[o])
          }
        // 茎や針金は 1 画素より細くて薄いが、途切れると目立つ
        gap[i] = Math.max(gap[i], P.cover[i] > 0.15 && !beside ? 1 : least)
      }
    const blur = (from: Float32Array, to: Float32Array, step: number) => {
      for (let i = 2 * step; i < w * w - 2 * step; i++)
        to[i] = (from[i - 2 * step] + from[i - step] + from[i] + from[i + step] + from[i + 2 * step]) / 5
    }
    blur(gap, row, 1)
    blur(row, gap, w)
    for (const g of gap) square += g * g
  })
  return {
    sore: Math.sqrt(square / A.length / mean(ink, A)),
    area: mean(ink, B) / mean(ink, A),
    hole: mean((P) => P.hole, B) - mean((P) => P.hole, A),
    pull: mean((P) => P.pull, B) - mean((P) => P.pull, A),
  }
}
