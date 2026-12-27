/**
 * made.wgsl と同じ計算を、CPU で行う。GPU の計算に失敗したときだけ使う。
 * 乱数も式も同じなので、同じ絵になる。式を直すときは、made.wgsl と pipeline/textures.py も合わせて直す。
 */
import { kindOf, type Made } from './maker'
import { pictures } from './patchwork'

/** 画素 1 つの、赤・緑・青（線形）・粗さ・陰・高さ（m）。 */
type Look = [number, number, number, number, number, number]

const clamp = (x: number) => Math.min(Math.max(x, 0), 1),
  mix = (a: number, b: number, t: number) => a + (b - a) * t,
  ramp = (from: number, to: number, x: number) => {
    const t = clamp((x - from) / (to - from))
    return t * t * (3 - 2 * t)
  },
  hill = (x: number) => Math.exp(-x * x),
  /** 0〜1 を繰り返す位置 x の、近い方の端までの長さ。 */
  edge = (x: number) => 0.5 - Math.abs((x % 1) - 0.5)

/** NumPy の乱数（PCG64）が、1 つ進むたびに掛ける数。 */
const PACE = 0x2360ed051fc65da44385df649fccf645n

/** 乱数の列を、始まりから count 個引く。値の作り方は made.wgsl の draw と同じ。 */
function draw({ how, state, inc }: Made['streams'][number], count: number): Float32Array {
  const out = new Float32Array(count),
    step = BigInt(`0x${inc}`),
    halves = new BigUint64Array(2),
    s = new Uint32Array(halves.buffer)
  let at = BigInt(`0x${state}`)
  for (let i = 0; i < count; i++) {
    at = BigInt.asUintN(128, at * PACE + step)
    halves[0] = BigInt.asUintN(64, at)
    halves[1] = at >> 64n
    const turn = s[3] >>> 26,
      pair = [s[3] ^ s[1], s[2] ^ s[0]],
      a = pair[turn >> 5],
      b = pair[1 - (turn >> 5)],
      r = turn & 31,
      far = (r ? (a >>> r) | (b << (32 - r)) : a) >>> 0
    if (how === 0) out[i] = far / 2 ** 32
    else if (how === 1) out[i] = Number(far / 2 ** 32 > 0.955)
    else {
      const near = (r ? (b >>> r) | (a << (32 - r)) : b) >>> 0
      out[i] = 0.5 * Math.sqrt(-2 * Math.log(Math.max(far / 2 ** 32, 1e-9))) * Math.cos(2 * Math.PI * (near / 2 ** 32 - 0.5))
    }
  }
  return out
}

/** n × n 個並んだ値を、size 画素四方になめらかに広げる（3 次の補間）。戻り値は、y 行目に gain を掛けて row に足す計算。 */
function spread(grid: Float32Array, n: number, size: number): (y: number, row: Float32Array, gain: number) => void {
  const taps = Array.from({ length: size }, (_, k) => {
      const at = ((k + 0.5) / size) * n - 0.5,
        i = Math.floor(at),
        t = at - i,
        near = (d: number) => (1.5 * d - 2.5) * d * d + 1,
        far = (d: number) => ((-0.5 * d + 2.5) * d - 4) * d + 2
      return { from: [-1, 0, 1, 2].map((d) => (i + d + n) % n), w: [far(t + 1), near(t), near(1 - t), far(2 - t)] }
    }),
    wide = new Float32Array(n * size)
  for (let x = 0; x < size; x++) {
    const {
      from: [a, b, c, d],
      w: [p, q, r, s],
    } = taps[x]
    for (let y = 0; y < n; y++) wide[y * size + x] = p * grid[y * n + a] + q * grid[y * n + b] + r * grid[y * n + c] + s * grid[y * n + d]
  }
  return (y, row, gain) => {
    const [a, b, c, d] = taps[y].from.map((v) => v * size),
      [p, q, r, s] = taps[y].w.map((v) => v * gain)
    for (let x = 0; x < size; x++) row[x] += p * wide[a + x] + q * wide[b + x] + r * wide[c + x] + s * wide[d + x]
  }
}

/** 1 つの列から作る模様を、上から 1 行ずつ読む。むら（how = 0）は、細かさの違う 4 段を重ねて 0〜1 に伸ばす。 */
function pattern(stream: Made['streams'][number], size: number): (y: number) => Float32Array {
  const { how, cells, low, high } = stream,
    counts = (how === 0 ? [1, 2, 4, 8] : [1]).map((k) => cells * k),
    values = draw(
      stream,
      counts.reduce((sum, n) => sum + n * n, 0),
    ),
    row = new Float32Array(size)
  let start = 0
  const layers = counts.map((n) => spread(values.subarray(start, (start += n * n)), n, size))
  return (y) => {
    row.fill(0)
    layers.forEach((add, k) => add(y, row, 1 / 2 ** k))
    if (how === 0) for (let x = 0; x < size; x++) row[x] = clamp((row[x] - low) / (high - low))
    return row
  }
}

/** 場所ごとの性質を決める式。u は左から、v は下から 0〜1。n はその場所の、列ごとの模様。並びは made.wgsl の kind と同じ。 */
const LOOKS: ((u: number, v: number, n: number[], pieces: number[]) => Look)[] = [
  // ブロック塀
  (u, v, [wobble, fine, stain, pore, grain], pieces) => {
    const x = u * 4,
      y = v * 8,
      piece = Math.floor(x) * 8 + Math.floor(y),
      warm = pieces[piece + 32],
      joint = 1 - ramp(0.0042, 0.0085, Math.min(edge(x) * 0.4, edge(y) * 0.2) + (wobble - 0.5) * 0.003),
      pit = clamp(pore) * (1 - joint),
      face = (1 + 0.16 * grain + 0.3 * (stain - 0.5)) * pieces[piece] * (1 - 0.42 * pit) * (0.86 + 0.28 * fine),
      mortar = 0.8 + 0.4 * fine
    return [
      mix(0.285 * (1 + warm) * face, 0.235 * mortar, joint),
      mix(0.277 * face, 0.228 * mortar, joint),
      mix(0.258 * (1 - warm) * face, 0.212 * mortar, joint),
      0.86 + 0.1 * fine,
      1 - 0.55 * joint - 0.4 * pit,
      -0.0055 * joint - 0.0014 * pit + 0.0009 * fine + 0.00028 * grain + pieces[piece + 64] / 1000,
    ]
  },
  // 緑青をふいた銅板
  (u, v, [fine, big, small], pieces) => {
    const y = v * 10,
      row = Math.floor(y),
      x = (u * 4 + (row % 2) * 0.5) % 4,
      piece = row * 4 + Math.floor(x),
      lap = ramp(0, 0.06, y % 1),
      seam = ramp(0, 0.012, edge(x)),
      wear = ramp(0.52, 0.8, 0.55 * big + 0.45 * small + pieces[piece + 40]),
      light = pieces[piece] * (0.45 + 0.55 * lap) * (0.7 + 0.3 * seam),
      green = (0.72 + 0.5 * fine) * light,
      brown = (0.7 + 0.6 * fine) * light
    return [
      mix(0.255 * green, 0.135 * brown, wear * 0.75),
      mix(0.385 * green, 0.095 * brown, wear * 0.75),
      mix(0.325 * green, 0.07 * brown, wear * 0.75),
      0.62 + 0.2 * (fine - 0.5) - 0.12 * wear,
      (0.4 + 0.6 * lap) * (0.6 + 0.4 * seam),
      0.0035 * (1 - (y % 1)) - 0.0012 * (1 - seam) + 0.001 * (fine - 0.5) + pieces[piece + 80] / 1000,
    ]
  },
  // 遠い屋根の瓦
  (u, v, [fine], pieces) => {
    const x = u * 8,
      y = v * 9,
      s = x % 1,
      t = y % 1,
      wave = s < 0.72 ? -0.018 * Math.sin((Math.PI * s) / 0.72) : 0.03 * Math.sin((Math.PI * (s - 0.72)) / 0.28),
      lip = 1 - ramp(0, 0.1, 1 - t),
      shade = (1 - 0.75 * lip) * (1 - 0.35 * hill((s - 0.7) / 0.05)) * (1 - 0.3 * hill(s / 0.05)),
      light = pieces[Math.floor(x) * 9 + Math.floor(y)] * (0.75 + 0.5 * fine) * (0.35 + 0.65 * shade)
    return [0.115 * light, 0.122 * light, 0.13 * light, 0.42 + 0.2 * fine, shade, wave + 0.03 * (1 - t)]
  },
]

const srgb = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)

/** 1 つの材質の、赤・緑・青・粗さ・凹凸の x と y・陰。どれも size 画素四方。 */
export function compute(made: Made): Uint8ClampedArray<ArrayBuffer>[] {
  const { size, span, pieces } = made,
    look = LOOKS[kindOf(made)],
    patterns = made.streams.map((s) => pattern(s, size)),
    heights = new Float32Array(size * size),
    out = Array.from({ length: 7 }, () => new Uint8ClampedArray(size * size)),
    [red, green, blue, rough, dentX, dentY, shade] = out
  for (let y = 0, at = 0; y < size; y++) {
    const rows = patterns.map((read) => read(y))
    for (let x = 0; x < size; x++, at++) {
      const [r, g, b, matte, dim, height] = look(
        (x + 0.5) / size,
        1 - (y + 0.5) / size,
        rows.map((row) => row[x]),
        pieces,
      )
      red[at] = srgb(r) * 255
      green[at] = srgb(g) * 255
      blue[at] = srgb(b) * 255
      rough[at] = matte * 255
      shade[at] = dim * 255
      heights[at] = height
    }
  }
  // 高さの傾きから、面の向きを求める。端は反対側へつながる
  const last = size - 1,
    steep = size / (2 * span)
  for (let y = 0, at = 0; y < size; y++)
    for (let x = 0; x < size; x++, at++) {
      const dx = (heights[y * size + ((x - 1) & last)] - heights[y * size + ((x + 1) & last)]) * steep,
        dy = (heights[((y + 1) & last) * size + x] - heights[((y - 1) & last) * size + x]) * steep,
        half = 127.5 / Math.hypot(dx, dy, 1)
      dentX[at] = 127.5 + dx * half
      dentY[at] = 127.5 + dy * half
    }
  return out
}

/** 1 つの材質の、色・粗さ・凹凸（x と y を縦に積む）・陰。 */
export function handmade(made: Made): Promise<ImageBitmap[]> {
  const planes = compute(made)
  return pictures(made.size, planes.slice(0, 4), made.size, planes.slice(4))
}
