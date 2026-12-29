// 体の形。毛並みの厚みだけふくらませ、三角形を減らし、骨の割合を残す骨にまとめる。
import { MeshoptSimplifier as S } from 'meshoptimizer'
import { UV_STEPS } from '../../src/stray/model.ts'

/** 位置の刻み（m）と、遠く用の三角形の数。 */
const STEP = 1e-4,
  FAR = 3500
/** 骨に付く割合の刻み。255 段階のうち、この倍数に丸める。 */
const SHARE = 5
/** ひげ。先まで 2 cm より短い毛は使わず、1 本を POINTS 個の点で表す。 */
const SHORT = 0.02,
  POINTS = 5

export async function body(cat, to) {
  await S.ready
  const rest = cat.array('body.pos'),
    solid = cat.array('body.tri'),
    high = cat.array('body.high'),
    vid = cat.array('body.vid'),
    uv = cat.array('body.uv'),
    joint = cat.array('body.joint'),
    weight = cat.array('body.weight'),
    // 口の中を除き、毛並みの低い段階のために間引いてある網目
    near = cat.array('body.index1'),
    normal = new Float32Array(rest.length)
  for (let i = 0; i < solid.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => solid[i + k] * 3),
      u = [0, 1, 2].map((k) => rest[b + k] - rest[a + k]),
      v = [0, 1, 2].map((k) => rest[c + k] - rest[a + k]),
      n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
    for (const p of [a, b, c]) for (let k = 0; k < 3; k++) normal[p + k] += n[k]
  }
  // 使う頂点だけを、詰めて番号を付け直す
  const used = [...new Set(near)],
    at = new Map(used.map((v, i) => [v, i])),
    count = used.length,
    faces = Uint32Array.from(near, (v) => at.get(v)),
    place = new Float32Array(count * 3),
    guide = new Float32Array(count * 4),
    joints = new Uint8Array(count * 4),
    shares = new Uint8Array(count * 4)
  used.forEach((v, i) => {
    const p = vid[v],
      l = Math.hypot(normal[p * 3], normal[p * 3 + 1], normal[p * 3 + 2]) || 1
    for (let k = 0; k < 3; k++) place[i * 3 + k] = rest[p * 3 + k] + (normal[p * 3 + k] / l) * high[p]
    const sum = new Map()
    for (let k = 0; k < 4; k++) {
      const w = weight[p * 4 + k]
      if (w) sum.set(to[joint[p * 4 + k]], (sum.get(to[joint[p * 4 + k]]) ?? 0) + w)
    }
    const list = [...sum].sort((a, b) => b[1] - a[1])
    let left = 255
    list.slice(1).forEach(([, w], k) => (left -= shares[i * 4 + k + 1] = Math.round(w / SHARE) * SHARE))
    shares[i * 4] = left
    // 使わない所は、いちばん重い骨にしておくと、よく縮む
    for (let k = 0; k < 4; k++) joints[i * 4 + k] = shares[i * 4 + k] ? list[k][0] : list[0][0]
    guide.set([uv[v * 2] / 65535, uv[v * 2 + 1] / 65535, shares[i * 4] / 255, joints[i * 4] / 50], i * 4)
  })
  const [far, error] = S.simplifyWithAttributes(faces, place, 3, guide, 4, [0.4, 0.4, 0.08, 0.05], null, FAR * 3, 0.05, ['Prune'])
  const origin = [0, 1, 2].map((k) => {
      let low = Infinity
      for (let i = k; i < place.length; i += 3) low = Math.min(low, place[i])
      return +low.toFixed(4)
    }),
    points = new Uint16Array(count * 5)
  for (let i = 0; i < count; i++) {
    for (let k = 0; k < 3; k++) points[i * 5 + k] = Math.max(0, Math.round((place[i * 3 + k] - origin[k]) / STEP))
    for (let k = 0; k < 2; k++) points[i * 5 + 3 + k] = Math.round((uv[used[i] * 2 + k] / 65535) * UV_STEPS)
  }
  console.log(`形 頂点 ${count} 三角形 近く ${faces.length / 3} 遠く ${far.length / 3} ずれ ${(error * 100).toFixed(2)}%`)
  return { points, origin, step: STEP, near: faces, far, joints, shares }
}

/** ひげの、根もとから先への点の列。0.1 mm 単位。元は細い管なので、輪ごとの真ん中を取る。 */
export function whiskers(cat) {
  const p = cat.array('parts.pos'),
    v = cat.array('parts.uv'),
    kind = cat.array('parts.extra'),
    index = cat.array('parts.index'),
    { whiskers } = cat.kinds,
    up = new Int32Array(kind.length).map((_, i) => i),
    top = (i) => (up[i] === i ? i : (up[i] = top(up[i]))),
    spot = new Map()
  for (let i = 0; i < index.length; i += 3)
    if (kind[index[i]] === whiskers) for (let k = 1; k < 3; k++) up[top(index[i + k])] = top(index[i])
  for (let i = 0; i < kind.length; i++) {
    if (kind[i] !== whiskers) continue
    const key = [0, 1, 2].map((k) => p[i * 3 + k].toFixed(6)).join()
    if (spot.has(key)) up[top(i)] = top(spot.get(key))
    else spot.set(key, i)
  }
  const groups = Map.groupBy(
    [...kind.keys()].filter((i) => kind[i] === whiskers),
    top,
  )
  return [...groups.values()].flatMap((all) => {
    // 縦の座標は、先が 0、根もとが最大
    const rings = [...Map.groupBy(all, (i) => v[i * 2 + 1])].sort((a, b) => b[0] - a[0]).map(([, ring]) => middle(p, ring)),
      picks = Array.from({ length: POINTS }, (_, i) => rings[Math.round((i / (POINTS - 1)) * (rings.length - 1))]),
      reach = Math.hypot(...[0, 1, 2].map((k) => picks.at(-1)[k] - picks[0][k]))
    return reach < SHORT ? [] : [picks.flat().map((x) => Math.round(x * 1e4))]
  })
}
const middle = (p, ring) => [0, 1, 2].map((k) => ring.reduce((s, i) => s + p[i * 3 + k], 0) / ring.length)
