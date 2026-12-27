// 長押しで、縁側の小鉢と棚の上のりんごを、縁から落とせることを確かめる
import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { Body, Physics, type Shape, type Stuff } from '../src/play/body'
import { Nudge } from '../src/play/nudge'
import { town } from './town'

const DT = 1 / 60
let seed = 3
const R = () => (seed = (seed * 16807) % 2147483647) / 2147483647

/** at に置いた物を、east（+x）へ押し続け、落ちるまでの秒数を返す。落ちなければ Infinity。 */
function hold(shape: Shape, stuff: Stuff, at: Vector3): number {
  const w = new Physics(town),
    n = new Nudge(w, town, R),
    b = w.add(new Body(shape, stuff))
  expect(w.rest(b, at, 0.4)).toBe(true)
  const top = b.pos.y,
    // 猫は、同じ板の上に立って、物を見下ろしている
    cat = new Vector3(b.pos.x - 0.27, top - 0.05, b.pos.z),
    look = new Vector3()
  const aim = () => look.subVectors(b.pos, new Vector3(cat.x, cat.y + 0.25, cat.z)).normalize()
  n.begin(cat, new Vector3(cat.x, cat.y + 0.25, cat.z), aim(), 0)
  expect(n.body).toBe(b)
  for (let t = 0; t < 12; t += DT) {
    const paw = n.update(DT, cat, look, 0)
    // 前足が伸びきりそうなら、にじり寄る
    if (n.strain) cat.x += 0.13 * DT
    w.step(DT, paw ? [paw] : [])
    n.after(DT)
    if (b.pos.y < top - 0.06) return t
  }
  return Infinity
}

describe('長押しで、そっと押す', () => {
  it('縁側の小鉢は、縁で傾いても止まらず、6 秒までに落ちる', () => {
    for (const z of [2.86, 2.9, 2.94])
      expect(
        hold(
          { kind: 'cone', r0: 0.03, r1: 0.044, h: 0.043 },
          { mass: 0.42, friction: 0.6, bounce: 0.16, roll: 1.5, tag: 'planter' },
          new Vector3(-8.5, 0.5, z),
        ),
      ).toBeLessThan(6)
  })
  it('棚の上のりんごは、横へ逃げずに、6 秒までに落ちる', () => {
    for (const z of [13.55, 13.6, 13.65])
      expect(
        hold(
          { kind: 'ball', r: 0.045, long: 0.04 },
          { mass: 0.24, friction: 0.6, bounce: 0.2, roll: 1.2, tag: 'apple' },
          new Vector3(24.1, 0.42, z),
        ),
      ).toBeLessThan(6)
  })
})
