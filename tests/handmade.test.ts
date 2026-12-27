import { describe, expect, it } from 'vitest'
import { compute } from '../src/render/handmade'
import { madeOf } from '../src/render/maker'

/** pipeline/textures.py が作った絵の画素。x、y と、赤・緑・青・粗さ・凹凸の x と y・陰。 */
const RIGHT: Record<string, number[][]> = {
  // 面 4 つと、穴、目地
  cblock: [
    [300, 120, 156, 154, 150, 237, 137, 101, 255],
    [820, 615, 146, 145, 140, 228, 141, 101, 255],
    [1401, 1023, 133, 132, 127, 232, 129, 248, 115],
    [77, 1900, 136, 135, 132, 228, 100, 116, 255],
    [519, 722, 138, 137, 132, 235, 22, 125, 144],
    [1349, 762, 134, 132, 128, 233, 135, 89, 115],
  ],
  dohan: [
    [130, 40, 132, 156, 144, 147, 106, 131, 246],
    [512, 300, 115, 123, 112, 124, 126, 130, 255],
    [777, 613, 93, 111, 102, 146, 126, 44, 111],
    [900, 1000, 137, 164, 152, 164, 126, 129, 255],
  ],
  kawara_far: [
    [90, 70, 84, 86, 89, 128, 92, 143, 167],
    [400, 555, 95, 98, 101, 129, 158, 143, 255],
    [611, 300, 91, 93, 96, 129, 37, 139, 247],
    [1000, 960, 104, 107, 110, 133, 63, 141, 255],
  ],
}

describe('計算だけで作る材質の、CPU の控え', () => {
  it.each(Object.entries(RIGHT))(
    '%s は、町を作る側と同じ絵になる',
    (name, points) => {
      const made = madeOf(name)!,
        planes = compute(made)
      expect(planes.map((p) => p.length)).toEqual(Array(7).fill(made.size ** 2))
      for (const [x, y, ...right] of points) {
        const off = planes.map((p, i) => Math.abs(p[y * made.size + x] - right[i]))
        expect(Math.max(...off), `${x}, ${y}`).toBeLessThanOrEqual(1)
      }
    },
    60_000, // 混んだ機械では、ブロック塀に時間が掛かる
  )
})
