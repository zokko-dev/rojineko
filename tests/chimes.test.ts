import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { EYE } from '../src/core/size'
import { Chimes } from '../src/play/chimes'
import { Gadgets } from '../src/play/gadgets'
import { AHEAD } from '../src/render/eyes'
import { stageOf, upright } from './fixtures'
import { town, world } from './town'

const cat = new Vector3(0.9, 0, 2.72),
  look = new Vector3(1, 0.15, 0).normalize(),
  eye = cat.clone().add(new Vector3(AHEAD, EYE, 0))
function setup() {
  const gadgets = new Gadgets(world.loose.gadget),
    s = new Chimes({ shade: () => null, sway: () => null, offset: () => null } as never, gadgets)
  return { gadgets, s }
}

describe('風鈴', () => {
  it('出発地点の右の塀に届く金具があり、地面から跳ばずに短冊をはたける', () => {
    const { gadgets, s } = setup(),
      paw = cat.clone().addScaledVector(look, 0.06).setY(0.17),
      hit = gadgets.find(paw, look, 0.43)!
    expect(hit.gadget.kind).toBe('windbell')
    expect(town.blocked(paw, hit.point.clone().addScaledVector(look, -0.09))).toBe(false)
    const geo = s.group.geometry
    geo.computeBoundingBox()
    const box = geo.boundingBox!,
      wall = town.raycast(eye.clone().setY(box.max.y - 0.005), new Vector3(1, 0, 0), 1)!
    expect(wall.tag).toBe('concrete')
    expect(wall.point.x).toBeLessThan(box.max.x)
    expect(wall.point.x).toBeGreaterThan(box.min.x)
    expect(town.raycast(eye, new Vector3(0, -1, 0), 1)!.point.y).toBeCloseTo(cat.y)
  })

  it.each([20, 60, 120])('%i fps で長押し。足をいったん引き、3 回目に家の人が気づく', (fps) => {
    const { s } = setup(),
      rings: boolean[] = []
    expect(s.begin(town, eye, look)).toBe(true)
    let near = Infinity,
      far = 0
    for (let i = 0; i < 2 * fps; i++) {
      s.update(1 / fps, cat, look, ({ gadget }) => rings.push(s.tap(gadget)))
      const d = s.touch!.at.x - cat.x
      near = Math.min(near, d)
      far = Math.max(far, d)
    }
    expect(far - near).toBeGreaterThan(0.08)
    expect(rings).toEqual([false, false, true])
    s.end()
    s.update(1, cat, look, () => expect.unreachable())
    expect(s.touch).toBeNull()
  })

  it('壁越しにははじけず、離れるかよそを向けば足を引く', () => {
    const { s } = setup()
    expect(s.begin(stageOf(upright(1.04, 2, 1.04, 3, 1)), eye, look)).toBe(false)
    expect(s.begin(town, eye.clone().setX(1.21), look)).toBe(false)
    expect(s.begin(town, eye, look)).toBe(true)
    s.update(0.18, cat, new Vector3(0, 0, 1), () => expect.unreachable())
    expect(s.touch).toBeNull()
    expect(s.begin(town, eye, look)).toBe(true)
    s.update(0.18, new Vector3(0.5, 0, 2.72), look, () => expect.unreachable())
    expect(s.touch).toBeNull()
  })

  it('ほかの風鈴を鳴らしたり、間を置いたりしたら数え直す', () => {
    const { gadgets, s } = setup(),
      [house, shop] = gadgets.list.filter((g) => g.kind === 'windbell')
    expect([s.tap(house), s.tap(house), s.tap(shop), s.tap(shop)]).toEqual([false, false, false, false])
    s.update(2, cat, look, () => expect.unreachable())
    expect([s.tap(shop), s.tap(shop), s.tap(shop)]).toEqual([false, false, true])
  })

  it('遠くにいる間は短冊を描かず、戻るとまた見える', () => {
    const { s } = setup()
    s.update(0.1, new Vector3(25, 0, 0), look, () => expect.unreachable())
    expect(s.group.visible).toBe(false)
    s.update(0.1, cat, look, () => expect.unreachable())
    expect(s.group.visible).toBe(true)
  })
})
