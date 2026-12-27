import { Vector3 } from 'three'
import { expect, it } from 'vitest'
import { tipBucket } from '../src/play/buckets'
import { Marks } from '../src/play/marks'
import { Scraps } from '../src/play/scraps'
import { Thing } from '../src/play/things'
import { TOPPLERS } from '../src/play/topple'
import { quad, stageOf, upright } from './fixtures'
import { town } from './town'

const marks = () => new Marks({ place: (p: unknown) => p } as never)

it('路地の木のバケツに前足が届く。倒した向きに水が広がり、しぶきだけ先に消える', () => {
  const from = new Vector3(-1.75, 0.25, 10.68),
    hit = town.raycast(from, new Vector3(0, 0, 1), 0.36)
  expect(hit?.tag).toBe('wood')
  const col = stageOf(quad(-2, 2, 0, -2, 2)),
    wet = marks(),
    scraps = new Scraps(col, 64, () => 0.5),
    owner = bucket()
  tipBucket(owner, new Vector3(), col, wet, scraps)
  const ahead = new Vector3(0, 0, 0.45)
  expect(wet.waterAt(ahead)).toBe(false)
  expect(scraps.list.length).toBeGreaterThan(0)
  expect(scraps.list.every((s) => s.vel.z > 0 && s.pos.y > 0)).toBe(true)
  for (let i = 0; i < 60; i++) scraps.update(1 / 60, from, 0)
  expect(scraps.list).toHaveLength(0)
  wet.update(2)
  expect(wet.waterAt(ahead)).toBe(true)
  expect(wet.waterAt(ahead.clone().negate())).toBe(false)
  expect(wet.waterAt(ahead.clone().setY(0.2))).toBe(false)
  wet.update(100)
  expect(wet.waterAt(ahead)).toBe(false)
})

it('壁越しには流れず、片付けた水たまり、ペンキや果汁を踏んでも水は跳ねない', () => {
  const col = stageOf(quad(-2, 2, 0, -2, 2), upright(-1, 0.18, 1, 0.18, 1)),
    wet = marks(),
    owner = bucket(),
    at = new Vector3()
  tipBucket(owner, at, col, wet, new Scraps(col, 64, Math.random))
  wet.update(2)
  expect(wet.waterAt(at)).toBe(true)
  expect(wet.waterAt(new Vector3(0, 0, 0.2))).toBe(false)
  expect(wet.waterAt(new Vector3(0, 0, 0.44))).toBe(false)
  wet.sweep(owner)
  wet.spill(null, at, 0.1, 0.5)
  wet.spill(null, at, 0.5, 1, { color: [1, 0, 0], spread: 3 })
  expect(wet.inkAt(at)).not.toBeNull()
  expect(wet.waterAt(at)).toBe(false)
})

function bucket(): Thing {
  const { stuff, water } = TOPPLERS.bucket,
    owner = new Thing(
      'prop',
      {
        shape: { kind: 'box', x: 0.16, y: 0.27, z: 0.16 },
        parts: [],
        shadow: [],
        water: { ...water!, mouth: 0.12 },
      },
      stuff,
    )
  owner.body.pos.set(0, 0.24, -0.1)
  owner.body.rot.setFromAxisAngle(new Vector3(1, 0, 0), 1)
  return owner
}
