import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import type { Ball } from '../src/play/cloth'
import { Laundry, type WashDef } from '../src/play/laundry'
import { AWAY, HEAL } from '../src/play/mend'
import { folds, town, world } from './town'

const DT = 1 / 60
const defs = world.loose.wash as WashDef[],
  SHEET = 3 // 庭の、いちばん大きなシーツ
const ball = (x: number, y: number, z: number, v = new Vector3()): Ball => ({ c: new Vector3(x, y, z), r: 0.075, v }),
  far = [ball(30, 0.15, 20)]
const run = (l: Laundry, seconds: number, balls = far, speed = 0) => {
  const types: string[] = []
  for (let t = 0; t < seconds; t += DT) {
    l.update(DT, balls, speed, () => false)
    types.push(...l.events.map((e) => e.type))
  }
  return types
}
/** 布のいちばん近い所を、東からはたく。 */
const swat = (l: Laundry, k = SHEET) => {
  const p = l.list[k],
    at = new Vector3()
  if (p.body) p.body.middle(at)
  else p.rest(0.6, 0.95, at)
  l.events.length = 0
  l.swat(at.clone().add(new Vector3(0.3, 0, 0)), new Vector3(-1, 0, 0), 0.46)
  return l.events.map((e) => e.type)
}

describe('洗濯物', () => {
  it('触るまでは何も計算しない。はたくとはためき、もとの形に落ち着く', () => {
    const l = new Laundry(town, defs),
      p = l.list[SHEET]
    run(l, 0.2)
    expect(l.list.every((q) => !q.cloth)).toBe(true)
    expect(swat(l)).toEqual(['flap'])
    expect(p.cloth!.pos.length / 3).toBeLessThan(620)
    const low = p.rest(0.6, 0.95, new Vector3())
    run(l, 0.25)
    expect(p.cloth!.distance(low)).toBeGreaterThan(0.05)
    run(l, 8)
    expect(p.cloth).toBeNull()
    expect(p.pegs.length).toBe(5)
  })

  it('続けてはたくと、片側から外れて垂れ、落ちて、地面で止まる', () => {
    const l = new Laundry(town, defs),
      p = l.list[SHEET],
      seen: string[] = [],
      mid = new Vector3()
    l.folds = folds
    for (let i = 0; i < 6 && p.pegs.length; i++) {
      seen.push(...swat(l))
      run(l, 1)
    }
    expect(seen[0]).toBe('flap')
    expect(seen).toContain('drag')
    expect(seen.at(-1)).toBe('fall')
    run(l, 9)
    expect(p.heap!.asleep).toBe(true)
    expect(l.moving(p)).toBe(false)
    // 猫の目（25 cm）より低く、丸まって、もとの幅より小さくなっている
    expect(p.heap!.middle(mid)).toBeLessThan(0.28)
    let wide = 0
    for (let k = 0; k < p.heap!.pos.length; k += 3) wide = Math.max(wide, Math.hypot(p.heap!.pos[k] - mid.x, p.heap!.pos[k + 2] - mid.z))
    expect(wide).toBeLessThan(0.95)
  })

  it('同時に計算するのは 2 枚まで。遠くにいる間に、また干してある', () => {
    const l = new Laundry(town, defs)
    for (let i = 0; i < 5; i++) for (const k of [0, 1, 2, 3]) swat(l, k)
    expect(l.list.filter((p) => l.moving(p)).length).toBeLessThanOrEqual(2)
    expect(l.list.filter((p) => p.pegs.length === 0).length).toBeGreaterThan(1)
    l.update(DT, far, 0, (_, m) => m.due(HEAL + 1, AWAY + 1, false))
    expect(l.list.slice(0, 4).every((p) => !p.cloth && p.hits === 0)).toBe(true)
  })
})
