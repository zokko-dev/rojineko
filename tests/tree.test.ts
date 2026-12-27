import { Vector3 } from 'three'
import { expect, it } from 'vitest'
import { Cat } from '../src/core/cat'
import { idle } from './fixtures'
import { town, world } from './town'

/** 遊べる範囲の木の根もと（x, z, 大きさ）。 */
const TREES = (world.props as { n: string; p: number[]; s: number }[])
  .filter((p) => p.n === 'tree' && p.p[0] > world.limit.x0 && p.p[0] < world.limit.x1 && p.p[2] > world.limit.z0 && p.p[2] < world.limit.z1)
  .map((p) => ({ x: p.p[0], z: p.p[2], s: p.s }))

it('登れるのは幹と太い枝だけで、葉や小枝の上には立てない', () => {
  expect(TREES.length).toBeGreaterThan(0)
  // 木のまわりを 8 cm おきに真上から調べ、足場になる木の部分が、幹のまわりの低い所にしかないこと
  let bark = 0
  for (const t of TREES)
    for (let x = -3.4; x <= 3.4; x += 0.08)
      for (let z = -3.4; z <= 3.4; z += 0.08) {
        const h = town.raycast(new Vector3(t.x + x * t.s, 5.4 * t.s, t.z + z * t.s), new Vector3(0, -1, 0), 5.5 * t.s)
        if (h?.tag !== 'bark') continue
        bark++
        expect(Math.hypot(x, z), '幹からの距離').toBeLessThan(1.6)
        expect(h.point.y / t.s, '高さ').toBeLessThan(2.3)
      }
  expect(bark).toBeGreaterThan(20)
})

it('幹の先まで登ると、落ちずにそこでとまる', () => {
  const c = new Cat(town, world.limit),
    still: number[] = []
  c.place(-4.55, 0.3, -2.7, 0.35)
  let best = 0
  for (let i = 0; i < 120 * 12; i++) {
    c.step(1 / 120, { ...idle, y: 1 })
    best = Math.max(best, c.pos.y)
    if (i > 120 * 9) still.push(c.pos.y)
  }
  expect(best).toBeGreaterThan(0.65)
  expect(Math.min(...still)).toBeGreaterThan(best - 0.5)
})

it('庭の木に、どの向きから近づいても、幹へ歩いていくだけで登れる', () => {
  const [tx, tz] = [-5, -3.6],
    got: string[] = []
  let ok = 0,
    tried = 0
  for (let k = 0; k < 24; k++) {
    // まわりから、目の高さの少し上に見える幹へ向かう
    const a = (k * Math.PI) / 12,
      c = new Cat(town, world.limit)
    c.place(tx + Math.sin(a) * 1.2, 0.3, tz + Math.cos(a) * 1.2, 0)
    const o = new Vector3(c.pos.x, c.pos.y + 0.6, c.pos.z),
      base = Math.atan2(-(tx - o.x), -(tz - o.z))
    let best = 9
    for (let d = -0.45; d <= 0.45; d += 0.05) {
      const y = base + d,
        h = town.raycast(o, new Vector3(-Math.sin(y), 0, -Math.cos(y)), 1.6)
      if (h?.tag === 'bark') {
        const face = -(h.normal.x * -Math.sin(y) + h.normal.z * -Math.cos(y))
        if (face > 0.8 && h.distance < best) {
          best = h.distance
          c.yaw = y
        }
      }
    }
    if (best > 8) continue
    tried++
    let top = 0
    for (let i = 0; i < 120 * 7; i++) {
      c.step(1 / 120, { ...idle, y: 1 })
      top = Math.max(top, c.pos.y)
      expect(c.events.some((e) => e.type === 'leap')).toBe(false)
      c.events.length = 0
    }
    if (top > 0.65) ok++ // いちばん低い枝分かれ（約 0.8 m）より上へ
    got.push(`${k * 15}°:${top.toFixed(1)}`)
  }
  if (process.env.SHOW) console.log(`${ok}/${tried}`, got.join(' '))
  expect(tried).toBeGreaterThan(12)
  expect(ok / tried, got.join(' ')).toBeGreaterThan(0.75)
}, 30000)
