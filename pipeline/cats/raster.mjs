// 三角形を、真っすぐな向き（平行投影）で画素に描く。奥行きの大きい方を手前とする。
/**
 * at は点ごとの x・y・奥行き、faces は三角形（点の番号 3 つずつ）。戻り値の face は、画素ごとの、いちばん手前の三角形の番号（なければ -1）。
 * 画素の真ん中が三角形に入る所を塗る。wants を渡すと、その三角形だけを描く。
 */
export function raster(at, faces, width, height, wants) {
  const depth = new Float32Array(width * height).fill(-Infinity),
    face = new Int32Array(width * height).fill(-1)
  for (let f = 0; f < faces.length / 3; f++) {
    if (wants && !wants(f)) continue
    each(at, faces, f, width, height, (i, z) => {
      if (z <= depth[i]) return
      depth[i] = z
      face[i] = f
    })
  }
  return { depth, face }
}

/** 三角形 f に入る画素ごとに、画素の番号・奥行き・2 番目と 3 番目の点の重みを渡す。grow は、外へ広げる幅（画素）。 */
export function each(at, faces, f, width, height, draw, grow = 0) {
  const [a, b, c] = [0, 1, 2].map((k) => faces[f * 3 + k] * 3),
    x = at[a],
    y = at[a + 1],
    ux = at[b] - x,
    uy = at[b + 1] - y,
    vx = at[c] - x,
    vy = at[c + 1] - y,
    det = ux * vy - uy * vx
  if (Math.abs(det) < 1e-9) return
  const size = Math.abs(det),
    // 辺までの距離が grow 以内なら、外でも入れる
    slack = grow ? [Math.hypot(ux - vx, uy - vy), Math.hypot(vx, vy), Math.hypot(ux, uy)].map((l) => (-grow * l) / size) : [0, 0, 0],
    x0 = Math.max(0, Math.ceil(x + Math.min(0, ux, vx) - 0.5 - grow)),
    x1 = Math.min(width - 1, Math.floor(x + Math.max(0, ux, vx) - 0.5 + grow)),
    y0 = Math.max(0, Math.ceil(y + Math.min(0, uy, vy) - 0.5 - grow)),
    y1 = Math.min(height - 1, Math.floor(y + Math.max(0, uy, vy) - 0.5 + grow))
  for (let j = y0; j <= y1; j++)
    for (let i = x0; i <= x1; i++) {
      const px = i + 0.5 - x,
        py = j + 0.5 - y,
        s = (px * vy - py * vx) / det,
        t = (py * ux - px * uy) / det
      if (s < slack[1] || t < slack[2] || 1 - s - t < slack[0]) continue
      draw(j * width + i, at[a + 2] * (1 - s - t) + at[b + 2] * s + at[c + 2] * t, s, t)
    }
}

/** 点を、写真の x・y（下が＋）・奥行きに写す。 */
export function project(points, { right, up, at, scale }) {
  const out = new Float32Array(points.length),
    front = cross(right, up)
  for (let i = 0; i < points.length; i += 3) {
    const p = points.subarray(i, i + 3)
    out[i] = at[0] + scale * dot(p, right)
    out[i + 1] = at[1] - scale * dot(p, up)
    out[i + 2] = dot(p, front)
  }
  return out
}

export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
export const unit = (a) => {
  const l = Math.hypot(...a) || 1
  return a.map((v) => v / l)
}
