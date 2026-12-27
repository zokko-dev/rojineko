import { Vector3, Vector4 } from 'three'
import { describe, expect, it } from 'vitest'
import { Cat } from '../src/core/cat'
import { Gadgets } from '../src/play/gadgets'
import { Scratch } from '../src/play/scratch'
import { Tears } from '../src/play/tears'
import { TEARS } from '../src/render/shading'
import { town, world } from './town'

function screen() {
  const tears = Array.from({ length: TEARS }, () => new Vector4()),
    torn = { value: 0 },
    paper = new Tears({ tears, torn }, () => 0.5)
  return { tears, torn, paper }
}

describe('障子破り', () => {
  it('はたいて開けた穴を、同じ場所で長押しして広げられる', () => {
    const gadgets = new Gadgets(world.loose.gadget),
      scratch = new Scratch(undefined, gadgets),
      cat = new Vector3(-9.15, 0.43, 4.47),
      dir = new Vector3(-1, 0, 0),
      hit = gadgets.find(
        cat
          .clone()
          .addScaledVector(dir, 0.06)
          .setY(cat.y + 0.17),
        dir,
        0.43,
      )!,
      { paper } = screen()
    expect(paper.add(hit.point, hit.gadget)).toBe('hole')
    expect(scratch.begin(town, cat, dir, 0)).toBe(true)
    const cuts = []
    for (let i = 0; i < 60; i++) {
      const point = scratch.update(1 / 60, cat, dir)
      if (point) cuts.push(paper.add(point, scratch.paper))
    }
    expect(cuts).toEqual(['rip', 'open', 'open', 'empty'])
    expect(paper.list).toHaveLength(1)
  })

  it('縁側に立った猫の前足がどの障子にも届く。引き違いの木枠をはたいてもすぐ脇の紙が破れる', () => {
    const cat = new Cat(town, world.limit),
      gadgets = new Gadgets(world.loose.gadget),
      doors = gadgets.list.filter((g) => g.kind === 'shoji'),
      { paper, tears } = screen()
    expect(doors.length).toBeGreaterThanOrEqual(3)
    for (const g of doors) {
      cat.place(g.at.x + 0.25, g.at.y, g.at.z, Math.PI / 2)
      expect(cat.pos.y).toBeCloseTo(0.43)
      const dir = cat.look(new Vector3()),
        at = cat.pos
          .clone()
          .addScaledVector(dir, 0.06)
          .setY(cat.pos.y + 0.17),
        hit = gadgets.find(at, dir, 0.43)!
      expect(hit.gadget).toBe(g)
      expect(town.blocked(at, hit.point.clone().addScaledVector(dir, -0.09))).toBe(false)
      expect(paper.add(hit.point, g)).toBe('hole')
      expect(Math.abs(tears[0].z - g.at.z)).toBeGreaterThan(0.035)
      expect(tears[0].y - g.at.y).toBeGreaterThan(0.08)
    }
  })

  it('同じ穴から裂け、むしるほど大きくなる。紙が尽きたら新たに破れない', () => {
    const { paper, tears, torn } = screen(),
      p = new Vector3(0, 0.7, 1)
    expect(paper.add(p)).toBe('hole')
    const size = tears[0].w
    expect(paper.add(new Vector3(0, 0.72, 1.02))).toBe('rip')
    expect(tears[1].w).toBeLessThan(0)
    expect(tears[1].y).toBeLessThan(p.y)
    expect(paper.add(p)).toBe('open')
    expect(tears[0].w).toBeGreaterThan(size)
    expect(paper.add(p)).toBe('open')
    for (let i = 0; i < 50; i++) expect(paper.add(p)).toBe('empty')
    expect(torn.value).toBe(2)
    expect(paper.add(new Vector3(0, 0.7, 1.2))).toBe('hole')
    expect(torn.value).toBe(3)
  })

  it('古い穴を張り直すときは裂け目も一緒に消え、隣の新しい穴は残る', () => {
    const { paper, tears, torn } = screen()
    for (let i = 0; i <= TEARS / 2; i++) {
      const p = new Vector3(0, 1, i)
      paper.add(p)
      paper.add(p)
    }
    expect(torn.value).toBe(TEARS)
    expect(tears.some((t) => t.z === 0)).toBe(false)
    paper.update((p) => p.z > 1)
    expect(torn.value).toBe(2)
    expect(tears[0].z).toBe(1)
    expect(tears[1].z).toBe(1)
    paper.update(() => true)
    expect(torn.value).toBe(0)
  })
})
