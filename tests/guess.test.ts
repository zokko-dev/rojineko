import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { LEVELS, TAPS, type Guess, type Net } from '../src/render/guess'
import GUESSES from '../src/render/guesses.json'
import { fill } from '../src/render/guesswork'

const DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
/** 決まった式の模様。 */
const pattern = (width: number, height: number, k: number) => ({
  width,
  data: Uint8Array.from({ length: width * height }, (_, i) => {
    const x = i % width,
      y = (i - x) / width
    return ((x * x * k + y * 7 * x + 31 * y) % 200) + 20
  }),
})
const net = (length: number, seed: number): Net => ({
  weights: Array.from({ length }, (_, i) => DIGITS[(i * i * seed + i * 5) % 63]).join(''),
  step: [0.002, 0.003, 0.0025, 0.0015],
  bias: [0.1, -0.2, 0.3, 0],
  turn: [0.7, -0.5, 0.4, 1],
  out: [150, 20],
})
/** 色の絵が凹凸の 2 倍の大きさなので、粗さのいちばん細かい段は、色だけを読む。 */
const G: Guess = {
  tones: {
    base: [5, -20, 10],
    back: [
      [0.6, 0.7, 0.3],
      [0.58, 0, -0.8],
      [0.55, -0.7, 0.5],
    ],
  },
  bend: { mean: [127.1, 128.4], gain: 0.8, down: -1 },
  middle: [120, 118, 121, 127, 128],
  scale: [50, 51, 52, 40, 41],
  rough: net((27 + 45 * 5) * 4, 17),
  mask: net(45 * 6 * 4, 29),
}
/** pipeline/guess.py の Tones・Bend・Net が、同じ式の模様から作った画素。x、y と、赤・緑・青・粗さ、または凹凸の x・y と陰。 */
const COLOR = [
    [0, 0, 195, 0, 0, 60],
    [5, 77, 151, 24, 126, 195],
    [64, 31, 202, 0, 139, 152],
    [127, 127, 228, 0, 0, 104],
    [90, 3, 180, 0, 48, 131],
  ],
  RELIEF = [
    [0, 0, 154, 209, 151],
    [5, 47, 125, 170, 149],
    [33, 31, 128, 183, 147],
    [63, 63, 177, 93, 156],
    [40, 3, 181, 139, 161],
  ]

describe('色と凹凸だけが届く材質の、CPU の控え', () => {
  const planes = fill(G, pattern(128, 384, 3), pattern(64, 128, 5), pattern(128, 128, 11)),
    near = (size: number, points: number[][], from: number) => {
      for (const [x, y, ...right] of points)
        right.forEach((v, i) => expect(Math.abs(planes[from + i][y * size + x] - v), `${x}, ${y} の ${i}`).toBeLessThanOrEqual(1))
    }
  it('色と粗さが、材質を作る側と同じになる', () => near(128, COLOR, 0))
  it('凹凸と陰が、材質を作る側と同じになる', () => near(64, RELIEF, 4))
  it('見当を付けない絵は、届いたまま使う', () => {
    const rough = pattern(128, 128, 11)
    expect(fill({ ...G, bend: null, rough: null }, pattern(128, 384, 3), pattern(64, 128, 5), rough)[3]).toEqual(
      new Uint8ClampedArray(rough.data),
    )
  })
  it('ふつうの色の絵は、届いた色のまま使う', () => {
    const color = pattern(128, 384, 3),
      n = 128 * 128
    expect(fill({ ...G, tones: null }, color, pattern(64, 128, 5)).slice(0, 3)).toEqual(
      [0, 1, 2].map((k) => new Uint8ClampedArray(color.data.subarray(k * n, (k + 1) * n))),
    )
  })
})

describe('色と凹凸だけが届く材質の表と絵', () => {
  /** AVIF の見出しから、絵の幅と高さを読む。ない絵では undefined。 */
  const shape = (name: string, kind: string): number[] | undefined => {
    const path = `public/tex/${name}_${kind}.avif`
    if (!existsSync(path)) return
    const file = readFileSync(path),
      at = file.indexOf('ispe') + 8
    return [file.readUInt32BE(at), file.readUInt32BE(at + 4)]
  }
  it.each(Object.entries(GUESSES as Record<string, Guess>))('%s は、絵の大きさと表が合っている', (name, g) => {
    const [size, tall] = shape(name, 'c')!,
      [relief, both] = shape(name, 'n')!
    expect(tall).toBe(g.tones ? size * 3 : size)
    expect(both).toBe(relief * 2)
    for (const [net, kind, n] of [
      [g.rough, 'a', size],
      [g.mask, 'm', relief],
    ] as const) {
      const rest = shape(name, kind)
      expect(rest ?? [n, n]).toEqual([n, n])
      expect(net || rest, '見当も、絵もない').toBeTruthy()
      if (!net) continue
      const planes = Array.from({ length: LEVELS }, (_, i) => (n >> i > relief ? 3 : 5) as number).reduce((a, b) => a + b, 0)
      expect(net.step.length % 4).toBe(0)
      expect(net.weights).toHaveLength(planes * TAPS * net.step.length)
      expect([net.bias.length, net.turn.length]).toEqual([net.step.length, net.step.length])
    }
  })
})
