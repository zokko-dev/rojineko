// 動かせる物を、猫が残らず壊したり倒したりした後の町でも、遊べることを確かめる
import { Vector3 } from 'three'
import { expect, it } from 'vitest'
import { POTS } from '../src/play/pots'
import { TOPPLERS } from '../src/play/topple'
import { reachable, spots } from './reach'
import { town, world } from './town'

interface Roof {
  name: string
  x0: number
  x1: number
  z0: number
  z1: number
  y: number
}
const LIMITS = { speed: 1.5, power: 6.1 }
const movable = (world.props as { n: string; c?: [number, number] }[]).filter(
  (p) => (p.n in POTS || p.n in TOPPLERS || p.n === 'box') && p.c,
)

it('当たり判定から外した物には触れず、戻すと、もとどおりに当たる', () => {
  const p = (world.props as { n: string; p: number[]; c?: [number, number] }[]).find((q) => q.n === 'claypot')!,
    above = new Vector3(p.p[0], p.p[1] + 1, p.p[2]),
    down = new Vector3(0, -1, 0),
    high = town.raycast(above, down, 2)!.point.y,
    restore = town.drop(...p.c!)
  expect(high - p.p[1]).toBeGreaterThan(0.18)
  expect(town.raycast(above, down, 2)!.point.y - p.p[1]).toBeLessThan(0.05)
  restore()
  expect(town.raycast(above, down, 2)!.point.y).toBe(high)
})

it('鉢を全部壊し、椅子や自転車を全部倒し、箱を全部つぶしても、すべての屋根へ登れて、出られない所もできない', () => {
  expect(movable.length).toBeGreaterThan(60)
  for (const p of movable) town.drop(...p.c!)
  for (const b of world.loose.bike as { col: [number, number] }[]) town.drop(...b.col)
  const all = spots(),
    start = new Vector3(0, 0, 0),
    seen = reachable(all, start, LIMITS),
    poor = (world.roofs as Roof[]).filter((r) => {
      const on = [...all.entries()].filter(
        ([, { p, tag }]) =>
          p.x > r.x0 && p.x < r.x1 && p.z > r.z0 && p.z < r.z1 && p.y > r.y - 0.05 && ['tile', 'tin', 'concrete'].includes(tag),
      )
      return on.filter(([i]) => seen.has(i)).length / on.length <= 0.6
    })
  expect(poor.map((r) => r.name)).toEqual([])
  const back = reachable(all, start, LIMITS, true)
  expect([...seen].filter((i) => !back.has(i))).toEqual([])
}, 180000)
