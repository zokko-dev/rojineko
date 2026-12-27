import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { Cat, EYE } from '../src/core/cat'
import { tryLeap } from '../src/core/leap'
import { Rng } from '../src/core/rng'
import { idle } from './fixtures'
import { wander, type Solid } from './fuzz'
import { spots } from './reach'
import { town, world } from './town'

interface Roof {
  name: string
  x0: number
  x1: number
  z0: number
  z1: number
  y: number
}

/** 壁に囲まれていない建物。拝殿は床下を通り抜けられるので、別に調べる（下の試験）。 */
const OPEN = ['拝殿', '手水舎']
/** 家の中とみなす範囲のうち、屋根の一覧（建物の外形と、軒の高さ y）のままでは合わないところ。 */
const EXCEPT: Record<string, Partial<Roof>> = {
  // 戸を開け放した店。猫が入れる土間を除いた、奥だけを見る
  三毛青果: { x1: 20.65 },
  さび鉄金物店: { x1: 21.35 },
  くつした: { x0: 30.55 },
  くろ靴店: { x0: 29.05 },
  みけ米店: { x0: 30.55 },
  // 奥の側で、大屋根の家に重なる
  三毛の湯の玄関: { z0: -30.4, y: 2.7 },
  // 軒が深く、壁の上端よりずっと低い
  '路地 西の平屋': { y: 2.6 },
  '南 3 庭の平屋': { y: 2.5 },
  三毛の湯: { y: 4.2 },
}
const ROOFS = world.roofs as Roof[]
/** 猫が入ってはいけない家の中。壁から 12 cm 以上内側。屋根の一覧から作るので、町に家を足せば、ここにも加わる。 */
const HOUSES: Solid[] = [
  ...ROOFS.filter((r) => !OPEN.includes(r.name)).map((r) => ({ ...r, ...EXCEPT[r.name] })),
  { name: '物置', x0: 1.62, x1: 4.15, z0: 6.6, z1: 10.9, y: 1.9 },
].map((r) => ({ name: r.name, x0: r.x0 + 0.12, x1: r.x1 - 0.12, z0: r.z0 + 0.12, z1: r.z1 - 0.12, h: r.y }))
const STARTS: [number, number, number][] = [
  [0, 0.3, 0],
  [0, 0.3, 15],
  [0, 0.3, -12],
  [6, 0.3, 1.4],
  [6, 0.3, 11.8],
  [-13, 0.3, -7],
  [-5, 0.3, 1],
  [15, 0.3, -5],
  [15, 0.3, 14],
  [-14, 0.3, 15],
  [-24, 0.3, -24.5],
  [24, 0.3, -24.5],
  [-19.2, 0.3, 0],
  [-19.2, 0.3, -19],
  [25.7, 0.3, 18],
  [25.7, 0.3, 0],
  [25.7, 0.3, -18],
  [31.5, 0.3, 1],
  [37, 0.3, -10],
  [37, 0.3, 14],
  [0, 0.3, -24.5],
  [-22, 0.3, -24.5],
  [24, 0.3, -27],
  [1, 1.7, -32],
  [8, 1.7, -35.8],
  [-3, 1.7, -46.5],
  [-9.3, 1.7, -31],
  [-24, 0.3, -38],
  [35.5, 0.3, -36],
  [22, 0.3, -45.5],
  [-15.5, 0.3, 38.5],
  [20, 0.3, 38.6],
  [-29.8, 0.3, -2],
  [20, 0.3, 2],
]
const CATS = Number(process.env.CATS ?? 250),
  FIRST = Number(process.env.FIRST ?? 1)

describe('すり抜け', () => {
  it('範囲を直す家の名前が、どれも町にある', () => {
    const names = ROOFS.map((r) => r.name)
    expect([...OPEN, ...Object.keys(EXCEPT)].filter((n) => !names.includes(n))).toEqual([])
  })

  it('でたらめに走って跳ぶ猫が、1 匹も家の中へ入らない', () => {
    const e = wander(town, world.limit, HOUSES, STARTS, CATS, 14, FIRST)
    if (process.env.CATS) console.log(`${CATS} 匹中 ${e.length} 匹が家の中へ`, JSON.stringify(e.slice(0, 5)))
    expect(e).toEqual([])
  }, 90000)

  it('でたらめに走っても、拝殿の中へは入らない', () => {
    // 床下（1.35〜2.1 m）は通り抜けられる。床より上の、壁に囲まれた所だけを見る
    let bad = 0
    for (let seed = FIRST; seed < FIRST + CATS / 5; seed++) {
      const r = new Rng(seed * 6007 + 3),
        rnd = () => r.next(),
        c = new Cat(town, world.limit)
      c.place(1 + (rnd() - 0.5) * 9, 1.7, -(rnd() < 0.5 ? 38 : 46), rnd() * 6.28)
      for (let i = 0; i < 120 * 12; i++) {
        if (i % 60 === 0) {
          c.yaw += (rnd() - 0.5) * 2.4
          c.pitch = (rnd() - 0.4) * 1.5
        }
        c.step(1 / 120, { ...idle, y: 1, sprint: rnd() < 0.7, jump: i % 40 < 6 })
        if (c.pos.x > -3.45 && c.pos.x < 5.45 && c.pos.z > -44.35 && c.pos.z < -39.65 && c.pos.y > 2.05 && c.pos.y < 5) {
          bad++
          break
        }
      }
    }
    expect(bad).toBe(0)
  }, 90000)

  it('狙った跳躍は、実際に動かしても狙いどおりに着く', () => {
    const all = spots(1.3).filter(
        (s) =>
          s.p.y < 6.5 &&
          !HOUSES.some((h) => s.p.x > h.x0 - 0.1 && s.p.x < h.x1 + 0.1 && s.p.z > h.z0 - 0.1 && s.p.z < h.z1 + 0.1 && s.p.y < h.h),
      ),
      eye = new Vector3()
    let tried = 0,
      ok = 0
    const miss: string[] = []
    const r = new Rng(4321),
      rnd = () => r.next()
    for (let k = 0; k < 6000 && tried < 260; k++) {
      const a = all[Math.floor(rnd() * all.length)],
        near = all.filter((s) => s.p.distanceTo(a.p) < 3.2 && Math.abs(s.p.y - a.p.y) > 0.35)
      if (!near.length || a.n.y < 0.98) continue
      const b = near[Math.floor(rnd() * near.length)]
      const c = new Cat(town, world.limit)
      c.place(a.p.x, a.p.y + 0.15, a.p.z, 0)
      if (Math.abs(c.pos.y - a.p.y) > 0.05) continue
      const L = tryLeap(town, c.pos, b.p, b.n, b.tag, { speed: 0, power: 6.3 })
      if (!L) continue
      c.eye(eye)
      c.yaw = Math.atan2(-(b.p.x - eye.x), -(b.p.z - eye.z))
      c.pitch = Math.atan2(b.p.y - a.p.y - EYE, Math.hypot(b.p.x - eye.x, b.p.z - eye.z))
      for (let i = 0; i < 24; i++) c.step(1 / 120, idle)
      const aim = c.aim?.target.clone()
      if (!aim) continue
      tried++
      for (let i = 0; i < 300; i++) c.step(1 / 120, { ...idle, jump: i < 8 })
      if (Math.abs(c.pos.y - aim.y) < 0.2 && Math.hypot(c.pos.x - aim.x, c.pos.z - aim.z) < 0.6) ok++
      else
        miss.push(
          `${a.p.toArray().map((v) => v.toFixed(1))} → ${aim.toArray().map((v) => v.toFixed(1))} 実際 ${c.pos.toArray().map((v) => v.toFixed(1))} ${c.mode}`,
        )
    }
    if (process.env.CATS) console.log(`跳躍 ${tried} 回中 ${ok} 回成功`, miss.slice(0, 12))
    expect(tried).toBeGreaterThan(150)
    expect(ok / tried).toBeGreaterThan(0.93) // 残りは、物のすき間のようなごく狭い所
  }, 60000)

  it('どこへ入り込んでも、動けなくならない', () => {
    // でたらめに動いたあと、歩く・跳ぶのどれかで必ず抜け出せること
    const stuck: number[][] = []
    for (let seed = 1; seed <= 120; seed++) {
      const r = new Rng((seed + FIRST) * 104729),
        rnd = () => r.next(),
        c = new Cat(town, world.limit),
        s = STARTS[seed % STARTS.length]
      c.place(...s, rnd() * 6.28)
      for (let i = 0; i < 120 * 8; i++) {
        if (i % 70 === 0) {
          c.yaw += (rnd() - 0.5) * 3
          c.pitch = (rnd() - 0.4) * 1.5
        }
        c.step(1 / 120, { ...idle, y: 1, sprint: rnd() < 0.7, jump: i % 50 < 6 })
      }
      const p = c.pos.clone()
      let far = 0
      for (let d = 0; d < 8 && far < 0.4; d++) {
        c.yaw = (d * Math.PI) / 4
        c.pitch = 0.2
        for (let i = 0; i < 120; i++) {
          c.step(1 / 120, { ...idle, y: 1, jump: d > 3 && i % 60 < 6 })
          far = Math.max(far, Math.hypot(c.pos.x - p.x, c.pos.z - p.z))
        }
      }
      if (far < 0.4) stuck.push(p.toArray().map((v) => +v.toFixed(2)))
    }
    if (process.env.CATS) console.log('動けない', JSON.stringify(stuck))
    expect(stuck).toEqual([])
  }, 60000)
})
