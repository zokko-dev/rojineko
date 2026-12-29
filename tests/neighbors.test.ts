import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { Cat, EYE } from '../src/core/cat'
import { POWER, tryLeap } from '../src/core/leap'
import { BODY_R, CAP_H, FIT_H } from '../src/core/size'
import { Neighbors, type Neighbor } from '../src/play/neighbors'
import { idle } from './fixtures'
import { town, world } from './town'

const dt = 1 / 60,
  down = new Vector3(0, -1, 0),
  forward = new Vector3(0, 0, -1)
const behind = (cat: Neighbor, gap = 1) => cat.pos.clone().add(new Vector3(0, 0, gap))
const tap = (group: Neighbors, cat: Neighbor) => group.tap(behind(cat, 0.5).setY(cat.pos.y + EYE), forward, 0.49)

describe('町の猫', () => {
  it('開始位置から離れた4か所から歩き出し、駆け寄るだけでは逃げない。時間を止めると進まない', () => {
    const group = new Neighbors(town)
    expect(group.cats).toHaveLength(4)
    expect(new Set(group.cats.map((c) => c.coat)).size).toBe(4)
    for (const [i, cat] of group.cats.entries()) {
      expect(cat.pos.distanceTo(new Vector3(0.25, 0, 3.2))).toBeGreaterThan(12)
      for (const other of group.cats.slice(0, i)) expect(cat.pos.distanceTo(other.pos)).toBeGreaterThan(15)
      const from = cat.pos.clone()
      for (let j = 0; j < 60; j++) group.update(dt, behind(cat, 0.2), 9.4)
      expect(cat.motion).toBe('Walk')
      expect(cat.pos.distanceTo(from)).toBeCloseTo(0.35)
      const paused = cat.pos.clone()
      group.update(0, from, 7)
      expect(cat.pos).toEqual(paused)
    }
  })

  it('前足の向き、距離、高さが合った1匹だけが、歩いていたコースを走る', () => {
    const group = new Neighbors(town),
      [a, b, cat, d] = group.cats
    const eye = behind(cat, 0.5).setY(EYE)
    expect(group.tap(eye, forward.clone().negate(), 0.49)).toBe(false)
    expect(group.tap(eye.clone().setY(1.7), forward, 0.49)).toBe(false)
    expect(group.tap(eye.clone().setZ(eye.z + 0.4), forward, 0.49)).toBe(false)
    expect(group.tap(eye, new Vector3(1, 0, 0), 0.49)).toBe(false)
    expect(cat.state).toBe('walk')
    const start = cat.pos.clone(),
      yaw = cat.yaw
    expect(tap(group, cat)).toBe(true)
    expect(cat.pos).toEqual(start)
    for (let i = 0; i < 30; i++) group.update(dt, behind(cat, 0.1), 7)
    expect(cat.motion).toBe('Run')
    expect(cat.speed).toBeCloseTo(6.65)
    expect(cat.yaw).toBeCloseTo(yaw)
    expect(cat.pos.z).toBeGreaterThan(start.z + 2)
    expect([a.motion, b.motion, d.motion]).toEqual(['Walk', 'Walk', 'Walk'])
  })

  it('すぐ近くでも庭の塀越しにはタッチできない', () => {
    const group = new Neighbors(town)
    group.cats[0].pos.set(-1.68, 0.04, -4)
    expect(group.tap(new Vector3(-1.18, EYE, -4), new Vector3(-1, 0, 0), 0.49)).toBe(false)
    expect(group.cats[0].state).toBe('walk')
  })

  it('公園の土管の中を通り、庭で先回りされると、同じ分岐から門の方へ逃げる', () => {
    const chase = (block: boolean) => {
      const group = new Neighbors(town),
        cat = group.cats[0]
      expect(tap(group, cat)).toBe(true)
      const intercept = new Vector3(-5.9, 0.04, 1.45)
      let inside = 0
      for (let i = 0; i < 480 && cat.pos.z < 0.95; i++) {
        cat.update(dt, block && cat.pos.x < -2.6 ? intercept : behind(cat), 7)
        if (cat.pos.z > -16.6 && cat.pos.z < -15.8) {
          expect(cat.pos.y).toBeCloseTo(0.12, 2)
          expect(cat.ground).toBe('concrete')
          expect(town.raycast(cat.pos.clone().setY(0.3), new Vector3(0, 1, 0), 0.9)?.tag).toBe('concrete')
          inside++
        }
      }
      expect(inside).toBeGreaterThan(4)
      expect(cat.state).toBe('run')
      expect(cat.pos.z).toBeGreaterThanOrEqual(0.95)
      return cat.pos.x
    }
    expect(chase(false)).toBeLessThan(-5)
    expect(chase(true)).toBeGreaterThan(-3.5)
  })

  it('三毛はどちらの道でも塀から室外機、二階の瓦屋根へ跳び、棟を越えて隣家へ渡る', () => {
    const cat = new Neighbors(town).cats.find((c) => c.coat === 'mike')!
    const units = [new Vector3(14.2, 3.51, 27.62), new Vector3(-19.78, 3.45, 17.1)]
    for (const [i, route] of cat.routes.entries()) {
      const landings = route.filter((leg) => leg.flight).map(({ path }) => path.getPoint(1))
      const ac = landings.findIndex((p) => p.distanceTo(units[i]) < 0.25)
      expect(ac).toBeGreaterThan(0)
      expect(landings[ac - 1].y).toBeGreaterThan(1.4)
      expect(landings[ac + 1].y).toBeGreaterThan(5)
      expect(town.raycast(landings[ac].clone().setY(3.6), down, 0.25)?.tag).toBe('metal')
      const roofs = landings.filter((p) => p.y > 5 && town.raycast(p.clone().setY(p.y + 0.1), down, 0.2)?.tag === 'tile')
      expect(Math.max(...roofs.map((p) => p.y))).toBeGreaterThan(6.5)
      expect(roofs.some((p) => p.distanceTo(roofs[0]) > 10)).toBe(true)
    }
  })

  it.each([30, 60])('4匹とも屋根へ移る直前だけ0.3秒止まる。棟を越えるときは止まらない（%i fps）', (fps) => {
    const group = new Neighbors(town)
    const stops = []
    for (const cat of group.cats) {
      expect(tap(group, cat)).toBe(true)
      let laps = 0,
        frames = 0,
        count = 0
      const perch = new Vector3()
      for (let i = 0; i < fps * 95 && laps < cat.routes.length; i++) {
        const route = cat.route
        cat.update(1 / fps, behind(cat), 9.4)
        if (cat.route !== route) laps++
        if (cat.speed === 0) {
          if (frames === 0) perch.copy(cat.pos)
          frames++
          expect(cat.state).toBe('run')
          expect(cat.motion).toBe('Idle')
          expect(cat.pos).toEqual(perch)
        } else if (frames > 0) {
          expect(frames / fps).toBe(0.3)
          expect(cat.motion).toBe('Leap')
          frames = 0
          count++
        }
      }
      expect(laps).toBe(2)
      stops.push(count)
    }
    expect(stops).toEqual([3, 1, 2, 7])
  })

  it('室外機で待つ間にもタッチできる。捕まればその場で休み、再開時はすぐ跳ぶ', () => {
    const group = new Neighbors(town),
      cat = group.cats[3]
    tap(group, cat)
    for (let i = 0; i < 600 && cat.speed > 0; i++) cat.update(dt, behind(cat), 7)
    expect(cat.ground).toBe('metal')
    const caught = cat.pos.clone()
    expect(tap(group, cat)).toBe(true)
    for (let i = 0; i < 60; i++) cat.update(dt, caught, 7)
    expect(cat.pos).toEqual(caught)
    expect(cat.state).toBe('rest')
    expect(tap(group, cat)).toBe(true)
    cat.update(dt, caught, 7)
    expect(cat.motion).toBe('Leap')
  })

  it('逃げるときは庭の塀から低く速く降りる。空中で追い手が離れても捕まっても着地まで軌道を変えない', () => {
    const descend = (mode: 'walk' | 'run' | 'wait' | 'brake') => {
      const group = new Neighbors(town),
        cat = group.cats[0],
        air: Vector3[] = []
      if (mode !== 'walk') tap(group, cat)
      for (let i = 0; i < 3600 && cat.pos.z < -2.9; i++) {
        const player = behind(cat)
        if (air.length >= 8 && mode === 'wait') player.set(5, 0, 5)
        if (air.length >= 8 && mode === 'brake') player.copy(cat.pos)
        cat.update(dt, player, 7)
        if (cat.pos.z > -5.35 && cat.pos.z < -2.9) air.push(cat.pos.clone())
      }
      expect(cat.state).toBe(mode)
      expect(cat.pos.y).toBeCloseTo(0.04)
      expect(cat.pos.z).toBeGreaterThanOrEqual(-2.9)
      return air
    }
    const walk = descend('walk'),
      run = descend('run')
    expect(run.length * dt).toBeLessThan(walk.length * dt - 0.12)
    expect(Math.max(...run.map((p) => p.y))).toBeLessThan(1.68)
    expect(descend('wait')).toEqual(run)
    expect(descend('brake')).toEqual(run)
  })

  it('どの猫も町をまたぐ別々の周回を続ける。足場があり、跳び先には遊び手も届く', () => {
    for (const cat of new Neighbors(town).cats) {
      expect(cat.routes.length).toBeGreaterThanOrEqual(2)
      const paths = new Set<string>()
      for (const route of cat.routes) {
        const points = route.map(({ path }) => path.getPoint(0))
        paths.add(JSON.stringify(points))
        expect(route.at(-1)!.path.getPoint(1)).toEqual(points[0])
        expect(route.reduce((d, leg) => d + leg.length, 0)).toBeGreaterThan(120)
        expect(Math.max(...points.map((p) => p.y))).toBeGreaterThan(1.4)
        for (const axis of ['x', 'z'] as const) {
          const v = points.map((p) => p[axis])
          expect(Math.max(...v) - Math.min(...v)).toBeGreaterThan(18)
        }
        for (const { path, flight, drop } of route) {
          if (!flight) continue
          const a = path.getPoint(0),
            b = path.getPoint(1)
          if (a.y - b.y > 0.8) {
            expect(drop!.time).toBeLessThan(flight.time * 0.9)
            expect(Math.hypot(drop!.velocity.x, drop!.velocity.z)).toBeGreaterThan(4)
          }
          const floor = town.raycast(b.clone().setY(b.y + 0.08), down, 0.1)!
          const leap = tryLeap(town, a, b, floor.normal, floor.tag, { speed: 7, power: POWER })
          expect(leap, cat.coat + ' ' + b.toArray()).not.toBeNull()
        }
      }
      expect(paths.size).toBe(cat.routes.length)
    }
  })

  it('全コースを走っても、地面や塀をすり抜けず、空中で止まらず、次の周回へつながる', () => {
    const group = new Neighbors(town)
    for (const cat of group.cats) {
      expect(tap(group, cat)).toBe(true)
      let laps = 0,
        highest = 0,
        maxStep = 0,
        gap = Infinity,
        floorError = 0,
        roofs = 0
      for (let i = 0; i < 60 * 95 && laps < cat.routes.length; i++) {
        const prev = cat.pos.clone(),
          route = cat.route
        cat.update(dt, behind(cat), 9.4)
        if (cat.route !== route) laps++
        highest = Math.max(highest, cat.speed)
        maxStep = Math.max(maxStep, prev.distanceTo(cat.pos))
        const chest = cat.pos.clone().setY(cat.pos.y + 0.18)
        gap = Math.min(gap, town.nearest(chest, 0.16)?.distance ?? 1)
        if (town.blocked(prev.setY(prev.y + 0.18), chest)) throw new Error(cat.coat + ' ' + chest.toArray())
        const body = cat.pos.clone().setY(cat.pos.y + FIT_H)
        if (town.pushOut(body, CAP_H, BODY_R, new Vector3())) throw new Error(cat.coat + ' ' + body.toArray())
        if (cat.motion === 'Leap') continue
        const floor = town.raycast(chest, down, 0.25)
        floorError = Math.max(floorError, Math.abs((floor?.distance ?? 1) - 0.18))
        if (floor?.tag === 'tile' || floor?.tag === 'tin') roofs++
      }
      expect(laps).toBe(cat.routes.length)
      expect(highest).toBeCloseTo(9.05)
      expect(maxStep).toBeLessThan(0.17)
      expect(gap).toBeGreaterThan(0.105)
      expect(floorError).toBeLessThan(0.001)
      expect(roofs).toBeGreaterThan(15)
      expect(cat.state).toBe('run')
    }
  })

  it('離されると歩き、近づくと再び逃げる。直線を全力で追えば少しずつ差が縮まって捕まる', () => {
    const group = new Neighbors(town),
      cat = group.cats[2]
    tap(group, cat)
    // 商店の裏から南通りに出て、追い手を待つ。
    for (let i = 0; i < 1080 && !(cat.pos.z > 23.5 && cat.pos.x < 32); i++) cat.update(dt, behind(cat), 7)
    expect(cat.pos.z).toBeCloseTo(23.65)
    for (let i = 0; i < 60; i++) cat.update(dt, new Vector3(), 7)
    expect(cat.state).toBe('wait')
    expect(cat.motion).toBe('Walk')
    const player = new Cat(town, world.limit)
    player.place(cat.pos.x + 6, 0.1, cat.pos.z, Math.PI / 2)
    const run = { ...idle, y: 1, sprint: true }
    let frames = 0
    while (frames < 480 && cat.state !== 'brake') {
      player.step(dt / 2, run)
      player.step(dt / 2, run)
      cat.update(dt, player.pos, player.sprintSpeed)
      frames++
      if (frames === 120) {
        expect(cat.state).toBe('run')
        expect(player.speed - cat.speed).toBeCloseTo(0.35)
      }
    }
    expect(frames * dt).toBeGreaterThan(6)
    expect(cat.state).toBe('brake')
    expect(cat.pos.distanceTo(player.pos)).toBeLessThan(0.4)
    const speed = cat.speed
    cat.update(dt, player.pos, player.sprintSpeed)
    expect(cat.speed).toBeGreaterThan(0)
    expect(cat.speed).toBeLessThan(speed)
    for (let i = 0; i < 60; i++) cat.update(dt, player.pos, 7)
    expect(cat.speed).toBe(0)
    const caught = cat.pos.clone()
    for (let i = 0; i < 60; i++) cat.update(dt, caught, 7)
    expect(cat.pos).toEqual(caught)
    expect(tap(group, cat)).toBe(true)
    for (let i = 0; i < 25; i++) cat.update(dt, caught, 7)
    expect(cat.state).toBe('run')
    expect(cat.motion).toBe('Leap')
    expect(cat.pos.y).toBeGreaterThan(1)
  })

  it('前足でも捕まる。再び誘わなければ、しばらく止まってから歩き出す', () => {
    const group = new Neighbors(town),
      cat = group.cats[0]
    tap(group, cat)
    for (let i = 0; i < 35; i++) group.update(dt, behind(cat), 7)
    expect(tap(group, cat)).toBe(true)
    expect(cat.state).toBe('brake')
    for (let i = 0; i < 60; i++) group.update(dt, behind(cat), 7)
    expect(cat.motion).toBe('Sit')
    for (let i = 0; i < 180; i++) group.update(dt, behind(cat, 0.25), 7)
    // その場で立ち上がり、それから歩く
    expect(cat.motion).toBe('Rise')
    const seat = cat.pos.clone()
    for (let i = 0; i < 20; i++) group.update(dt, behind(cat, 0.25), 7)
    expect(cat.pos).toEqual(seat)
    for (let i = 0; i < 40; i++) group.update(dt, behind(cat, 0.25), 7)
    expect(cat.motion).toBe('Walk')
    expect(cat.state).toBe('walk')
    expect(cat.pos.distanceTo(seat)).toBeGreaterThan(0.05)
  })

  it('立ち上がる途中でも、誘えばすぐに走り出す', () => {
    const group = new Neighbors(town),
      cat = group.cats[0]
    tap(group, cat)
    for (let i = 0; i < 35; i++) group.update(dt, behind(cat), 7)
    tap(group, cat)
    for (let i = 0; i < 240; i++) group.update(dt, behind(cat, 0.25), 7)
    expect(cat.motion).toBe('Rise')
    const seat = cat.pos.clone()
    expect(tap(group, cat)).toBe(true)
    for (let i = 0; i < 12; i++) group.update(dt, behind(cat), 7)
    expect(cat.state).toBe('run')
    expect(cat.pos.distanceTo(seat)).toBeGreaterThan(0.3)
  })

  it('跳んでいるときに捕まれば、空中で止まらず塀の上で休む', () => {
    const group = new Neighbors(town),
      cat = group.cats[1]
    tap(group, cat)
    for (let i = 0; i < 120 && cat.leap < 0.3; i++) group.update(dt, behind(cat), 7)
    expect(cat.motion).toBe('Leap')
    group.update(dt, cat.pos.clone(), 7)
    expect(cat.state).toBe('brake')
    for (let i = 0; i < 100; i++) group.update(dt, behind(cat), 7)
    expect(cat.state).toBe('rest')
    expect(cat.pos.y).toBeCloseTo(1.855)
    expect(cat.speed).toBe(0)
  })

  it('庭の塀で捕まると上で休み、再び誘えば塀の反対側に降りる', () => {
    const group = new Neighbors(town),
      cat = group.cats[0]
    tap(group, cat)
    for (let i = 0; i < 480 && !(cat.pos.x < 0 && cat.leap > 0.2); i++) cat.update(dt, behind(cat), 7)
    expect(cat.motion).toBe('Leap')
    cat.update(dt, cat.pos.clone(), 7)
    for (let i = 0; i < 90; i++) cat.update(dt, behind(cat), 7)
    expect(cat.motion).toBe('Sit')
    expect(cat.pos.y).toBeCloseTo(1.655)
    expect(tap(group, cat)).toBe(true)
    for (let i = 0; i < 60; i++) cat.update(dt, behind(cat), 7)
    expect(cat.motion).toBe('Run')
    expect(cat.pos.y).toBeLessThan(0.1)
    expect(cat.pos.x).toBeLessThan(-3)
  })
})
