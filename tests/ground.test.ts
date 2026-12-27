import { expect, it } from 'vitest'
import { Vector3 } from 'three'
import places from '../src/play/places.json'
import { GROUND } from '../src/core/ground'
import { grainTexture } from '../src/render/grain'
import { town, world } from './town'

it('町の面の種類は、すべて性質の表にある', () => {
  for (const t of world.tags) expect(GROUND, t).toHaveProperty(t)
})

it('粒の画像は平均がちょうど中間で、遠くでは消える。端もつながる', () => {
  const t = grainTexture(),
    d = t.image.data as Uint8Array,
    w = t.image.width,
    n = w * w
  for (let c = 0; c < 4; c++) {
    let s = 0
    for (let i = 0; i < n; i++) s += d[i * 4 + c]
    expect(Math.abs(s / n - 127.5), `成分 ${c}`).toBeLessThan(2)
  }
  // 端をまたぐ隣どうしの差が、内側の隣どうしの差と同じくらい
  const step = (x0: number, x1: number) => {
    let s = 0
    for (let y = 0; y < w; y++) s += Math.abs(d[(y * w + x0) * 4 + 3] - d[(y * w + x1) * 4 + 3])
    return s / w
  }
  expect(step(w - 1, 0)).toBeLessThan(step(200, 201) * 1.4 + 2)
})
it('足あとの付く範囲には、歩ける土がある', () => {
  for (const [x0, x1, z0, z1] of places.soils) {
    let soil = 0
    for (let i = 1; i < 12; i++)
      for (let j = 1; j < 12; j++) {
        const h = town.raycast(new Vector3(x0 + ((x1 - x0) * i) / 12, 2.4, z0 + ((z1 - z0) * j) / 12), new Vector3(0, -1, 0), 3)
        if (h && (h.tag === 'soil' || h.tag === 'grass') && h.normal.y > 0.8) soil++
      }
    expect(soil, `${x0}〜${x1}, ${z0}〜${z1}`).toBeGreaterThan(12)
  }
})
