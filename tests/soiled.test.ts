import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { Laundry, type Piece, type WashDef } from '../src/play/laundry'
import { SCALE, Soiled, nearest, spotOn } from '../src/play/soiled'
import { town, world } from './town'

const defs = world.loose.wash as WashDef[],
  SHEET = 3
const UP = new Vector3(0, 1, 0)
const slap = (l: Laundry, p: Piece) => {
  const at = new Vector3()
  if (p.cloth) p.cloth.middle(at)
  else p.rest(0.6, 0.95, at)
  l.swat(at.add(new Vector3(0.3, 0, 0)), new Vector3(-1, 0, 0), 0.46)
}
describe('洗濯物に付く跡', () => {
  it('干してある布では、触れた所と、足の向きが、布の上の長さで求まる', () => {
    const l = new Laundry(town, defs),
      p = l.list[SHEET]
    slap(l, p)
    const at = p.rest(0.4, 0.8, new Vector3()),
      k = nearest(p.cloth!, at, 0.1)!,
      s = spotOn(p.cloth!, k, at, UP, p.along)
    expect(s.x).toBeCloseTo(0.4 * p.width, 1)
    expect(s.y).toBeCloseTo(0.8 * p.height, 1)
    // 上は布の縦の逆向き、右は布の横の向き
    expect(s.ahead[1]).toBeLessThan(-0.95)
    expect(s.right[0]).toBeGreaterThan(0.95)
    expect(nearest(p.cloth!, at.clone().addScaledVector(p.side, 0.5), 0.2)).toBeNull()
  })

  it('4 枚まで別々の枠に覚え、超えたら古い布から明け渡す。洗うと消える', () => {
    const l = new Laundry(town, defs),
      s = new Soiled(),
      five = l.list.slice(0, 5)
    for (const p of five.slice(0, 4)) expect(s.claim(p)).toBe(true)
    expect(s.claim(five[0])).toBe(false)
    expect(new Set(five.slice(0, 4).map((p) => s.corner(p)!.join())).size).toBe(4)
    s.claim(five[4])
    expect(s.corner(five[0])).toBeNull()
    s.wash(five[2])
    expect(s.corner(five[2])).toBeNull()
    expect(s.corner(five[4])).not.toBeNull()
  })

  it('いちばん大きな布でも、枠からはみ出さない', () => {
    for (const { size } of defs) expect(Math.max(...size) * SCALE).toBeLessThan(0.48)
  })
})
