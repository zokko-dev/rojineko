import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import type { Collider } from '../src/core/collider'
import { Rng } from '../src/core/rng'
import { Body, Physics, type Pusher, type Shape, type Stuff } from '../src/play/body'
import { Sky, alertRadius, fleeRadius, type FlockDef, type Threat } from '../src/play/flock'
import { Chorus, type VoiceDef } from '../src/play/chorus'
import { Flit } from '../src/play/flit'
import { Nap } from '../src/play/nap'
import places from '../src/play/places.json'
import { block, quad, stageOf, upright } from './fixtures'
import { town } from './town'

const DT = 1 / 60
const ground = quad(-30, 30, 0, -30, 30)
const pot: Shape = { kind: 'cone', r0: 0.045, r1: 0.062, h: 0.055 },
  clay: Stuff = { mass: 0.7, friction: 0.6, bounce: 0.12, roll: 1.2, tag: 'pot' }
const ball: Shape = { kind: 'ball', r: 0.033 },
  felt: Stuff = { mass: 0.058, friction: 0.6, bounce: 0.7, roll: 0.5, tag: 'ball' }
const can: Shape = { kind: 'cone', r0: 0.027, r1: 0.027, h: 0.052 },
  tin: Stuff = { mass: 0.03, friction: 0.4, bounce: 0.35, roll: 0.5, tag: 'can' }
const run = (w: Physics, s: number, push?: (t: number) => Pusher[], each?: () => void) => {
  for (let t = 0; t < s; t += DT) {
    w.step(DT, push?.(t) ?? [])
    each?.()
  }
}

describe('倒せる物', () => {
  it('置いた物は動かず、計算もしない', () => {
    const w = new Physics(stageOf(ground)),
      b = w.add(new Body(pot, clay))
    expect(w.rest(b, new Vector3(0, 0.2, 0), 1)).toBe(true)
    const y = b.pos.y
    run(w, 2)
    expect(b.pos.y).toBe(y)
    expect(w.awake).toBe(0)
    expect(y).toBeCloseTo(0.055, 3)
  })
  it('起こしても、平らな所ではそのまま立って止まる', () => {
    for (const s of [pot, can, { kind: 'box', x: 0.09, y: 0.05, z: 0.06 } as Shape]) {
      const w = new Physics(stageOf(ground)),
        b = w.add(new Body(s, clay))
      w.rest(b, new Vector3(0, 0.2, 0), 0.4)
      const y = b.pos.y
      b.wake()
      run(w, 3)
      expect(b.asleep).toBe(true)
      expect(Math.abs(b.pos.y - y)).toBeLessThan(0.002)
      expect(new Vector3(0, 1, 0).applyQuaternion(b.rot).y).toBeGreaterThan(0.999)
    }
  })
  it('塀の上の鉢は、猫に押されると落ち、強くぶつかって、地面で止まる', () => {
    const w = new Physics(stageOf(ground, block(-0.06, 0.06, 1.65, -5, 5))),
      b = w.add(new Body(pot, clay))
    w.rest(b, new Vector3(0, 1.8, 0), 0)
    expect(b.pos.y).toBeGreaterThan(1.69)
    let hit = 0
    run(
      w,
      6,
      (t) => [{ c: new Vector3(-0.25 + Math.min(t, 0.5) * 0.7, 1.72, 0), r: 0.05, v: new Vector3(t < 0.5 ? 0.7 : 0, 0, 0), mass: 3.5 }],
      () => {
        for (const i of w.impacts) hit = Math.max(hit, i.speed)
      },
    )
    expect(hit).toBeGreaterThan(4.5)
    expect(b.asleep).toBe(true)
    expect(b.pos.y).toBeLessThan(0.08)
    expect(b.pos.y).toBeGreaterThan(0.03)
    expect(b.pos.x).toBeGreaterThan(0.06)
  })
  it('玉は弾んで転がり、いつかは止まる。壁は抜けない', () => {
    const w = new Physics(stageOf(ground, block(2, 2.12, 1.6, -5, 5))),
      b = w.add(new Body(ball, felt))
    w.rest(b, new Vector3(0, 0.2, 0), 0)
    b.push(new Vector3(0.058 * 6, 0.058 * 1.5, 0), b.pos.clone())
    let far = 0
    run(w, 16, undefined, () => {
      far = Math.max(far, b.pos.x)
    })
    expect(far).toBeGreaterThan(1.8)
    expect(far).toBeLessThan(1.97)
    expect(b.asleep).toBe(true)
    expect(b.pos.y).toBeCloseTo(0.033, 2)
  })
  it('倒れた缶は、転がってから横になって止まる', () => {
    const w = new Physics(stageOf(ground)),
      b = w.add(new Body(can, tin))
    w.rest(b, new Vector3(0, 0.2, 0), 0)
    b.push(new Vector3(0.03 * 1.9, 0, 0.03 * 0.8), b.pos.clone().add(new Vector3(0, 0.045, 0)))
    run(w, 0.8)
    expect(Math.abs(new Vector3(0, 1, 0).applyQuaternion(b.rot).y)).toBeLessThan(0.3)
    const axis = new Vector3(0, 1, 0).applyQuaternion(b.rot).setY(0).normalize()
    b.push(new Vector3(-axis.z, 0, axis.x).multiplyScalar(0.03 * 1.5), b.pos.clone())
    const from = b.pos.clone()
    let roll = 0
    run(w, 14, undefined, () => {
      roll += b.rolled
    })
    expect(b.asleep).toBe(true)
    expect(b.pos.distanceTo(from)).toBeGreaterThan(0.25)
    expect(roll).toBeGreaterThan(3)
    expect(b.pos.y).toBeCloseTo(0.027, 2)
  })
  it('本物の町で四方へはじいても、地面や壁の中へ消えない', () => {
    let n = 0
    for (const at of [
      [-1.42, 1.9, 3],
      [0, 0.3, 5],
      [-1.42, 1.9, -4],
      [-8.9, 0.8, 0],
      [4, 0.3, -14],
      [0.4, 0.3, -9],
    ])
      for (let k = 0; k < 6; k++)
        for (const [s, m] of [
          [pot, clay],
          [ball, felt],
          [can, tin],
        ] as const) {
          const w = new Physics(town),
            b = w.add(new Body(s, m))
          w.rest(b, new Vector3(...(at as [number, number, number])), k)
          const a = (k * Math.PI) / 3
          b.push(new Vector3(Math.cos(a) * 5, 1.5, Math.sin(a) * 5).multiplyScalar(m.mass), b.pos.clone())
          run(w, 7)
          expect(b.pos.y).toBeGreaterThan(-0.05)
          n++
          // 真上に空があるか、屋根の下でも床の上にいる
          const g = town.raycast(b.pos, new Vector3(0, -1, 0), 0.3)
          if (Math.abs(Math.abs(b.pos.x) - 1.2) > 0.16) expect(g).not.toBeNull()
        }
    expect(n).toBe(108)
  }, 60000)
})

const defs: FlockDef[] = [
  {
    name: 'a',
    count: 5,
    perches: [
      { kind: 'ground', at: [0, 0, 0], r: 0.8 },
      { kind: 'ground', at: [9, 0, 0], r: 0.8 },
      { kind: 'wire', a: [-6, 5, 8], b: [6, 5, 8], sag: 0.3 },
    ],
  },
]
const cat = (x: number, z: number, speed = 0, crouch = 0): Threat => ({ pos: new Vector3(x, 0.15, z), speed, crouch, asleep: false })

describe('雀', () => {
  it('速いほど遠くで逃げ、忍び足なら近くまで寄れる', () => {
    // 猫の速さ: 忍び足 0.75、ふつう 2.8、全力 7.0〜9.4 m/s
    expect(fleeRadius(cat(0, 0, 0.75, 0.75))).toBeLessThan(0.45)
    expect(fleeRadius(cat(0, 0, 2.8))).toBeGreaterThan(2)
    expect(fleeRadius(cat(0, 0, 7))).toBeGreaterThan(5)
    expect(fleeRadius(cat(0, 0, 9.4))).toBeLessThan(8)
    expect(alertRadius(cat(0, 0, 2.8))).toBeGreaterThan(fleeRadius(cat(0, 0, 2.8)) + 0.5)
  })
  it('走って近づくと一斉に飛び立ち、別の場所に降りる', () => {
    const s = new Sky(stageOf(ground), defs),
      f = s.flocks[0]
    expect(f.birds.length).toBe(5)
    let z = 9,
      up = -1
    for (let t = 0; t < 12; t += DT) {
      z = Math.max(1.5, z - 7 * DT)
      s.update(DT, cat(0, z, z > 1.5 ? 7 : 0))
      if (up < 0 && f.birds.every((b) => b.flying)) up = z
    }
    expect(up).toBeGreaterThan(1.4)
    expect(f.at).not.toBe(0)
    expect(f.birds.every((b) => !b.path)).toBe(true)
    for (const b of f.birds) expect(b.pos.distanceTo(new Vector3(0, 0, 0))).toBeGreaterThan(4)
    // 羽音は 1 羽ずつ、その鳥の位置から（写しではなく、動く位置そのものを渡す）
    const wings = s.events.filter((e) => e.type === 'flutter')
    expect(wings.length).toBeGreaterThanOrEqual(5)
    for (const b of f.birds) expect(wings.some((e) => e.pos === b.pos)).toBe(true)
  })
  it('止まりながらの忍び足なら 60 cm まで寄れるが、同じ所を歩けば逃げられる', () => {
    const creep = (speed: number, crouch: number, pause: boolean) => {
      const s = new Sky(stageOf(ground), defs),
        f = s.flocks[0]
      let z = 5,
        wait = 0,
        near = 9
      for (let t = 0; t < 40; t += DT) {
        const tense = f.birds.some((b) => b.fear > 0.3)
        if (pause && tense) wait = 1.2
        wait -= DT
        const go = wait <= 0 && near > 0.6
        if (go) z -= speed * DT
        s.update(DT, cat(0, z, go ? speed : 0, crouch))
        if (f.birds.some((b) => b.path)) return near
        near = Math.min(...f.birds.map((b) => b.pos.distanceTo(new Vector3(0, 0.1, z))))
        if (near < 0.6) return near
      }
      return near
    }
    expect(creep(0.75, 0.75, true)).toBeLessThan(0.62)
    expect(creep(2.8, 0, false)).toBeGreaterThan(1.8)
  })
  it('猫が去ると、いつか地面に戻る', () => {
    const s = new Sky(stageOf(ground), defs),
      f = s.flocks[0]
    f.at = 2
    const seen = new Set<number>()
    for (let t = 0; t < 400; t += DT) {
      s.update(DT, cat(-20, -20))
      seen.add(f.at)
    }
    expect(seen.has(0)).toBe(true)
  })
  it('町のどの群れも、猫が駆け寄ると、離れた所まで逃げる', () => {
    places.flocks.forEach((def, i) => {
      def.perches.forEach((perch, at) => {
        if (perch.kind !== 'ground') return
        const s = new Sky(town, places.flocks as FlockDef[]),
          f = s.flocks[i]
        // その場所に降りている群れへ、4 m 先から歩いて寄る
        f.at = at
        f.birds.forEach((b) => {
          const p = s.place(def.perches[at] as FlockDef['perches'][number], [])!
          b.sit(p.p, p.n, p.yaw)
        })
        const home = new Vector3(...(perch.at as [number, number, number])),
          c = cat(home.x + 4, home.z, 2.8)
        c.pos.y = home.y + 0.15
        for (let t = 0; t < 6; t += DT) {
          c.pos.x = Math.max(home.x, c.pos.x - 2.8 * DT)
          s.update(DT, { ...c, speed: c.pos.x > home.x ? 2.8 : 0 })
        }
        expect(f.at, `${def.name} ${at}`).not.toBe(at)
        for (const b of f.birds) expect(b.pos.distanceTo(c.pos), `${def.name} ${at}`).toBeGreaterThan(4)
      })
    })
  })
  it('物音で飛び立つ', () => {
    const s = new Sky(stageOf(ground), defs),
      f = s.flocks[0]
    s.startle(new Vector3(2, 0, 0), 6, cat(-20, 0))
    s.update(DT, cat(-20, 0))
    expect(f.airborne).toBe(true)
  })
  it('壁の向こうへ飛ぶときは、上を越える', () => {
    const wall = upright(4, -20, 4, 20, 3),
      col = stageOf(ground, wall),
      s = new Sky(col, [])
    const p = s.route(new Vector3(0, 0, 0), new Vector3(8, 0, 0), new Vector3(-1, 0, 0))
    for (let i = 2; i < p.length - 2; i++) expect(col.blocked(p[i], p[i + 1])).toBe(false)
    expect(Math.max(...p.map((v) => v.y))).toBeGreaterThan(3)
  })
})

describe('昼寝', () => {
  const sun = new Vector3(0.59, 0.74, 0.31).normalize(),
    roof = quad(-3, 3, 2, -3, 3)
  const nap = (col: Collider, s: number, f: Partial<{ speed: number; crouch: number; look: number }> = {}, n = new Nap(col, sun)) => {
    for (let t = 0; t < s; t += DT) n.update(DT, new Vector3(), f.speed ?? 0, f.crouch ?? 0.75, true, f.look ?? 0)
    return n
  }
  it('日なたで低くじっとしていると眠り、動けばすぐ目が覚める', () => {
    const n = nap(stageOf(ground), 3)
    expect(n.lid).toBeLessThan(0.03)
    nap(stageOf(ground), 22, {}, n)
    expect(n.lid).toBeGreaterThan(0.75)
    expect(n.lid).toBeLessThan(0.95)
    expect(n.purr).toBeGreaterThan(0.9)
    expect(n.far).toBeGreaterThan(0.9)
    expect(n.asleep).toBe(true)
    nap(stageOf(ground), 0.8, { speed: 1, crouch: 0.3 }, n)
    expect(n.lid).toBeLessThan(0.05)
    expect(n.asleep).toBe(false)
    nap(stageOf(ground), 3, { speed: 1, crouch: 0 }, n)
    expect(n.lid).toBe(0)
    expect(n.purr).toBeLessThan(0.02)
  })
  it('近くに獲物がいる間は眠くならない', () => {
    const n = new Nap(stageOf(ground), sun)
    for (let t = 0; t < 20; t += DT) n.update(DT, new Vector3(), 0, 0.75, true, 0, true)
    expect(n.lid).toBe(0)
  })
  it('日かげや、立ったままでは眠らない', () => {
    expect(nap(stageOf(ground, roof), 25).lid).toBeLessThan(0.01)
    expect(nap(stageOf(ground), 25, { crouch: 0 }).lid).toBeLessThan(0.01)
  })
})

describe('蝶', () => {
  const rnd = () => {
      const r = new Rng(11)
      return () => r.next()
    },
    flowers = [
      [0, 0.2, 0],
      [2, 0.3, 1],
      [-1.5, 0.15, 2],
      [1, 0.25, -2],
    ].map((p) => new Vector3(...(p as [number, number, number])))
  it('花から花へ渡り、地面にもぐらず、遠くへ行きすぎない', () => {
    const f = new Flit(stageOf(ground), flowers, rnd()),
      rests = new Set<string>()
    for (let t = 0; t < 180; t += DT) {
      f.update(DT, cat(20, 20))
      expect(f.pos.y).toBeGreaterThan(0.02)
      expect(f.pos.length()).toBeLessThan(9)
      if (f.resting) rests.add(f.pos.toArray().join())
    }
    expect(rests.size).toBeGreaterThan(2)
  })
  it('猫が寄ると飛び立つ', () => {
    const f = new Flit(stageOf(ground), flowers, rnd()),
      p = f.pos
    for (let t = 0; t < 0.5; t += DT) f.update(DT, { pos: new Vector3(p.x + 0.25, p.y, p.z), speed: 1, crouch: 0, asleep: false })
    expect(f.resting).toBe(false)
    expect(f.vel.length()).toBeGreaterThan(0.2)
  })
})

describe('遠くの鳥', () => {
  const defs: VoiceDef[] = [
    { kind: 'dove', at: [-20, 7, 0] },
    { kind: 'tit', at: [15, 4, -10] },
    { kind: 'sparrow', at: [0, 7, 30] },
  ]
  const listen = (cat: Vector3, minutes: number) => {
    let t = 0
    const r = new Rng(5),
      c = new Chorus(defs, () => r.next()),
      out: [number, string][] = []
    for (; t < minutes * 60; t += DT) c.update(DT, cat, (d) => out.push([t, d.kind]))
    return out
  }
  it('決まった所から、不規則な間隔で、重ならずに鳴く', () => {
    const o = listen(new Vector3(), 12),
      gaps = o.slice(1).map((x, i) => x[0] - o[i][0])
    expect(new Set(o.map((x) => x[1])).size).toBe(3)
    expect(o.length).toBeGreaterThan(20)
    expect(o.length).toBeLessThan(80)
    expect(Math.min(...gaps)).toBeGreaterThan(3.5)
    expect(Math.max(...gaps) / Math.min(...gaps)).toBeGreaterThan(3)
  })
  it('猫がすぐ近くにいる間は黙る', () => {
    expect(listen(new Vector3(-19, 5, 1), 8).some((x) => x[1] === 'dove')).toBe(false)
  })
})
