import { DataUtils } from 'three'
import { describe, expect, it } from 'vitest'
import { pelts } from '../src/cat/fur'
import { Loft, SIZE, paint } from '../src/play/plumage'
import { HIGH, WIDE, shrink } from '../src/render/reflection'
import { mark } from './stamp'

/** 左足・右足・胸の指紋。皮膚の位置・向き・骨の重み・毛の下地・三角形と、毛の通り道・根もとの向き・骨の重み・太さなど・角度。 */
const PELTS = [
  [377761298, 5051754, 41419530, 10760169, 2631308559, 288759671, 23465068, 39277897, 53873452, 6058128],
  [377761298, 5051754, 41419530, 10760169, 2631308559, 290003146, 23509129, 39334586, 54003476, 6024812],
  [1975489, 1945360, 9102637, 3573501, 21714208, 18388590, 9562397, 15722528, 27588095, 2407917],
]

describe('起動時に計算で作る物', () => {
  it('前足と胸は、決まった形で、決まった所に毛が生える', () => {
    // 毛は三角形の並びの順に乱数で植えるので、並びが変わるだけで、全部の毛が違う所に生える。わざと変えたときは、撮り比べてから、ここの数を直す
    const now = pelts().map(({ skin: { pos, nor, wei, ext, idx }, fur }) => [
      ...[mark(pos, 1e-5), mark(nor, 1e-3), mark(wei, 1e-3), mark(ext, 1e-3), mark(idx)],
      ...[mark(fur.path, 1e-4), mark(fur.normal), mark(fur.weight), mark(fur.misc, 1e-3), mark(fur.angle, 1e-2)],
    ])
    expect(now.length).toBe(3)
    // 三角関数の末尾の桁は、機械で違う
    for (const [i, marks] of now.entries())
      for (const [k, m] of marks.entries()) expect(Math.abs(m - PELTS[i][k]), `${i} ${k}`).toBeLessThanOrEqual(3)
  }, 60_000)

  it('雀の羽の絵は、決まった所に決まった色が出る', () => {
    const { color, detail } = paint(new Loft())
    // 背、脇、胸、腹、翼の羽 3 種、くちばし、足、目
    for (const [x, y, ...right] of [
      [150, 40, 78, 53, 36, 255, 123, 135, 168, 255],
      [420, 210, 91, 62, 42, 255, 128, 148, 168, 255],
      [700, 60, 105, 81, 56, 255, 126, 130, 168, 251],
      [820, 480, 212, 206, 193, 255, 123, 124, 168, 255],
      [96, 700, 35, 28, 23, 255, 128, 127, 142, 255],
      [420, 640, 52, 42, 34, 255, 125, 124, 142, 255],
      [870, 600, 60, 48, 38, 255, 130, 129, 142, 254],
      [60, 900, 47, 44, 42, 255, 128, 127, 106, 255],
      [200, 850, 156, 118, 87, 255, 128, 128, 127, 255],
      [300, 800, 19, 12, 10, 255, 128, 128, 10, 255],
    ]) {
      const i = (y * SIZE + x) * 4,
        off = [...color.subarray(i, i + 4), ...detail.subarray(i, i + 4)].map((v, k) => Math.abs(v - right[k]))
      expect(Math.max(...off), `${x}, ${y}`).toBeLessThanOrEqual(1)
    }
  }, 60_000) // 混んだ機械では時間が掛かる

  it('映り込みの空は、明るさの平均で縮め、下の段から並び、地平線の下は地面の色になる', () => {
    // 半分が明るさ 9、半分が 0 の縞。天頂の段だけは、赤を消す
    const size = 2,
      strip = (y: number) =>
        Uint8ClampedArray.from({ length: WIDE * size * size * 4 }, (_, i) => (i % 4 === 3 || ((i >> 2) % 2 && (y || i % 4)) ? 255 : 0)),
      sky = shrink(strip, HIGH / 2 + 1),
      at = (row: number) => Array.from(sky.subarray(row * WIDE * 4, row * WIDE * 4 + 4), DataUtils.fromHalfFloat)
    expect(at(HIGH - 1)).toEqual([0, 4.5, 4.5, 1])
    expect(at(HIGH / 2)).toEqual([4.5, 4.5, 4.5, 1])
    at(0).forEach((v, c) => expect(v).toBeCloseTo([0.3, 0.28, 0.25, 1][c], 3))
  })
})
