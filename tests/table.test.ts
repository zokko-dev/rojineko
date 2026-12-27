// 縁台の碁盤、銭湯の桶、くわえて運ぶ魚、棚の本、段ボール箱
import { Quaternion, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { Physics } from '../src/play/body'
import { Books } from '../src/play/books'
import { Cartons, crumple } from '../src/play/cartons'
import type { Tread } from '../src/play/crops'
import { BOARD, Goban } from '../src/play/goban'
import { AWAY, HEAL, type Mend } from '../src/play/mend'
import { PAIL, Pails } from '../src/play/pails'
import { Snatch } from '../src/play/snatch'
import { town, world } from './town'

const DT = 1 / 60
let seed = 5
const R = () => (seed = (seed * 16807) % 2147483647) / 2147483647
const idle: Tread = { pos: new Vector3(0, 0, 40), vel: new Vector3(), fall: 0, grounded: true },
  never = () => false,
  later = (_: Vector3, m: Mend) => m.due(HEAL + 1, AWAY + 1, false)

describe('打ちかけの碁盤', () => {
  const make = () => {
    const w = new Physics(town),
      g = new Goban(w, town, world.loose.goban[0], R)
    return { w, g, run: (s: number, t = idle) => { for (let i = 0; i < s; i += DT) { w.step(DT); g.update(DT, t, never) } } } // prettier-ignore
  }
  const onBoard = (g: Goban) => g.stones.filter((s) => s.host === g.board).length

  it('触るまでは止まっていて、縁台の座面に乗っている', () => {
    const { w, g, run } = make()
    run(0.5)
    expect(w.awake).toBe(0)
    expect(g.board.pos.y - BOARD.y).toBeCloseTo(0.68, 1)
    expect(onBoard(g)).toBeGreaterThan(28)
    expect(g.stones.every((s) => s.still)).toBe(true)
  })
  it('はたくと、手の届いた石だけが散る', () => {
    const { g, run } = make(),
      n = onBoard(g),
      s = g.stones[0]
    expect(g.swat(s.pos.clone().add(new Vector3(0.2, 0.05, 0)), new Vector3(-1, -0.2, 0).normalize(), 0.36)).toBe(true)
    expect(onBoard(g)).toBeLessThan(n)
    expect(onBoard(g)).toBeGreaterThan(5)
    run(4)
    expect(g.stones.every((q) => q.still && Number.isFinite(q.pos.y) && q.pos.y > -0.01)).toBe(true)
  })
  it('盤をそっと押すと石ごとずれ、落とすと、こぼれる', () => {
    const { g, run } = make(),
      n = onBoard(g),
      x = g.board.pos.x
    g.board.push(new Vector3(1.2, 0, 0), g.board.pos.clone())
    run(1)
    expect(g.board.pos.x - x).toBeGreaterThan(0.004)
    expect(onBoard(g)).toBe(n)
    g.board.push(new Vector3(6, 1.5, 0), g.board.pos.clone())
    run(5)
    expect(onBoard(g)).toBeLessThan(n / 2)
    g.update(DT, idle, later)
    expect(onBoard(g)).toBe(n)
    expect(g.board.pos.x).toBeCloseTo(x, 5)
  })
})

it('湯桶は三角に積まれて止まっていて、下をはたくと、上も崩れて、また積み直される', () => {
  const w = new Physics(town),
    p = new Pails(w, world.loose.pails, R),
    run = (s: number) => { for (let i = 0; i < s; i += DT) { w.step(DT); p.update(DT, never) } } // prettier-ignore
  run(0.5)
  expect(w.awake).toBe(0)
  expect(p.list.length).toBe(10)
  const low = p.list[1].body
  low.push(new Vector3(0.3, 0, -1.2), low.pos.clone().setY(low.pos.y + 0.03))
  run(8)
  expect(w.awake).toBe(0)
  const fallen = p.list.filter(({ body, home }) => body.pos.y < home.y - PAIL.h).length
  expect(fallen).toBeGreaterThan(2)
  // 支えのない桶が、宙に残っていない
  for (const { body } of p.list) {
    const under = p.list.some((o) => o.body !== body && o.body.pos.y < body.pos.y && o.body.pos.distanceTo(body.pos) < 0.24)
    if (!under) expect(body.pos.y).toBeLessThan(0.12 + PAIL.r0 + 0.05)
  }
  p.update(DT, later)
  expect(p.list.every(({ body, home }) => body.pos.distanceTo(home) < 1e-6)).toBe(true)
})

it('魚をくわえると目の前についてきて、放すと落ちる。遠くへ行けば台に戻る', () => {
  const w = new Physics(town),
    s = new Snatch(w, world.loose.fish),
    f = s.list[2],
    eye = f.at.clone().add(new Vector3(0.05, 0.28, 0)),
    look = f.at.clone().sub(eye).normalize(),
    still = new Vector3()
  expect(s.press(eye, look.clone().negate(), still)).toBeNull()
  const got = s.press(eye, look, still)
  expect(got).not.toBeNull()
  expect(s.held).toBe(got)
  const away = new Vector3(25.6, 0.27, 0),
    rot = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 0.7)
  s.update(DT, away, rot, never)
  expect(got!.middle(new Vector3()).distanceTo(away)).toBeLessThan(0.25)
  // もう 1 度押すと放す
  expect(s.press(away, new Vector3(0, 0, -1).applyQuaternion(rot), still)).toBe(got)
  expect(s.held).toBeNull()
  for (let i = 0; i < 4; i += DT) {
    w.step(DT)
    s.update(DT, away, rot, never)
  }
  expect(got!.body.asleep).toBe(true)
  expect(got!.body.pos.y).toBeLessThan(0.08)
  s.update(DT, away, rot, later)
  expect(got!.state).toBe('shop')
})

it('くわえた魚は、歩くと揺れ、立ち止まると落ち着く', () => {
  const s = new Snatch(new Physics(town), world.loose.fish),
    f = s.list[2],
    eye = f.at.clone().add(new Vector3(0.05, 0.28, 0)),
    rot = new Quaternion(),
    swings = (seconds: number, speed: number) => {
      let low = 9,
        high = -9
      for (let t = 0; t < seconds; t += DT) {
        eye.z -= speed * DT
        s.update(DT, eye, rot, never)
        low = Math.min(low, s.bend.y)
        high = Math.max(high, s.bend.y)
      }
      return high - low
    }
  s.press(eye, f.at.clone().sub(eye).normalize(), new Vector3())
  swings(1.5, 0)
  expect(swings(1, 0)).toBeLessThan(0.01)
  const walking = swings(1, 2.5)
  expect(walking).toBeGreaterThan(0.03)
  expect(walking).toBeLessThan(0.4)
  swings(1.5, 0)
  expect(swings(1, 0)).toBeLessThan(0.01)
})

it('棚の本は 1 冊ずつ落ち、立ったままにはならない。増え続けない', () => {
  const w = new Physics(town),
    b = new Books(w)
  let standing = 0
  for (let i = 0; i < 20; i++) {
    b.pull(new Vector3(23.68, 0.45, 6.7 + 0.03 * i), new Vector3(1, 0, 0), R)
    for (let t = 0; t < 2.5; t += DT) w.step(DT)
  }
  for (const { body } of b.list) if (Math.abs(new Vector3(0, 1, 0).applyQuaternion(body.rot).y) > 0.9) standing++
  expect(standing).toBeLessThan(4)
  expect(w.bodies.length).toBe(16)
  b.update(() => true)
  expect(w.bodies.length).toBeLessThan(3)
})

it('段ボール箱は、1 度目でへこみ、2 度目でつぶれて当たり判定がなくなり、あとで戻る', () => {
  let changed = 0
  const c = new Cartons(town, world.props, () => changed++),
    b = c.list[0],
    down = new Vector3(0, -1, 0),
    top = () => town.raycast(new Vector3(b.pos.x, b.pos.y + 0.8, b.pos.z), down, 2)!.point.y - b.pos.y,
    land = (fall: number): Tread => ({ pos: b.pos.clone().setY(b.pos.y + 0.34 * b.prop.s), vel: new Vector3(), fall, grounded: true })
  expect(top()).toBeGreaterThan(0.25)
  c.update(DT, land(0.4), never)
  expect(b.stage).toBe(0)
  c.update(DT, land(2.5), never)
  expect(b.stage).toBe(1)
  expect(top()).toBeGreaterThan(0.25)
  c.update(DT, land(2.5), never)
  expect(b.stage).toBe(2)
  expect(top()).toBeLessThan(0.05)
  for (let i = 0; i < 60; i++) c.update(DT, idle, never)
  expect(b.still).toBe(true)
  c.update(DT, idle, later)
  expect([b.stage, changed]).toEqual([0, 2])
  expect(top()).toBeGreaterThan(0.25)
  // つぶれた形は、床より下へ出ず、薄い
  for (const x of [-0.19, 0, 0.19])
    for (const y of [0, 0.17, 0.34])
      for (const z of [-0.26, 0, 0.26]) {
        const p = crumple(new Vector3(x, y, z), 0.17, 2.3)
        expect(p.y).toBeGreaterThan(0)
        expect(p.y).toBeLessThan(0.14)
        expect(Math.abs(p.x)).toBeLessThan(0.28)
      }
})
