import RULES from './probes.json'

/** 点を埋める順番。i 番目に埋める点が point で、a・b は、予想に使う両どなりが何番目か（片方しかなければ同じ番号、どちらもなければ -1）。fine は、丸めの刻みに掛ける値。 */
interface Path {
  point: Int32Array
  a: Int32Array
  b: Int32Array
  fine: Float32Array
}

/**
 * 粗い格子（はじめの間隔は stride の 2 倍）から始めて、点と点の間を、高さ・東西・南北の順に埋めていく。間隔を半分にしながら繰り返す。
 * 先に埋める点の誤差は、あとの点の予想に響くので、細かく丸めてある（finer・least）。
 */
function pathOf(valid: Uint8Array, [nx, ny, nz]: number[]): Path {
  const count = valid.reduce((n, v) => n + v, 0),
    path: Path = { point: new Int32Array(count), a: new Int32Array(count), b: new Int32Array(count), fine: new Float32Array(count) },
    order = new Int32Array(valid.length).fill(-1),
    gap = [0, 0, 0].fill(RULES.stride * 2)
  let at = 0,
    left = 3 * (Math.log2(RULES.stride) + 1)
  /** gap おきの点のうち、axis の向きの半ばにある点を順に埋める。s は両どなりまでの点の数で、0 なら予想に使う点はない。 */
  const visit = (axis: number, s: number) => {
    const from = [0, 0, 0],
      fine = Math.max(RULES.least, RULES.finer ** left--),
      size = [nx, ny, nz][axis],
      step = [1, nx, nx * ny][axis] * s
    from[axis] = s
    for (let z = from[2]; z < nz; z += gap[2])
      for (let y = from[1]; y < ny; y += gap[1])
        for (let x = from[0]; x < nx; x += gap[0]) {
          const i = x + (y + z * ny) * nx,
            k = axis === 0 ? x : axis === 1 ? y : z
          if (!valid[i]) continue
          const before = s ? order[i - step] : -1,
            after = s && k + s < size ? order[i + step] : -1
          order[i] = at
          path.point[at] = i
          path.a[at] = before < 0 ? after : before
          path.b[at] = after < 0 ? before : after
          path.fine[at++] = fine
        }
  }
  visit(0, 0)
  for (let s = RULES.stride; s >= 1; s /= 2)
    for (const axis of [1, 0, 2]) {
      visit(axis, s)
      gap[axis] = s
    }
  return path
}

/** 使わない点（壁の中など）を、まわりの点の平均で、外側から順に埋める。壁ぎわの面が、補間でこの点も読むため。 */
function fill(v: Float32Array, lanes: Int32Array, valid: Uint8Array, [nx, ny, nz]: number[]): void {
  const n = valid.length,
    known = valid.slice(),
    sum = new Float64Array(12)
  let rest: number[] = []
  for (let i = 0; i < n; i++) if (!valid[i]) rest.push(i)
  for (let turn = 0; turn < 10 && rest.length; turn++) {
    const now: number[] = [],
      later: number[] = []
    for (const i of rest) {
      const x = i % nx,
        y = Math.floor(i / nx) % ny,
        z = Math.floor(i / (nx * ny))
      let count = 0
      sum.fill(0)
      for (let c = Math.max(z - 1, 0); c <= z + 1 && c < nz; c++)
        for (let b = Math.max(y - 1, 0); b <= y + 1 && b < ny; b++)
          for (let a = Math.max(x - 1, 0); a <= x + 1 && a < nx; a++) {
            const j = a + (b + c * ny) * nx
            if (!known[j]) continue
            count++
            for (let k = 0; k < 12; k++) sum[k] += v[lanes[k] + j * 4]
          }
      ;(count ? now : later).push(i)
      if (count) for (let k = 0; k < 12; k++) v[lanes[k] + i * 4] = sum[k] / count
    }
    for (const i of now) known[i] = 1
    rest = later
  }
}

/** 16 ビットの小数に直す。0.00006 より小さい値は 0 にする。three.js の toHalfFloat は、300 万個には遅い。 */
export function halves(v: Float32Array): Uint16Array<ArrayBuffer> {
  const bits = new Uint32Array(v.buffer),
    out = new Uint16Array(v.length)
  for (let i = 0; i < out.length; i++) {
    const size = bits[i] & 0x7fffffff
    out[i] = size < 0x38800000 ? 0 : ((bits[i] >>> 16) & 0x8000) | ((size - 0x38000000 + 0x1000) >> 13)
  }
  return out
}

/**
 * 光の格子（probe.bin）をほどく。詰める側は pipeline/probe.py。
 * 中身は、使う点の表（1 点 1 バイト）と、使う点の値。値は、両どなりの平均で予想して、予想との差だけを、刻み（probes.json）で割った整数で書いてある。
 * 戻り値は 16 ビットの小数で、赤・緑・青の順に、1 点につき 4 つ（平均の明るさと、明るい向き x・y・z）。
 */
export function openProbes(packed: Uint8Array, size: number[]): Uint16Array<ArrayBuffer> {
  const n = size[0] * size[1] * size[2],
    valid = packed.subarray(0, n),
    { point, a, b, fine } = pathOf(valid, size),
    count = point.length,
    v = new Float32Array(n * 12),
    line = new Float32Array(count),
    lanes = Int32Array.from({ length: 12 }, (_, k) => (k >> 2) * n * 4 + (k & 3)) // 12 本の値の、はじめの点の場所
  let at = n
  for (let k = 0; k < 12; k++) {
    const step = (k >> 2 === 1 ? RULES.green : RULES.other)[k & 3 ? 1 : 0]
    for (let i = 0; i < count; i++) {
      // 差は、0・-1・1・-2・2… を 0 から数えた番号。1 バイトに収まらないときは、255 の後に 2 バイトで続く
      let q = packed[at++]
      if (q === 255) q = packed[at++] | (packed[at++] << 8)
      const guess = a[i] < 0 ? 0 : (line[a[i]] + line[b[i]]) / 2
      line[i] = guess + ((q >> 1) ^ -(q & 1)) * step * fine[i]
    }
    for (let i = 0; i < count; i++) v[lanes[k] + point[i] * 4] = line[i]
  }
  if (at !== packed.length) throw new Error(`probe.bin の大きさが light.json と合わない（${packed.length} バイト。読めたのは ${at}）`)
  // 明るさは対数、向きは明るさとの比で、赤と青は緑との差になっている
  for (const i of point)
    for (const c of [0, 2, 1]) {
      const o = (c * n + i) * 4,
        green = (n + i) * 4
      if (c !== 1) for (let k = 0; k < 4; k++) v[o + k] += v[green + k]
      const light = Math.exp(v[o])
      v[o] = Math.max(light - RULES.dark, 0)
      for (let k = 1; k < 4; k++) v[o + k] *= light
    }
  fill(v, lanes, valid, size)
  return halves(v)
}
