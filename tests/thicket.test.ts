import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { ease } from '../src/core/math'
import { Rng } from '../src/core/rng'
import { Cover, TALL, type ThicketDef } from '../src/play/cover'
import { Drip } from '../src/play/drip'
import { Feet } from '../src/play/feet'
import { Sky, alertRadius, fleeRadius, type FlockDef, type Threat } from '../src/play/flock'
import { Ladybird, alongStalk, stalksBy } from '../src/play/ladybird'
import places from '../src/play/places.json'
import { town } from './town'

const DT = 1 / 60
const cover = new Cover(places.thickets as unknown as ThicketDef[])
const plant = () => {
  const r = new Rng(31)
  return cover.plant(town, () => r.next())
}
const threat = (more: Partial<Threat>): Threat => ({ pos: new Vector3(), speed: 0, crouch: 0, asleep: false, ...more })

describe('草むら', () => {
  const tufts = plant()

  it('どの茂みにも草が生え、いつも同じ所に植わる', () => {
    for (const { at, r } of places.thickets)
      expect(tufts.filter((t) => Math.hypot(t.at.x - at[0], t.at.z - at[2]) < Math.max(...r) * 1.2).length).toBeGreaterThan(80)
    expect(plant().map((t) => t.at.toArray())).toEqual(tufts.map((t) => t.at.toArray()))
  })

  it('草の地面にだけ生え、塀や土管や石には掛からない', () => {
    for (const { at, of } of tufts) {
      expect(Math.abs(at.y - places.thickets[of].at[1])).toBeLessThan(0.05)
      const h = town.raycast(new Vector3(at.x, at.y + 1, at.z), new Vector3(0, -1, 0), 1.2)
      expect(h?.tag).toBe('grass')
    }
  })

  it('神社の鳥居の並びは、両わきに草があり、通り道には生えない', () => {
    // 鳥居は x = -9.3 に 9 基、柱の間は 90 cm ほど（pipeline/shrine.py）
    for (let z = -32.2; z > -37.6; z -= 0.1) for (const x of [-9.65, -9.3, -8.95]) expect(cover.at(x, z), `${x} ${z}`).toBe(0)
    for (let z = -33.5; z > -36.4; z -= 0.1) for (const x of [-10.6, -8]) expect(cover.at(x, z), `${x} ${z}`).toBeGreaterThan(0.6)
    // 高い境内の草には、境内に立っているときだけ隠れる
    expect(cover.around(new Vector3(-10.8, 1.36, -34.7))).toBe(1)
    expect(cover.around(new Vector3(-10.8, 0.02, -34.7))).toBe(0)
  })

  it('雀の降りる所は、開けたまま残す', () => {
    for (const f of places.flocks) for (const p of f.perches) if (p.kind === 'ground') expect(cover.at(p.at![0], p.at![2])).toBe(0)
  })

  it('まん中は濃く、外では 0。伏せると立つより隠れ、塀の上では隠れない', () => {
    const [x, y, z] = places.thickets[0].at
    expect(cover.at(x, z)).toBe(1)
    expect(cover.at(x, z + 6)).toBe(0)
    const p = new Vector3(x, y, z)
    expect(cover.hides(p, 0.75)).toBe(1)
    expect(cover.hides(p, 0)).toBeLessThan(0.6)
    expect(cover.hides(p.clone().setY(1.8), 0.75)).toBe(0)
  })

  it('前足は茎に触れ、外や頭上では何にも触れない', () => {
    const [x, , z] = places.thickets[0].at,
      ahead = new Vector3(0, 0, -1)
    expect(cover.find(new Vector3(x, 0.2, z), ahead, 0.36)?.seeds).toBe(true)
    expect(cover.find(new Vector3(x, TALL + 0.4, z), ahead, 0.36)).toBeNull()
    expect(cover.find(new Vector3(x, 0.2, z + 6), ahead, 0.36)).toBeNull()
  })

  it('隠れていると、雀は近くまで気づかない。見えている猫への反応は、前と変わらない', () => {
    for (const cat of [threat({ speed: 0.75, crouch: 0.75 }), threat({ speed: 2.8 })]) {
      const hid = { ...cat, hidden: 1 }
      expect(fleeRadius(hid)).toBeLessThan(fleeRadius(cat) * 0.7)
      expect(alertRadius(hid)).toBeLessThan(alertRadius(cat) * 0.65)
      expect(alertRadius(hid)).toBeGreaterThan(fleeRadius(hid))
      expect(fleeRadius({ ...cat, hidden: 0 })).toBe(fleeRadius(cat))
    }
  })

  it('草むらから忍び寄れば、開けた所より雀に近づける', () => {
    // 1.1 m の所で動き続ける猫に、いつ気づくか
    const calm = (hidden: number) => {
      const s = new Sky(town, places.flocks as unknown as FlockDef[]),
        f = s.flocks.find((q) => q.def.name === '空き地')!
      f.at = 0
      f.birds.forEach((b) => {
        const p = s.place(f.def.perches[0], [])!
        b.sit(p.p, p.n, p.yaw)
      })
      let t = 0
      for (; t < 20 && f.birds.every((b) => !b.path); t += DT) {
        const mid = f.birds.reduce((a, b) => a.add(b.pos), new Vector3()).divideScalar(f.birds.length)
        s.update(DT, threat({ pos: mid.setX(mid.x + 1.1).setY(0.15), speed: 0.75, crouch: 0.75, hidden }))
      }
      return t
    }
    const mean = (h: number) => [0, 1, 2, 3, 4].reduce((a) => a + calm(h), 0) / 5
    expect(mean(1)).toBeGreaterThan(mean(0) * 1.3)
  })
})

describe('濡れた前足', () => {
  const walk = (f: Feet, n = 40) => Array.from({ length: n }, () => f.step('hard')).filter((s) => s?.grime === 'wet').length

  it('草の露では何歩か歩いて濡れ、水たまりでは 1 歩で濡れる。硬い所に十数歩の跡が付く', () => {
    const dew = new Feet()
    dew.step('lawn')
    expect(dew.wet).toBeLessThan(0.2)
    for (let i = 0; i < 12; i++) expect(dew.step('lawn')).toBeNull()
    const wet = new Feet()
    expect(wet.step('water')).toBeNull()
    expect(wet.wet).toBe(1)
    for (const n of [walk(dew), walk(wet)]) {
      expect(n).toBeGreaterThanOrEqual(8)
      expect(n).toBeLessThanOrEqual(18)
    }
  })

  it('乾いた足、ペンキの足には、濡れた跡が付かない', () => {
    expect(walk(new Feet())).toBe(0)
    const f = new Feet()
    f.step('water')
    f.step('paint')
    expect(f.step('hard')?.grime).toBe('paint')
    expect(f.wet).toBe(0)
  })

  /** 立ち止まったまま sec 秒。done のたびに、足は乾く。 */
  const stand = (d: Drip, f: Feet, sec: number, calm = true) => {
    const legs: number[] = [],
      did: Record<string, number> = { drop: 0, spray: 0, done: 0 }
    let top = 0
    for (let t = 0; t < sec; t += DT) {
      const was = d.leg,
        e = d.update(DT, f.wet, calm)
      if (e) did[e]++
      if (e === 'done') f.shake()
      if (d.leg >= 0 && d.leg !== was) legs.push(d.leg)
      top = Math.max(top, d.up)
      expect(Math.abs(d.swing)).toBeLessThanOrEqual(1)
    }
    return { legs, did, top }
  }

  it('立ち止まると、左右の足を 1 回ずつ振ってやめる', () => {
    const f = new Feet()
    f.step('water')
    const { legs, did, top } = stand(new Drip(), f, 9)
    expect(legs).toEqual([0, 1])
    expect(did.done).toBe(2)
    expect(did.spray).toBeGreaterThan(12)
    expect(did.drop).toBeGreaterThan(3)
    expect(top).toBe(1)
  })

  it('乾いていれば振らず、動き出したらすぐに下ろす', () => {
    expect(stand(new Drip(), new Feet(), 3).legs).toEqual([])
    const f = new Feet(),
      d = new Drip()
    f.step('water')
    stand(d, f, 1.4)
    expect(d.up).toBeGreaterThan(0.9)
    d.update(DT, f.wet, false)
    expect([d.leg, d.up, d.swing]).toEqual([-1, 0, 0])
  })
})

describe('てんとう虫', () => {
  const tufts = plant(),
    by = places.thickets.map((_, i) =>
      stalksBy(
        tufts.filter((t) => t.of === i),
        (x, z) => cover.at(x, z),
        5,
      ),
    ),
    stalks = by[0]
  const far = new Vector3(0, 0, 40)
  const bug = () => {
    const r = new Rng(3)
    return new Ladybird(stalks, 0, () => r.next())
  }

  it('登る葉は、茂みの縁に、離れて立つ', () => {
    for (const g of by) {
      expect(g.length).toBeGreaterThanOrEqual(3)
      g.forEach((a, i) => g.slice(i + 1).forEach((b) => expect(a.foot.distanceTo(b.foot)).toBeGreaterThan(0.7)))
    }
  })

  it('葉を登りきると、別の葉へ飛んで、また登る', () => {
    const b = bug(),
      seen = new Set([b.on])
    let flew = 0,
      was = false
    for (let t = 0; t < 240; t += DT) {
      b.update(DT, far, 0)
      if (b.flying && !was) flew++
      was = b.flying
      seen.add(b.on)
      expect(b.pos.y).toBeGreaterThan(0)
      expect(b.k).toBeLessThanOrEqual(1)
      if (!b.flying && b.air < 0.01) expect(b.pos.distanceTo(alongStalk(stalks[b.on], b.k))).toBeLessThan(0.01)
    }
    expect(flew).toBeGreaterThan(2)
    expect(seen.size).toBeGreaterThan(2)
  })

  it('飛び立つときも着くときも、描く位置が飛び飛びにならない', () => {
    const b = bug(),
      leaf = new Vector3(),
      drawn = () => alongStalk(stalks[b.on], b.k, leaf).clone().lerp(b.pos, ease(b.air))
    let was = drawn(),
      most = 0,
      flew = 0
    for (let t = 0; t < 200; t += DT) {
      if (b.flying) flew++
      b.update(DT, far, 0)
      const now = drawn()
      most = Math.max(most, now.distanceTo(was))
      was = now
    }
    expect(flew).toBeGreaterThan(60)
    // 1 コマで 2 cm は、秒速 1.2 m
    expect(most).toBeLessThan(0.02)
  })

  it('そっと見ていれば逃げず、触れそうに寄るか、駆け寄るか、はたくと飛ぶ', () => {
    const near = (d: number, speed: number) => {
      const b = bug()
      b.update(DT, b.pos.clone().setX(b.pos.x + d), speed)
      return b.flying
    }
    expect(near(0.3, 0)).toBe(false)
    expect(near(0.08, 0)).toBe(true)
    expect(near(0.5, 5)).toBe(true)
    const b = bug()
    b.startle(b.pos.clone().setY(b.pos.y + 0.1), 0.3)
    expect(b.flying).toBe(true)
  })
})
