import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { BUSY, Body, Physics, type Shape, type Stuff } from '../src/play/body'
import { STAGES, cabbage } from '../src/play/cabbage'
import { Crops, SWAT, stageOf, stomp, trample, type Tread } from '../src/play/crops'
import { Leeks } from '../src/play/leeks'
import { AWAY, HEAL, Mend } from '../src/play/mend'
import { POTS, ringsOf } from '../src/play/pots'
import { VASE, crushed, pottery } from '../src/play/pottery'
import { Produce, SORTS } from '../src/play/produce'
import { Scraps } from '../src/play/scraps'
import { quad, stageOf as floorOf } from './fixtures'
import { town, world } from './town'

const DT = 1 / 60
const field = world.loose.cabbage as { p: [number, number, number]; size: number }[]
const never = () => false
/** 猫の足もと。speed は西へ向かう速さ。 */
const tread = (pos: Vector3, speed = 0, fall = 0): Tread => ({ pos, vel: new Vector3(-speed, 0, 0), fall, grounded: true })

describe('キャベツ', () => {
  it('速いほど、ひと踏みでよくつぶれる', () => {
    expect(stageOf(trample(0.75))).toBe(1) // 忍び足
    expect(stageOf(trample(2.8))).toBe(1) // 早足
    expect(stageOf(trample(7))).toBe(2) // 全力
    expect(stageOf(stomp(3))).toBe(2) // 軽く跳び乗る
    expect(stageOf(stomp(5))).toBe(3) // 塀から飛び降りる
    expect([1, 2, 4].map((n) => stageOf(SWAT * n))).toEqual([1, 2, 3])
  })

  it('踏んでいる間は 1 回だけ傷み、離れてまた踏むと進む', () => {
    const c = new Crops(town, field.slice(0, 1)),
      k = c.list[0],
      on = tread(k.pos.clone(), 1.1),
      off = tread(k.pos.clone().add(new Vector3(1, 0, 0)), 1.1)
    for (let i = 0; i < 30; i++) c.update(DT, on, never)
    expect(k.harm).toBeCloseTo(trample(1.1))
    const once = k.harm
    c.update(DT, off, never)
    c.update(DT, on, never)
    expect(k.harm).toBeCloseTo(once * 2)
  })

  it('そばを通るだけでは傷まず、葉が揺れて元に戻る', () => {
    const c = new Crops(town, field.slice(0, 1)),
      k = c.list[0],
      side = tread(k.pos.clone().add(new Vector3(0, 0, k.size * 1.9)), 2.8)
    for (let i = 0; i < 6; i++) c.update(DT, side, never)
    expect(k.harm).toBe(0)
    expect(k.lean.length()).toBeGreaterThan(0.001)
    for (let i = 0; i < 180; i++) c.update(DT, tread(new Vector3(0, 0, 0)), never)
    expect(k.still).toBe(true)
  })

  it('畑では 3 段まで、店先の台の上では 2 段までつぶれる', () => {
    const c = new Crops(town, field)
    for (const k of c.list) for (let i = 0; i < 9; i++) c.swat(k.pos.clone().add(new Vector3(0.2, 0.05, 0)), new Vector3(-1, 0, 0), 0.3)
    const soil = c.list.filter((k) => k.ridge)
    expect(soil.length).toBe(52)
    expect(soil.every((k) => k.stage === 3)).toBe(true)
    expect(c.list.filter((k) => !k.ridge).every((k) => k.stage === 2)).toBe(true)
  })

  it('株は地面に乗っていて、埋まりも浮きもしない', () => {
    for (const k of new Crops(town, field).list) {
      if (!k.ridge) continue
      const h = town.raycast(k.pos.clone().setY(k.pos.y + 0.3), new Vector3(0, -1, 0), 1)!
      expect(Math.abs(h.point.y - k.pos.y)).toBeLessThan(0.01)
    }
  })

  it('形は、どの段階でも崩れず、地面より下へ潜らない', () => {
    for (const detail of [1, 0.42, 0.26]) {
      const m = cabbage(7, detail)
      expect(m.count).toBeLessThan(8192) // 位置を入れる画像の、横の上限
      for (let s = 0; s < STAGES; s++) {
        expect(m.pos[s].every(Number.isFinite)).toBe(true)
        for (let i = 0; i < m.count; i++) {
          expect(Math.hypot(m.nor[s][i * 4], m.nor[s][i * 4 + 1], m.nor[s][i * 4 + 2])).toBeCloseTo(1, 3)
          // 土（面の種類 2）は、つぶれるまで地面の下に隠しておく
          if (m.look[i * 4 + 1] < 2) expect(m.pos[s][i * 4 + 1]).toBeGreaterThan(-0.35)
        }
      }
    }
  })
})

describe('元に戻る時計', () => {
  it('40 m より遠く、見えない時間が 3 分たまると戻る', () => {
    const run = (m: Mend, s: number, d: number, seen = false) => {
      for (let t = 0; t < s; t++) if (m.due(1, d, seen)) return true
      return false
    }
    expect(run(new Mend(), HEAL + 1, AWAY + 1)).toBe(true)
    expect(run(new Mend(), HEAL * 3, AWAY - 1)).toBe(false)
    expect(run(new Mend(), HEAL * 3, AWAY + 1, true)).toBe(false)
    const m = new Mend()
    expect(run(m, HEAL - 10, AWAY + 1)).toBe(false)
    expect(run(m, 1, 5)).toBe(false) // 近くへ戻ると、数え直す
    expect(run(m, HEAL - 10, AWAY + 1)).toBe(false)
    expect(run(m, 30, AWAY + 1)).toBe(true)
  })

  it('戻ったキャベツは、もとの姿で、また遊べる', () => {
    const c = new Crops(town, field.slice(0, 1)),
      k = c.list[0]
    c.update(DT, tread(k.pos.clone(), 0, 5), never)
    expect(k.stage).toBe(3)
    c.update(DT, tread(new Vector3(0, 0, 0)), (_, m) => m.due(HEAL + 1, AWAY + 1, false))
    expect([k.stage, k.shown, k.still, c.healed.length]).toEqual([0, 0, true, 1])
    c.update(DT, tread(k.pos.clone(), 7), never)
    expect(k.stage).toBe(2)
  })
})

describe('割れ物と、散ったかけら', () => {
  it('破片を集めると、もとの器の面を過不足なく覆う', () => {
    const { pieces, broken, whole } = pottery(VASE, 19, 21)
    expect(pieces.length).toBeGreaterThan(14)
    // 外と内の面の三角形は、割る前と同じ数だけある（割れ目の帯のぶんだけ多い）
    expect(broken.index.length).toBeGreaterThan(whole.index.length)
    expect(Math.max(...broken.piece)).toBe(pieces.length - 1)
    for (const p of pieces) {
      expect(p.r).toBeLessThan(0.09)
      expect(p.pts.length).toBeGreaterThanOrEqual(4)
    }
  })

  it('破片は床で止まって眠り、床の下へ抜けない', () => {
    const w = new Physics(floorOf(quad(-5, 5, 0, -5, 5))),
      stuff: Stuff = { mass: 0.03, friction: 0.5, bounce: 0.22, roll: 5, tag: 'shard' }
    for (const p of pottery(VASE, 19, 21).pieces) {
      const b = w.add(new Body({ kind: 'hull', pts: p.pts, r: p.r }, stuff))
      b.pos.copy(p.at).setY(p.at.y + 0.3)
      b.vel.set(p.at.x * 12, 0.5, p.at.z * 12)
      b.ang.set(9, 4, -7)
      b.wake()
    }
    for (let t = 0; t < 8; t += DT) w.step(DT)
    expect(w.awake).toBe(0)
    for (const b of w.bodies) {
      const low = Math.min(...b.pts.map((p) => p.clone().applyQuaternion(b.rot).add(b.pos).y))
      expect(low).toBeGreaterThan(-0.004)
      expect(low).toBeLessThan(0.004)
    }
  })

  it('同時に動く物が上限を超えたら、先に動き出した物から眠る', () => {
    const w = new Physics(floorOf(quad(-20, 20, 0, -20, 20))),
      ball: Shape = { kind: 'ball', r: 0.03 },
      stuff: Stuff = { mass: 0.05, friction: 0.6, bounce: 0.1, roll: 0.2, tag: 'ball' },
      all = Array.from({ length: BUSY + 12 }, (_, i) => {
        const b = w.add(new Body(ball, stuff))
        w.rest(b, new Vector3((i % 10) - 5, 0.2, Math.floor(i / 10) - 3), 0)
        b.vel.set(0.4, 0, 0)
        b.wake()
        return b
      })
    for (let i = 0; i < 4; i++) w.step(DT)
    expect(w.awake).toBe(BUSY)
    expect(all.slice(0, 12).every((b) => b.asleep)).toBe(true)
    expect(all.slice(12).every((b) => !b.asleep)).toBe(true)
  })

  it('舞った葉は面に寝て止まり、上限を超えると古い物から消える', () => {
    const s = new Scraps(floorOf(quad(-5, 5, 0, -5, 5)), 20, Math.random),
      far = new Vector3(3, 0, 3),
      look = [{ color: [0, 1, 0] as [number, number, number], vein: 1 }],
      burst = { spread: 0.1, speed: 1.5, n: 8, size: [0.02, 0.05] as [number, number], looks: look }
    for (let i = 0; i < 4; i++) s.burst(i, new Vector3(0, 0.2, 0), new Vector3(1, 0, 0), burst)
    expect(s.list.length).toBe(20)
    expect(s.list.some((q) => q.owner === 0)).toBe(false)
    for (let t = 0; t < 4; t += DT) s.update(DT, far, 0)
    expect(s.still).toBe(true)
    for (const q of s.list) expect(Math.abs(q.pos.y - 0.002)).toBeLessThan(0.001)
    s.sweep(3)
    expect(s.list.some((q) => q.owner === 3)).toBe(false)
  })
})

describe('八百屋', () => {
  const far = tread(new Vector3(0, 0, 0)),
    shop = () => {
      const w = new Physics(town),
        hidden = new Set<unknown>(),
        p = new Produce(world.props, w, town, (q, on) => void (on ? hidden.add(q) : hidden.delete(q)))
      return { w, p, hidden, full: p.piles.filter((q) => q.items.length) }
    },
    run = (s: ReturnType<typeof shop>, seconds: number, cat = far) => {
      const types: string[] = []
      for (let t = 0; t < seconds; t += DT) {
        s.w.step(DT)
        s.p.update(cat, never)
        for (const e of s.p.events) {
          types.push(`${e.item.prop.n} ${e.type}`)
          if (e.type === 'split') expect(s.w.bodies.includes(e.item.body)).toBe(false)
        }
      }
      return types
    }

  it('品物は残らず、どれかのかごに入っている', () => {
    const { full } = shop(),
      all = (world.props as { n: string }[]).filter((q) => q.n in SORTS)
    expect(full.reduce((n, q) => n + q.items.length, 0)).toBe(all.length)
    expect(all.length).toBeGreaterThan(300)
  })

  it('触るまでは何もせず、触られた山だけが動く物に替わる。何も崩れなければ、離れると町へ戻る', () => {
    const s = shop(),
      [a, b] = s.full
    expect(s.w.bodies.length).toBe(0)
    s.p.reach(a.at.clone(), 0)
    expect([a.loose, b.loose, s.hidden.size]).toEqual([true, false, a.items.length])
    expect(s.w.awake).toBe(0)
    run(s, 0.1)
    expect([a.loose, s.hidden.size, s.w.bodies.length]).toEqual([false, 0, 0])
  })

  it('かごに跳び乗ると、中身がこぼれて床に落ち、いつかは全部止まる', () => {
    const s = shop(),
      front = s.full.filter((q) => q.at.x > 23.9 && q.at.z > 10 && q.at.z < 14.2)
    expect(front.length).toBeGreaterThan(4)
    const types: string[] = []
    for (const q of front) types.push(...run(s, DT, tread(q.at.clone().add(new Vector3(-0.2, 0.02, 0)), 0, 3.4)))
    types.push(...run(s, 12))
    expect(s.w.awake).toBe(0)
    const items = front.flatMap((q) => q.items)
    expect(
      items.filter((i) => i.body.pos.y < 0.2 && i.state !== 'split').length + types.filter((t) => t === 'apple split').length,
    ).toBeGreaterThan(20)
    for (const i of items) if (i.state === 'whole') expect(i.body.pos.y).toBeGreaterThan(0)
    // 割れるのはりんごだけ。じゃがいもは、割れもつぶれもしない
    expect(types.some((t) => t === 'apple split')).toBe(true)
    expect(types.some((t) => t.startsWith('potato'))).toBe(false)
  })

  it('散らかした山は、猫が遠くにいる間に元へ戻る', () => {
    const s = shop(),
      q = s.full[0]
    run(s, DT, tread(q.at.clone().add(new Vector3(-0.2, 0.02, 0)), 0, 3.4))
    run(s, 3)
    expect(q.items.some((i) => i.moved)).toBe(true)
    s.p.update(far, (_, m) => m.due(HEAL + 1, AWAY + 1, false))
    expect([q.loose, s.hidden.size, s.w.bodies.length, s.p.healed.includes(q)]).toEqual([false, 0, 0, true])
    for (const i of q.items) expect(i.body.pos.distanceTo(i.home)).toBe(0)
  })

  it('長い玉は、横に寝た高さで止まる', () => {
    const w = new Physics(floorOf(quad(-5, 5, 0, -5, 5))),
      { r, long, stuff } = SORTS.potato,
      b = w.add(new Body({ kind: 'ball', r, long }, stuff))
    b.pos.set(0, 0.3, 0)
    b.ang.set(4, 0, 3)
    b.wake()
    for (let t = 0; t < 6; t += DT) w.step(DT)
    expect(b.asleep).toBe(true)
    expect(b.pos.y).toBeGreaterThan(r - 0.004)
    expect(b.pos.y).toBeLessThan(long)
  })
})

describe('ねぎ', () => {
  const start = () => new Leeks(town, world.loose.negi.slice(0, 1)),
    by = (l: Leeks, speed: number) => {
      for (let i = 0; i < 4; i++) l.update(DT, tread(l.list[0].pos.clone(), speed), never)
      for (let i = 0; i < 400; i++) l.update(DT, tread(new Vector3(0, 0, 0)), never)
      return l.list[0]
    }
  it('歩けばしなって戻り、走れば折れ、全力ならちぎれる', () => {
    const walk = by(start(), 1.1)
    expect([walk.harmed, walk.bend.length(), walk.still]).toEqual([false, 0, true])
    const run = by(start(), 4.4)
    expect([run.severed, run.still]).toEqual([false, true])
    expect(run.bend.length()).toBeGreaterThan(1)
    expect(run.bend.x).toBeLessThan(-1) // 猫の走る向き（西）へ倒れる
    const dash = by(start(), 7)
    expect([dash.severed, dash.cut]).toEqual([true, 1])
  })
  it('遠くにいる間に、また立っている', () => {
    const l = start()
    by(l, 7)
    l.update(DT, tread(new Vector3(0, 0, 0)), (_, m) => m.due(HEAL + 1, AWAY + 1, false))
    expect([l.list[0].harmed, l.list[0].bend.length(), l.list[0].cut]).toEqual([false, 0, 0])
  })
})

describe('割れる形', () => {
  it('どの鉢も、りんごも、破片の形が崩れない', () => {
    const shapes = [
      ...Object.values(POTS).map((k) => pottery(ringsOf(k), 40, k.pieces)),
      ...[2, 3, 4].map((n) => crushed(0.047, 0.041, 4 + n * 3, n)),
    ]
    for (const { broken, pieces } of shapes) {
      expect(broken.position.every(Number.isFinite)).toBe(true)
      for (let i = 0; i < broken.normal.length; i += 3)
        expect(Math.hypot(broken.normal[i], broken.normal[i + 1], broken.normal[i + 2])).toBeCloseTo(1, 2)
      expect(pieces.length).toBeGreaterThanOrEqual(2)
      for (const p of pieces) expect(p.r).toBeLessThan(0.45)
    }
  })
})
