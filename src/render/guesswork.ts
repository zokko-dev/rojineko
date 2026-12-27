/**
 * guess.wgsl と同じ計算を、CPU で行う。GPU の計算に失敗したときだけ使う。
 * 値の並びは、画素ごとに枚数（count）ぶんをまとめる。
 */
import { LEVELS, weigh, YUV, type Guess, type Net } from './guess'
import { pictures, type Grey } from './patchwork'

/** 一辺 size の、count 枚の実数の絵。 */
interface Sheet {
  size: number
  count: number
  data: Float32Array
}
const sheet = (size: number, count: number): Sheet => ({ size, count, data: new Float32Array(size * size * count) })

/** 縦に積んだ count 枚の灰色の絵を、1 つにまとめる。each は、値の直し方。 */
function gather({ data, width }: Grey, count: number, each = (v: number) => v): Sheet {
  const out = sheet(width, count),
    n = width * width
  for (let k = 0; k < count; k++) for (let i = 0; i < n; i++) out.data[i * count + k] = each(data[k * n + i])
  return out
}

/** 波に分ける（way が 1）か、波から戻す（−1）。re・im は 1 行ぶん。 */
function wave(re: Float64Array, im: Float64Array, way: number): void {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      ;[re[i], re[j]] = [re[j], re[i]]
      ;[im[i], im[j]] = [im[j], im[i]]
    }
  }
  for (let step = 1; step < n; step *= 2)
    for (let k = 0; k < step; k++) {
      const a = (-way * Math.PI * k) / step,
        c = Math.cos(a),
        s = Math.sin(a)
      for (let i = k; i < n; i += step * 2) {
        const j = i + step,
          x = re[j] * c - im[j] * s,
          y = re[j] * s + im[j] * c
        re[j] = re[i] - x
        im[j] = im[i] - y
        re[i] += x
        im[i] += y
      }
    }
}

/** 凹凸を、横と縦の傾きの 2 枚（0〜255 の整数）に戻す。 */
function unbend(g: Guess, dent: Grey): Sheet {
  if (!g.bend) return gather(dent, 2)
  const { mean, gain, down } = g.bend,
    d = gather(dent, 2, (v) => (v - 127.5) / gain),
    h = d.size,
    re = new Float64Array(h),
    im = new Float64Array(h),
    /** 横（stride が 1）か縦（h）の 1 行ずつに、work を行う。 */
    lines = (stride: number, work: (line: number) => void) => {
      for (let line = 0; line < h; line++) {
        const at = (i: number) => (line * (stride === 1 ? h : 1) + i * stride) * 2
        for (let i = 0; i < h; i++) {
          re[i] = d.data[at(i)]
          im[i] = d.data[at(i) + 1]
        }
        work(line)
        for (let i = 0; i < h; i++) {
          d.data[at(i)] = re[i]
          d.data[at(i) + 1] = im[i]
        }
      }
    },
    signed = (i: number) => (i < h / 2 ? i : i - h)
  lines(1, () => wave(re, im, 1))
  lines(h, (line) => {
    wave(re, im, 1)
    const fx = signed(line),
      kx = fx === -h / 2 ? 0 : fx
    for (let i = 0; i < h; i++) {
      const fy = signed(i),
        ky = fy === -h / 2 ? 0 : fy,
        r = Math.max(Math.hypot(fx, fy), 1),
        x = re[i]
      re[i] = (-ky * x - kx * im[i]) / r
      im[i] = (kx * x - ky * im[i]) / r
    }
    wave(re, im, -1)
  })
  lines(1, () => wave(re, im, -1))
  for (let i = 0; i < h * h; i++) {
    d.data[i * 2] = level(d.data[i * 2] / (h * h) + mean[0])
    d.data[i * 2 + 1] = level((down * d.data[i * 2 + 1]) / (h * h) + mean[1])
  }
  return d
}
const level = (v: number) => Math.min(255, Math.max(0, Math.round(v)))

function halve(a: Sheet): Sheet {
  const out = sheet(a.size / 2, a.count),
    { count, size } = a
  for (let y = 0; y < out.size; y++)
    for (let x = 0; x < out.size; x++)
      for (let k = 0; k < count; k++) {
        const at = (y * 2 * size + x * 2) * count + k
        out.data[(y * out.size + x) * count + k] =
          (a.data[at] + a.data[at + count] + a.data[at + size * count] + a.data[at + (size + 1) * count]) / 4
      }
  return out
}

/** なめらかに 2 倍へ広げて、to に足す。GPU が絵を読むときの補い方と同じ。 */
function spread(a: Sheet, to: Sheet): void {
  const { size, count, data } = a
  for (let y = 0; y < to.size; y++) {
    const near = (y >> 1) * size,
      far = (((y >> 1) + (y & 1 ? 1 : size - 1)) % size) * size
    for (let x = 0; x < to.size; x++) {
      const i = x >> 1,
        j = (i + (x & 1 ? 1 : size - 1)) % size,
        at = (y * to.size + x) * count
      for (let k = 0; k < count; k++)
        to.data[at + k] +=
          0.5625 * data[(near + i) * count + k] +
          0.1875 * (data[(near + j) * count + k] + data[(far + i) * count + k]) +
          0.0625 * data[(far + j) * count + k]
    }
  }
}

/** まわりの 3×3 画素に重みを掛けて足す。 */
function sense(a: Sheet, weights: Float32Array, count: number): Sheet {
  const out = sheet(a.size, count),
    { size } = a
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const at = (y * size + x) * count
      let w = 0
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const from = (((y + dy + size) % size) * size + ((x + dx + size) % size)) * a.count
          for (let p = 0; p < a.count; p++) {
            const v = a.data[from + p]
            for (let k = 0; k < count; k++) out.data[at + k] += v * weights[w++]
          }
        }
    }
  return out
}

/** 見当に、外れた分を足した絵。levels は、細かい段から順に並べた、回路が読む絵。 */
function finish(net: Net | null, levels: Sheet[], size: number, relief: number, rest?: Grey): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(size * size)
  if (!net) return rest ? new Uint8ClampedArray(rest.data) : out.fill(128)
  const count = net.step.length,
    parts = weigh(net, size, relief)
  let sum: Sheet | undefined
  for (let i = LEVELS - 1; i >= 0; i--) {
    const now = sense(levels[i], parts[i].weights, count)
    if (sum) spread(sum, now)
    sum = now
  }
  const [mean, width] = net.out
  for (let i = 0; i < out.length; i++) {
    let v = 0
    for (let k = 0; k < count; k++) {
      const h = sum!.data[i * count + k] + net.bias[k]
      v += (k < count - 1 ? Math.max(h, 0) : h) * net.turn[k]
    }
    out[i] = v * width + mean + (rest ? rest.data[i] - 127.5 : 0)
  }
  return out
}

/** 3 つの値に、3 行の行列を掛ける。 */
const mix = (rows: number[][], base: number[], from: Sheet, k: number, i: number) =>
  rows[k][0] * from.data[i * 3] + rows[k][1] * from.data[i * 3 + 1] + rows[k][2] * from.data[i * 3 + 2] + base[k]

/** 1 つの材質の、赤・緑・青・粗さと、凹凸の x・y・陰。color は、色の主成分か、赤・緑・青を、縦に積んだ絵。 */
export function fill(g: Guess, color: Grey, dent: Grey, rough?: Grey, mask?: Grey): Uint8ClampedArray<ArrayBuffer>[] {
  const size = color.width,
    relief = dent.width,
    sent = gather(color, 3),
    tones = g.tones ? sent : { ...sent, data: sent.data.map((_, i) => mix(YUV, [0, 0, 0], sent, i % 3, Math.floor(i / 3))) },
    slopes = unbend(g, dent),
    /** 見当に使う形にそろえる。from は、面の始まりの番号。 */
    even = (a: Sheet, from: number): Sheet => ({
      ...a,
      data: a.data.map((v, i) => (v - g.middle[from + (i % a.count)]) / g.scale[from + (i % a.count)]),
    }),
    rgb = [0, 1, 2].map((k) =>
      new Uint8ClampedArray(size * size).map((_, i) => (g.tones ? mix(g.tones.back, g.tones.base, sent, k, i) : sent.data[i * 3 + k])),
    ),
    xy = [0, 1].map((k) => new Uint8ClampedArray(relief * relief).map((_, i) => slopes.data[i * 2 + k])),
    own = even(tones, 0)
  let t = own,
    d = even(slopes, 3)
  while (t.size > relief) t = halve(t)
  const levels = Array.from({ length: LEVELS }, (_, i) => {
    if (i) {
      t = halve(t)
      d = halve(d)
    }
    const both = sheet(t.size, 5)
    for (let k = 0; k < t.size * t.size; k++) {
      both.data.set(t.data.subarray(k * 3, k * 3 + 3), k * 5)
      both.data.set(d.data.subarray(k * 2, k * 2 + 2), k * 5 + 3)
    }
    return both
  })
  return [
    ...rgb,
    finish(g.rough, size > relief ? [own, ...levels] : levels, size, relief, rough),
    ...xy,
    finish(g.mask, levels, relief, relief, mask),
  ]
}

/** 絵の画素を読む。count が 1 なら灰色、3 なら赤・緑・青を縦に積む。 */
export function pixels(image: ImageBitmap, count: number): Grey {
  const { width, height } = image,
    n = width * height,
    c = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })!
  c.drawImage(image, 0, 0)
  const { data } = c.getImageData(0, 0, width, height)
  return { data: Uint8Array.from({ length: n * count }, (_, i) => data[(i % n) * 4 + Math.floor(i / n)]), width }
}

/** 1 つの材質の、色・粗さ・凹凸・陰。images は guess.ts の PARTS の順。 */
export function guesswork(g: Guess, images: (ImageBitmap | undefined)[]): Promise<ImageBitmap[]> {
  const [color, dent, rough, mask] = images.map((image, i) => image && pixels(image, i || g.tones ? 1 : 3)),
    planes = fill(g, color!, dent!, rough, mask)
  return pictures(color!.width, planes.slice(0, 4), dent!.width, planes.slice(4))
}
