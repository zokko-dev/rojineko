import { expect, it } from 'vitest'
import { MOST, Patches, WIDEST, type Rect } from '../src/render/patches'

const area = (l: Rect[]) => l.reduce((n, [x0, y0, x1, y1]) => n + (x1 - x0) * (y1 - y0), 0)
const around = (x: number, y: number, r = 1): Rect => [x - r, y - r, x + r, y + r]

it('何も動いていなければ、描き直す範囲はない', () => {
  expect(new Patches().take()).toEqual([])
})

it('近くの物は 1 つにまとめ、離れた物は別に描く', () => {
  const p = new Patches()
  for (const x of [0, 0.6, 1.2, 1.8]) p.add(around(x, 0))
  p.add(around(20, 0))
  expect(p.take()).toEqual([
    [-1, -1, 2.8, 1],
    [19, -1, 21, 1],
  ])
  expect(p.take()).toEqual([])
})

it('一度にたくさん動いても、1 フレームの数と広さは上限を超えず、残りは次に描く', () => {
  const p = new Patches(),
    all = Array.from({ length: 30 }, (_, i) => around((i % 6) * 5, Math.floor(i / 6) * 5, 1.1)),
    done: Rect[] = []
  for (const r of all) p.add(r)
  for (let k = 0; k < 30 && done.length < all.length; k++) {
    const now = p.take()
    expect(now.length).toBeLessThanOrEqual(MOST)
    expect(area(now)).toBeLessThanOrEqual(WIDEST)
    done.push(...now)
  }
  expect(done).toEqual(all)
})
