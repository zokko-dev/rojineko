/**
 * quilt.wgsl と同じ計算を、CPU で行う。GPU の計算に失敗したときだけ使う。
 * 地図も式も同じなので、同じ絵になる。式を直すときは、quilt.wgsl と pipeline/quilt.py も合わせて直す。
 */
import { PLANES, type Quilt } from './quilt'

/** 灰色の絵。1 画素に 1 つの値。 */
export interface Grey {
  data: Uint8Array
  width: number
}
/** 細かい模様の絵で、差のない所の値。 */
const EVEN = 128

/** 細かい模様の絵の値を、差のない所を 0 にして読む。絵より小さい size を頼むと、4 画素ずつならす。 */
function fine({ data, width }: Grey, size: number): Float32Array {
  const step = width / size,
    out = new Float32Array(size * size)
  for (let y = 0; y < width; y++)
    for (let x = 0; x < width; x++) out[Math.floor(y / step) * size + Math.floor(x / step)] += (data[y * width + x] - EVEN) / step ** 2
  return out
}

/** size 画素四方の絵 from の、まわり side×side 画素から当てた値を out に足す。weights は左上から並ぶ重み。 */
function guess(out: Float32Array, from: Float32Array, size: number, side: number, weights: number[]): void {
  const half = (side - 1) / 2
  weights.forEach((w, k) => {
    if (!w) return
    const right = (k % side) - half,
      below = Math.floor(k / side) - half
    for (let y = 0; y < size; y++) {
      const row = ((y + below) & (size - 1)) * size
      for (let x = 0; x < size; x++) out[y * size + x] += w * from[row + ((x + right) & (size - 1))]
    }
  })
}

/** 色みの 2 成分を、size 画素四方に伸ばす。絵は縦に 2 枚積んであり、2 枚目（緑）は green 倍に強めてある。 */
function hues({ data, width: n }: Grey, size: number, green: number): Float32Array[] {
  const at = Array.from({ length: size }, (_, k) => {
    const t = ((k + 0.5) * n) / size - 0.5,
      i = Math.floor(t)
    return { a: i & (n - 1), b: (i + 1) & (n - 1), f: t - i }
  })
  return [1, green].map((strength, i) => {
    const start = i * n * n,
      out = new Float32Array(size * size)
    at.forEach(({ a: up, b: down, f: g }, y) =>
      at.forEach(({ a, b, f }, x) => {
        const read = (row: number) => data[start + row * n + a] * (1 - f) + data[start + row * n + b] * f
        out[y * size + x] = (read(up) * (1 - g) + read(down) * g - EVEN) / strength
      }),
    )
    return out
  })
}

/** 粗い絵の 1 枚を、なめらかな曲線（3 次の B スプライン）で size 画素四方に伸ばす。 */
function spread(plane: Float32Array, n: number, size: number): Float32Array {
  const taps = Array.from({ length: size }, (_, k) => {
      const t = ((k + 0.5) * n) / size - 0.5,
        i = Math.floor(t),
        f = t - i,
        g = 1 - f
      return { i, w: [g ** 3, 3 * f ** 3 - 6 * f ** 2 + 4, 3 * g ** 3 - 6 * g ** 2 + 4, f ** 3].map((v) => v / 6) }
    }),
    wide = new Float32Array(n * size),
    out = new Float32Array(size * size)
  for (let y = 0; y < n; y++)
    taps.forEach(({ i, w }, x) => {
      for (let k = 0; k < 4; k++) wide[y * size + x] += w[k] * plane[y * n + ((i + k - 1) & (n - 1))]
    })
  taps.forEach(({ i, w }, y) => {
    for (let k = 0; k < 4; k++) {
      const row = ((i + k - 1) & (n - 1)) * size
      for (let x = 0; x < size; x++) out[y * size + x] += w[k] * wide[row + x]
    }
  })
  return out
}

/** 写す元の絵を、当てる式で元に戻した、細かい模様。kind は絵の種類（0 = 色と粗さ、1 = 凹凸、2 = 陰）で、成分ごとに 1 枚ずつ返す。 */
function sources(q: Quilt, kind: number, [light, tint, rough, across, down, shade]: Grey[]): Float32Array[] {
  const size = kind ? q.relief : q.size,
    weights = q.guess[kind],
    bright = fine(light, size)
  if (kind === 0) {
    const a = fine(rough, size)
    guess(a, bright, size, 5, weights)
    return [bright, ...hues(tint, size, q.green), a]
  }
  const x = fine(across, size),
    y = fine(down, size)
  if (kind === 1) {
    guess(y, bright, size, 5, weights.slice(25, 50))
    guess(y, x, size, 9, weights.slice(50))
    guess(x, bright, size, 5, weights.slice(0, 25)) // 縦の傾きは、横の傾きの残りから当てるので、これを最後にする
    return [x, y]
  }
  const m = fine(shade, size)
  ;[bright, x, y].forEach((from, i) => guess(m, from, size, 5, weights.slice(i * 25, i * 25 + 25)))
  return [m]
}

/** 1 枚を作る。kind は絵の種類（0 = 色と粗さ、1 = 凹凸、2 = 陰）、parts は quilt.ts の FILES の順、places は地図。戻り値は成分ごとの絵（0 では赤・緑・青・粗さ）。 */
export function sew(q: Quilt, kind: number, parts: Grey[], places: Uint16Array): Uint8ClampedArray<ArrayBuffer>[] {
  const planes = parts[6],
    size = kind ? q.relief : q.size,
    [first, count] = PLANES[kind],
    n = planes.width,
    low = Array.from({ length: count }, (_, i) => {
      const from = (first + i) * n * n,
        [start, width] = [q.low[first + i], q.span[first + i] / 255]
      return spread(
        Float32Array.from(planes.data.subarray(from, from + n * n), (v) => start + v * width),
        n,
        size,
      )
    }),
    from = sources(q, kind, parts),
    out = low.map(() => new Uint8ClampedArray(size * size)),
    value = [0, 0, 0, 0],
    // 地図の 4 点を、近さに応じて混ぜる。side は地図の一辺、step は地図の 1 画素が何画素ぶんか
    side = Math.sqrt(places.length),
    step = size / side

  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / step - 0.5,
      j = Math.floor(v)
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / step - 0.5,
        i = Math.floor(u),
        at = y * size + x
      for (let c = 0; c < count; c++) value[c] = low[c][at]
      for (let k = 0; k < 4; k++) {
        const [a, b] = [k & 1, k >> 1],
          share = (a ? u - i : 1 - u + i) * (b ? v - j : 1 - v + j)
        if (!share) continue
        const move = places[((j + b) & (side - 1)) * side + ((i + a) & (side - 1))] * 2,
          source = ((y + q.moves[move + 1] * step) & (size - 1)) * size + ((x + q.moves[move] * step) & (size - 1))
        for (let c = 0; c < count; c++) value[c] += share * from[c][source]
      }
      if (kind === 0) {
        // 明るさと色みから、赤・緑・青に戻す
        const [light, co, cg] = value,
          pale = light - cg / 2
        value[0] = pale + co / 2
        value[1] = light + cg / 2
        value[2] = pale - co / 2
      }
      for (let c = 0; c < count; c++) out[c][at] = value[c]
    }
  }
  return out
}

/** 灰色の絵の画素を読む。 */
export function read(image: ImageBitmap): Grey {
  const { width, height } = image,
    c = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })!
  c.drawImage(image, 0, 0)
  const pixels = c.getImageData(0, 0, width, height).data,
    data = new Uint8Array(width * height)
  for (let i = 0; i < data.length; i++) data[i] = pixels[i * 4]
  return { data, width }
}

/** 赤・緑・青に入れる絵を渡すと、1 枚の画像にする。 */
function paint(width: number, r: Uint8ClampedArray, g = r, b = r): Promise<ImageBitmap> {
  const d = new Uint8ClampedArray(r.length * 4).fill(255)
  for (let i = 0; i < r.length; i++) {
    d[i * 4] = r[i]
    d[i * 4 + 1] = g[i]
    d[i * 4 + 2] = b[i]
  }
  return createImageBitmap(new ImageData(d, width), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' })
}

/** 赤・緑・青・粗さ（size 画素四方）と、凹凸の x・y・陰（relief 画素四方）を、色・粗さ・凹凸（x と y を縦に積む）・陰の 4 枚にする。 */
export function pictures(
  size: number,
  [r, g, b, rough]: Uint8ClampedArray[],
  relief: number,
  [x, y, shade]: Uint8ClampedArray[],
): Promise<ImageBitmap[]> {
  const both = new Uint8ClampedArray(x.length * 2)
  both.set(x)
  both.set(y, x.length)
  return Promise.all([paint(size, r, g, b), paint(size, rough), paint(relief, both), paint(relief, shade)])
}

/** 1 つの材質の、色・粗さ・凹凸・陰。images は quilt.ts の FILES の順で、呼ぶとほどき始める。places は地図。 */
export async function patchwork(q: Quilt, images: (() => Promise<ImageBitmap>)[], places: Uint16Array): Promise<ImageBitmap[]> {
  const parts: Grey[] = []
  for (const open of images) {
    const image = await open()
    parts.push(read(image))
    image.close()
  }
  const [color, dent, shade] = [0, 1, 2].map((kind) => sew(q, kind, parts, places))
  return pictures(q.size, color, q.relief, [...dent, ...shade])
}
