import { describe, expect, it } from 'vitest'
import { sew, type Grey } from '../src/render/patchwork'
import { places, type Quilt } from '../src/render/quilt'

/** 256 画素四方の色の絵と、半分の大きさの凹凸の絵。地図は 128 画素四方で、どこも元と同じ場所を写す。 */
const SIZE = 256,
  HALF = SIZE / 2,
  still: Quilt = {
    size: SIZE,
    relief: HALF,
    moves: [0, 0, 20, -6],
    green: 2,
    guess: [Array(25).fill(0), Array(131).fill(0), Array(75).fill(0)],
    low: [100, 0, 0, 200, 128, 128, 240],
    span: [0, 0, 0, 0, 0, 0, 0],
  },
  grey = (width: number, height: number, f: (x: number, y: number) => number): Grey => ({
    data: Uint8Array.from({ length: width * height }, (_, i) => f(i % width, Math.floor(i / width))),
    width,
  }),
  even = (width: number, height = width) => grey(width, height, () => 128),
  wave = (x: number, y: number) => 128 + Math.round(20 * Math.sin(x / 7) + 15 * Math.cos(y / 5)),
  /** どこも元と同じ場所を写す地図。 */
  here = new Uint16Array(HALF * HALF),
  /** 明るさ・色み・粗さ・横の傾き・縦の傾き・陰・粗い絵。 */
  flat = () => [even(SIZE), even(HALF, SIZE), even(SIZE), even(HALF), even(HALF), even(HALF), grey(16, 112, () => 0)],
  /** weights の at 番目から始まる 5×5 の、まん中の画素だけに重みを付ける。 */
  middle = (count: number, at: number, w: number) => Array.from({ length: count }, (_, i) => (i === at + 12 ? w : 0))

describe('CPU の組み立て', () => {
  it('元と同じ場所から写せば、粗い絵に細かい模様を足した絵になる', () => {
    const parts = flat()
    parts[0] = grey(SIZE, SIZE, wave)
    parts[2] = grey(SIZE, SIZE, () => 131)
    const [r, g, b, rough] = sew(still, 0, parts, here)
    for (const at of [0, 77 * SIZE + 200, SIZE * SIZE - 1]) {
      const [x, y] = [at % SIZE, Math.floor(at / SIZE)]
      expect([r[at], g[at], b[at]]).toEqual(Array(3).fill(100 + wave(x, y) - 128))
      expect(rough[at]).toBe(203)
    }
  })

  it('色みは、赤・緑・青に戻る', () => {
    const parts = flat()
    parts[1] = grey(HALF, SIZE, (_, y) => (y < HALF ? 128 + 40 : 128 - 20)) // 緑は、2 倍に強めて入れてある
    const [r, g, b] = sew(still, 0, parts, here),
      at = 200 * SIZE + 100
    expect([r[at], g[at], b[at]]).toEqual([125, 95, 85])
  })

  it('地図の番号が指すだけずらした所を写し、境目では混ぜる', () => {
    const parts = flat()
    parts[0] = grey(SIZE, SIZE, (x) => x) // 値が横の位置になる絵
    const map = here.map((_, i) => Number(i % HALF >= 32)), // 右側は、地図で 20 画素、色の絵で 40 画素右を写す
      [r] = sew({ ...still, low: [128, 0, 0, 0, 0, 0, 0] }, 0, parts, map),
      row = 90 * SIZE
    expect([r[row + 62], r[row + 65]]).toEqual([62, 105])
    expect([r[row + 63], r[row + 64]]).toEqual([63 + 10, 64 + 30])
  })

  it('粗さ・凹凸・陰は、先に届いた絵から当てた値に、残りを足して戻す', () => {
    const parts = flat(),
      guess = [
        middle(25, 0, 0.5), // 粗さは、明るさの半分
        middle(131, 25, 0.25).map((w, i) => (i === 50 + 40 ? 2 : w)), // 縦の傾きは、明るさの 1/4 と、横の傾きの残りの 2 倍
        middle(75, 50, -1), // 陰は、縦の傾きの残りの逆
      ]
    parts[0] = grey(SIZE, SIZE, () => 128 + 40)
    parts[3] = grey(HALF, HALF, () => 128 + 3)
    parts[4] = grey(HALF, HALF, () => 128 + 5)
    const q = { ...still, guess },
      at = 40 * HALF + 90
    expect(sew(q, 0, parts, here)[3][at]).toBe(220)
    expect(sew(q, 1, parts, here).map((c) => c[at])).toEqual([131, 128 + 5 + 10 + 6])
    expect(sew(q, 2, parts, here)[0][at]).toBe(235)
  })
})

describe('どこを写すかの地図', () => {
  it('印と新しい番号の列から、画素ごとの番号に戻る', () => {
    const side = 1024,
      marks = new Uint8Array((side * side) / 4),
      put = (x: number, y: number, mark: number) => (marks[(y * side + x) >> 2] |= mark << ((x & 3) * 2))
    put(2, 0, 3) // 1 行目の左の 2 つは、上がないので 0。続きは、左と同じ
    put(0, 1, 1) // 前の行の終わりではなく、上と同じ
    put(5, 1, 3) // 1 画素だけ別の番号にする。その右は、右上と同じ
    put(6, 1, 2)
    put(5, 2, 1) // 下は、左と同じ番号に戻る
    const data = new Uint8Array([...marks, ...new Uint8Array(Uint16Array.of(300, 7).buffer)]),
      out = places(data.buffer)
    expect([...out.subarray(0, 6)]).toEqual([0, 0, 300, 300, 300, 300])
    expect([...out.subarray(side, side + 8)]).toEqual([0, 0, 300, 300, 300, 7, 300, 300])
    expect([...out.subarray(2 * side + 4, 2 * side + 8)]).toEqual([300, 300, 300, 300])
    expect(out[side * side - 1]).toBe(300)
  })
})
