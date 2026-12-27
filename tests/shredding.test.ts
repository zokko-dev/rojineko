import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { Cartons } from '../src/play/cartons'
import { Gadgets } from '../src/play/gadgets'
import { Scars } from '../src/play/scars'
import { Scratch } from '../src/play/scratch'
import { town, world } from './town'

const still = { pos: new Vector3(), vel: new Vector3(), grounded: true, fall: 0 },
  never = () => false,
  dt = 1 / 60

describe('壁以外での爪とぎ', () => {
  it('出発地点の近くの段ボールは、一度離しても続きから破れ、つぶれると傷も当たり判定も消える', () => {
    let changed = 0
    const cartons = new Cartons(town, world.props, () => changed++),
      s = new Scratch(cartons),
      box = cartons.list[0],
      scars = new Scars({ place: (p: unknown) => p, time: { value: 0 } } as never),
      cat = new Vector3(1.717, 0.03, 4.62),
      dir = box.pos.clone().sub(cat).normalize(),
      look = dir.clone().setY(-0.4).normalize(),
      swipe = (n: number) => {
        expect(s.begin(town, cat, look, 0)).toBe(true)
        expect(s.box).toBe(box)
        for (let i = 0; i < 300 && s.strokes < n; i++) {
          const at = s.update(dt, cat, look)
          if (at) scars.rake(at, s.wall!.normal, true, s.box)
          cartons.update(dt, still, never)
          scars.update(never)
        }
        expect(s.strokes).toBe(n)
        s.end()
      }
    try {
      swipe(4)
      expect([box.stage, box.scratches]).toEqual([0, 4])
      expect(scars.mesh.visible).toBe(true)
      swipe(2)
      expect([box.stage, box.scratches]).toEqual([1, 0])
      expect(cartons.events).toEqual([box])
      swipe(6)
      expect([box.stage, changed]).toEqual([2, 1])
      expect(scars.mesh.visible).toBe(false)
      expect(s.begin(town, cat, dir, 0)).toBe(false)
    } finally {
      cartons.update(dt, still, () => true)
    }
    expect([box.stage, box.scratches, changed]).toEqual([0, 0, 2])
    expect(s.begin(town, cat, dir, 0)).toBe(true)
  })

  it('一回り小さな箱でも両足が届き、少しだけかいた跡も遠くにいる間に片付く', () => {
    const cartons = new Cartons(town, world.props, () => expect.unreachable()),
      s = new Scratch(cartons),
      at = new Vector3(2.342, 0.03, 4.704),
      box = cartons.list[1],
      look = box.pos.clone().sub(at).normalize()
    expect(s.begin(town, at, look, 0)).toBe(true)
    expect(s.box).toBe(box)
    for (let i = 0; i < 60; i++) s.update(dt, at, look)
    expect(box.scratches).toBe(4)
    cartons.update(dt, still, () => true)
    expect(box.scratches).toBe(0)
  })

  it('縁側では長押しでも障子を破れる。普通のガラスには爪を立てない', () => {
    const at = new Vector3(-9.15, 0.43, 4.47),
      dir = new Vector3(-1, 0, 0),
      s = new Scratch(undefined, new Gadgets(world.loose.gadget))
    expect(s.begin(town, at, dir, 0)).toBe(true)
    expect(s.paper?.kind).toBe('shoji')
    expect(s.wall?.tag).toBe('glass')
    expect(s.box).toBeUndefined()
    s.end()
    expect(s.paper).toBeUndefined()
    expect(new Scratch(undefined, new Gadgets([])).begin(town, at, dir, 0)).toBe(false)
  })
})
