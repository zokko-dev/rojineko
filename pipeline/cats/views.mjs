// 猫をいくつの向きから写し、どの三角形にどの写真を貼るかを決める。
import { cross, dot, project, raster, unit } from './raster.mjs'

/** 試す向きの数と、選ぶ数。 */
const TRIES = 160
/** 見え方を調べるときの細かさ（画素/mm）と、手前の面とのずれの許し（mm）。 */
const FINE = 2,
  NEAR = 1.2
/** 隣と同じ写真を貼ることの、ありがたさ。 */
const ALIKE = 0.2
/** 三角形の中の、見え方を調べる所。 */
const SPOTS = [
  [1 / 3, 1 / 3, 1 / 3],
  [0.8, 0.1, 0.1],
  [0.1, 0.8, 0.1],
  [0.1, 0.1, 0.8],
  [0.45, 0.45, 0.1],
  [0.1, 0.45, 0.45],
  [0.45, 0.1, 0.45],
]

/** 向き front から写す写真の、右と上。 */
export function look(front, scale) {
  const f = unit(front),
    right = unit(Math.abs(f[1]) > 0.97 ? cross([0, 0, -Math.sign(f[1])], f) : cross([0, 1, 0], f))
  return { right, up: cross(f, right), at: [0, 0], scale }
}

/** 三角形ごとの、向きと面積。 */
export function facing(points, faces) {
  return Array.from({ length: faces.length / 3 }, (_, f) => {
    const [a, b, c] = [0, 1, 2].map((k) => points.subarray(faces[f * 3 + k] * 3, faces[f * 3 + k] * 3 + 3)),
      n = cross(
        [0, 1, 2].map((k) => b[k] - a[k]),
        [0, 1, 2].map((k) => c[k] - a[k]),
      ),
      l = Math.hypot(...n)
    return { n: n.map((v) => v / (l || 1)), area: l / 2 }
  })
}

/** 写真 view での、三角形ごとの写りの良さ（0〜1）。正面を向いて全部見えていれば 1。隠れている所は、手前の面とのすき間が広いほど低い。 */
function quality(points, faces, sides, view) {
  const at = project(points, { ...view, at: [0, 0], scale: FINE }),
    low = [Infinity, Infinity],
    high = [-Infinity, -Infinity]
  for (let i = 0; i < at.length; i += 3)
    for (const k of [0, 1]) {
      low[k] = Math.min(low[k], at[i + k])
      high[k] = Math.max(high[k], at[i + k])
    }
  const width = Math.ceil(high[0] - low[0]) + 4,
    height = Math.ceil(high[1] - low[1]) + 4
  for (let i = 0; i < at.length; i += 3) for (const k of [0, 1]) at[i + k] += 2 - low[k]
  const { depth, face } = raster(at, faces, width, height),
    front = cross(view.right, view.up)
  return Float32Array.from(sides, ({ n }, f) => {
    const cos = dot(n, front)
    if (cos < 0.08) return 0
    const corner = [0, 1, 2].map((k) => faces[f * 3 + k] * 3)
    let seen = 0
    for (const w of SPOTS) {
      const [x, y, z] = [0, 1, 2].map((k) => corner.reduce((s, c, i) => s + w[i] * at[c + k], 0)),
        i = Math.floor(y) * width + Math.floor(x),
        gap = face[i] === f ? 0 : depth[i] - z
      seen += gap < NEAR ? 1 : 0.6 * Math.exp(-gap / 8)
    }
    return (seen / SPOTS.length) ** 2 * cos
  })
}

/** 向きを、写りの良さの合計がいちばん増える順に count 個選ぶ。どこからも見えにくい所（長い毛の奥）は、軽く数える。 */
export function choose(points, faces, count) {
  const sides = facing(points, faces),
    tries = Array.from({ length: TRIES }, (_, i) => {
      const y = 1 - (2 * i + 1) / TRIES,
        a = i * Math.PI * (3 - Math.sqrt(5)),
        r = Math.sqrt(1 - y * y)
      return look([r * Math.cos(a), y, r * Math.sin(a)], 1)
    }),
    marks = tries.map((v) => quality(points, faces, sides, v)),
    weight = sides.map(({ area }, f) => area * marks.reduce((s, m) => s + m[f], 0)),
    total = weight.reduce((a, b) => a + b),
    best = new Float32Array(sides.length),
    picked = []
  while (picked.length < count) {
    const gain = marks.map((m) => m.reduce((s, q, f) => s + Math.max(0, q - best[f]) * weight[f], 0)),
      k = gain.indexOf(Math.max(...gain)),
      share = (limit) => (best.reduce((s, q, f) => s + (q < limit ? weight[f] : 0), 0) / total).toFixed(3)
    picked.push(tries[k])
    marks[k].forEach((q, f) => (best[f] = Math.max(best[f], q)))
    console.log(
      `写真 ${picked.length} 写りの平均 ${(best.reduce((s, q, f) => s + q * weight[f], 0) / total).toFixed(3)} 0.5 未満 ${share(0.5)} 0.25 未満 ${share(0.25)}`,
    )
  }
  return picked
}

/** 三角形ごとに、貼る写真を決める。写りの良さを優先しながら、隣どうしが同じ写真になるようにそろえる。favor は写真ごとの、三角形をひいきする倍率。 */
export function assign(points, faces, views, favor) {
  const sides = facing(points, faces),
    marks = views.map((v, k) => quality(points, faces, sides, v).map((q, f) => q * (favor?.(k, f) ?? 1))),
    count = sides.length,
    edges = new Map(),
    beside = Array.from({ length: count }, () => [])
  for (let i = 0; i < faces.length; i++) {
    const a = faces[i],
      b = faces[i % 3 === 2 ? i - 2 : i + 1],
      key = Math.min(a, b) * 65536 + Math.max(a, b),
      f = Math.floor(i / 3)
    for (const g of edges.get(key) ?? []) {
      beside[f].push(g)
      beside[g].push(f)
    }
    edges.set(key, [...(edges.get(key) ?? []), f])
  }
  let soft = marks
  for (let pass = 0; pass < 5; pass++)
    soft = soft.map((m) => m.map((q, f) => 0.5 * q + (0.5 * beside[f].reduce((s, g) => s + m[g], 0)) / Math.max(1, beside[f].length)))
  const most = (score) => {
    let best = 0
    for (let k = 1; k < views.length; k++) if (score(k) > score(best)) best = k
    return best
  }
  const label = Uint8Array.from({ length: count }, (_, f) => most((k) => soft[k][f]))
  for (let pass = 0; pass < 12; pass++)
    for (let f = 0; f < count; f++) label[f] = most((k) => marks[k][f] + beside[f].reduce((s, g) => s + (label[g] === k ? ALIKE : 0), 0))
  const seams = beside.reduce((s, list, f) => s + list.filter((g) => label[g] !== label[f]).length, 0) / 2
  console.log(
    `継ぎ目 ${seams} 本、写りの平均 ${(sides.reduce((s, t, f) => s + t.area * marks[label[f]][f], 0) / sides.reduce((s, t) => s + t.area, 0)).toFixed(3)}`,
  )
  return label
}
