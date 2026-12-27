import { describe, expect, it } from 'vitest'
import { Cat, type Input } from '../src/core/cat'
import { Head } from '../src/core/head'
import { idle } from './fixtures'
import { town, world } from './town'

/** 走って、塀へ跳び、飛び降りるまでの、頭の動きの幅を測る。 */
function travel(amount: number): Record<'x' | 'y' | 'z' | 'pitch' | 'roll', number> {
  const c = new Cat(town, world.limit),
    h = new Head(),
    max = { x: 0, y: 0, z: 0, pitch: 0, roll: 0 }
  let t = 0,
    landed = 0
  const go = (s: number, inp: Partial<Input>) => {
    for (let i = 0; i < s * 120; i++) {
      t += 1 / 120
      c.step(1 / 120, { ...idle, ...inp })
      for (const e of c.events) {
        h.event(e)
        if (e.type === 'land') landed++
      }
      c.events.length = 0
      const p = h.update(1 / 120, c, t, amount)
      for (const k of Object.keys(max) as (keyof typeof max)[]) max[k] = Math.max(max[k], Math.abs(p[k]))
    }
  }
  c.place(0, 0.2, 18, 0)
  go(2, { y: 1, sprint: true })
  go(1, {})
  c.place(0.1, 0.2, 5, Math.PI / 2)
  c.pitch = 0.62
  go(0.3, {})
  go(0.1, { jump: true })
  go(1.8, {})
  c.yaw = -Math.PI / 2
  c.pitch = -0.65
  go(0.3, {})
  go(0.1, { jump: true })
  go(1.8, {})
  expect(landed).toBeGreaterThan(2)
  return max
}

describe('画面の揺れ', () => {
  it('切ると、走っても跳んでも着地しても、まったく揺れない', () => {
    expect(travel(0)).toEqual({ x: 0, y: 0, z: 0, pitch: 0, roll: 0 })
  })
  it('入れると揺れる', () => {
    const m = travel(1)
    expect(m.y).toBeGreaterThan(0.02)
    expect(m.roll).toBeGreaterThan(0.01)
    expect(m.pitch).toBeGreaterThan(0.03)
  })
})
