// 選んだ向きから元の素材を写し、1 枚の絵に並べる。
import { each, project, raster } from './raster.mjs'

/** 並べるときの升の大きさ（画素）と、使う所のまわりに残す幅（画素）。 */
const CELL = 8,
  EDGE = 3
/** 1 画素を、縦横いくつに分けて写すか。 */
const SPLIT = 3
/** 描き足す黒目。縦は横の tall 倍で、縁を blur（mm）だけぼかす。まわりの虹彩は、黒目に近いほど、shade まで暗くする。 */
const PUPIL = { color: [11, 10, 10], tall: 1.12, blur: 0.9, shade: 0.35 },
  /** 黒目に映る空の光。at は黒目の真ん中からの右と上、round は半径（mm）。 */
  GLINT = { color: [176, 190, 196], at: [-1.25, 1.7], round: 1.05, blur: 0.7, amount: 0.75 }

/**
 * 写真ごとに、三角形が使う所だけを切り抜き、重ならないように並べる。離れた所は別の 1 枚にして、すき間なく詰める。
 * sheets は三角形と、その写真の番号。戻り値の sheets では、写真の番号が、切り抜いた 1 枚ごとの番号（tiles の順）に変わる。
 */
export function arrange(points, sheets, views, width) {
  const tiles = [],
    cut = sheets.map(({ faces }) => ({ faces, views: new Uint8Array(faces.length / 3) }))
  for (const [k, view] of views.entries()) {
    const at = project(points, { ...view, at: [0, 0] }),
      own = sheets.map(({ views }) => [...views.keys()].filter((f) => views[f] === k)),
      used = own.flatMap((list, s) => list.flatMap((f) => [...sheets[s].faces.subarray(f * 3, f * 3 + 3)]))
    if (!used.length) continue
    const low = [0, 1].map((c) => Math.floor(used.reduce((m, p) => Math.min(m, at[p * 3 + c]), Infinity)) - CELL),
      across = Math.ceil((used.reduce((m, p) => Math.max(m, at[p * 3]), -Infinity) + CELL - low[0]) / CELL),
      size = [across * CELL, (Math.ceil((used.reduce((m, p) => Math.max(m, at[p * 3 + 1]), -Infinity) + CELL - low[1]) / CELL) + 1) * CELL]
    for (let i = 0; i < at.length; i++) if (i % 3 < 2) at[i] -= low[i % 3]
    const mask = new Uint8Array(size[0] * size[1]),
      part = new Map(),
      cell = (i) => Math.floor(Math.floor(i / size[0]) / CELL) * across + Math.floor((i % size[0]) / CELL)
    for (let f = 0; f < used.length / 3; f++) each(at, used, f, ...size, (i) => (mask[i] = 1), EDGE)
    mask.forEach((v, i) => v && part.set(cell(i), -1))
    // つながった升ごとに分ける
    const first = tiles.length
    for (const start of part.keys()) {
      if (part.get(start) >= 0) continue
      const cells = [start]
      part.set(start, tiles.length)
      for (const c of cells)
        for (const d of [1, -1, across, -across, across + 1, across - 1, 1 - across, -1 - across])
          if (part.get(c + d) === -1) {
            part.set(c + d, tiles.length)
            cells.push(c + d)
          }
      const xs = cells.map((c) => c % across),
        ys = cells.map((c) => Math.floor(c / across)),
        [x, y] = [Math.min(...xs), Math.min(...ys)]
      tiles.push({
        view: { ...view },
        low: [low[0] + x * CELL, low[1] + y * CELL],
        w: Math.max(...xs) - x + 1,
        h: Math.max(...ys) - y + 1,
        cells: cells.map((c, i) => [xs[i] - x, ys[i] - y]),
        /** 切り抜きの x・y（画素）を使うか。 */
        uses: (i, j) => mask[(j + y * CELL) * size[0] + i + x * CELL] && part.get(cell((j + y * CELL) * size[0] + i + x * CELL)),
        id: tiles.length,
      })
    }
    own.forEach((list, s) => {
      for (const f of list) {
        const [x, y] = [0, 1].map((c) => [0, 1, 2].reduce((sum, i) => sum + at[sheets[s].faces[f * 3 + i] * 3 + c] / 3, 0))
        cut[s].views[f] = part.get(cell(Math.floor(y) * size[0] + Math.floor(x)))
      }
    })
    if (tiles.length > 255) throw Error(`切り抜きが多すぎます: ${tiles.length}`)
    console.log(`写真 ${k + 1} から ${tiles.length - first} 枚`)
  }
  const across = width / CELL,
    taken = new Set()
  let height = 0
  for (const t of [...tiles].sort((a, b) => b.cells.length - a.cells.length))
    place: for (let y = 0; ; y++)
      for (let x = 0; x + t.w <= across; x++) {
        if (t.cells.some(([i, j]) => taken.has((y + j) * across + x + i))) continue
        for (const [i, j] of t.cells) taken.add((y + j) * across + x + i)
        t.home = [x * CELL, y * CELL]
        t.view.at = [0, 1].map((k) => t.home[k] - t.low[k])
        height = Math.max(height, (y + t.h) * CELL)
        break place
      }
  height = Math.ceil(height / 64) * 64
  console.log(
    `切り抜き ${tiles.length} 枚、絵 ${width}×${height}、使う升 ${((taken.size * CELL * CELL * 100) / width / height).toFixed(0)}%`,
  )
  return { tiles, sheets: cut, size: [width, height] }
}

/** 元の素材を、tiles の置き方のとおりに写す。使わない所は、まわりの色でなだらかに埋める。 */
export function shoot({ points, faces, uv, image, pupils }, tiles, [width, height]) {
  const out = new Float32Array(width * height * 3),
    filled = new Uint8Array(width * height)
  for (const { view, low, w, h, uses, id, home } of tiles) {
    const size = [w * CELL, h * CELL],
      wide = size.map((v) => v * SPLIT),
      at = project(points, { ...view, at: low.map((v) => -v * SPLIT), scale: view.scale * SPLIT }),
      { face } = raster(at, faces, ...wide),
      sum = new Float32Array(size[0] * size[1] * 4)
    for (let i = 0; i < face.length; i++) {
      const f = face[i]
      if (f < 0) continue
      const x = i % wide[0],
        y = Math.floor(i / wide[0]),
        t = Math.floor(y / SPLIT) * size[0] + Math.floor(x / SPLIT)
      if (uses(Math.floor(x / SPLIT), Math.floor(y / SPLIT)) !== id) continue
      const [a, b, c] = [0, 1, 2].map((k) => faces[f * 3 + k] * 3),
        ux = at[b] - at[a],
        uy = at[b + 1] - at[a + 1],
        vx = at[c] - at[a],
        vy = at[c + 1] - at[a + 1],
        det = ux * vy - uy * vx,
        px = x + 0.5 - at[a],
        py = y + 0.5 - at[a + 1],
        s = (px * vy - py * vx) / det,
        r = (py * ux - px * uy) / det,
        on = (k) => uv[f * 6 + k] * (1 - s - r) + uv[f * 6 + 2 + k] * s + uv[f * 6 + 4 + k] * r,
        spot = (k) => points[a + k] * (1 - s - r) + points[b + k] * s + points[c + k] * r,
        color = sample(image, on(0), on(1))
      if (pupils) draw(color, pupils, spot(0), spot(1), spot(2))
      for (let k = 0; k < 3; k++) sum[t * 4 + k] += color[k]
      sum[t * 4 + 3]++
    }
    for (let i = 0; i < size[0] * size[1]; i++) {
      if (!sum[i * 4 + 3]) continue
      const o = (home[1] + Math.floor(i / size[0])) * width + home[0] + (i % size[0])
      for (let k = 0; k < 3; k++) out[o * 3 + k] = sum[i * 4 + k] / sum[i * 4 + 3]
      filled[o] = 1
    }
  }
  return Uint8Array.from(fill(out, filled, width, height), (v) => Math.round(v))
}

/** 絵の色を、まわりの 4 画素から混ぜて読む。 */
function sample({ data, width, height }, u, v) {
  const x = Math.min(width - 1.001, Math.max(0, u * width - 0.5)),
    y = Math.min(height - 1.001, Math.max(0, v * height - 0.5)),
    i = Math.floor(x),
    j = Math.floor(y),
    s = x - i,
    t = y - j
  return [0, 1, 2].map((k) => {
    const p = (dx, dy) => data[((j + dy) * width + i + dx) * 3 + k]
    return (p(0, 0) * (1 - s) + p(1, 0) * s) * (1 - t) + (p(0, 1) * (1 - s) + p(1, 1) * s) * t
  })
}

/** 色 color に、黒目を重ねる。位置（mm）で決めるので、どの向きから写しても同じ形になり、写真の継ぎ目でもずれない。 */
function draw(color, { at, round }, x, y, z) {
  for (const [a, b, c] of at) {
    const far = Math.hypot(x - a, (y - b) / PUPIL.tall, z - c) - round
    if (far > 5) continue
    const edge = (d, blur) => Math.min(1, Math.max(0, 0.5 - d / blur)),
      iris = 1 - PUPIL.shade * Math.exp(-Math.max(0, far) / 1.1),
      black = edge(far, PUPIL.blur),
      shine = GLINT.amount * edge(Math.hypot(x - a - GLINT.at[0], y - b - GLINT.at[1]) - GLINT.round, GLINT.blur)
    for (let k = 0; k < 3; k++) {
      const v = color[k] * iris * (1 - black) + PUPIL.color[k] * black
      color[k] = v + (GLINT.color[k] - v) * shine
    }
  }
}

/** 空いた画素を、半分ずつ縮めた絵の色で埋める。 */
function fill(color, filled, width, height) {
  if (width < 2 && height < 2) return color
  const w = Math.ceil(width / 2),
    h = Math.ceil(height / 2),
    sum = new Float32Array(w * h * 3),
    count = new Float32Array(w * h)
  for (let i = 0; i < filled.length; i++) {
    if (!filled[i]) continue
    const o = Math.floor(Math.floor(i / width) / 2) * w + Math.floor((i % width) / 2)
    count[o]++
    for (let k = 0; k < 3; k++) sum[o * 3 + k] += color[i * 3 + k]
  }
  for (let i = 0; i < sum.length; i++) sum[i] /= count[Math.floor(i / 3)] || 1
  if (count.every((v) => !v)) return color
  const low = fill(
    sum,
    count.map((v) => (v ? 1 : 0)),
    w,
    h,
  )
  for (let i = 0; i < filled.length; i++) {
    if (filled[i]) continue
    const x = Math.min(w - 1.001, Math.max(0, ((i % width) - 0.5) / 2)),
      y = Math.min(h - 1.001, Math.max(0, (Math.floor(i / width) - 0.5) / 2)),
      a = Math.max(0, Math.floor(x)),
      b = Math.max(0, Math.floor(y)),
      s = x - a,
      t = y - b
    for (let k = 0; k < 3; k++) {
      const p = (dx, dy) => low[(Math.min(h - 1, b + dy) * w + Math.min(w - 1, a + dx)) * 3 + k]
      color[i * 3 + k] = (p(0, 0) * (1 - s) + p(1, 0) * s) * (1 - t) + (p(0, 1) * (1 - s) + p(1, 1) * s) * t
    }
  }
  return color
}
