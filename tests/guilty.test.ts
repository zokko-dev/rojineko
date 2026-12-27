import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { Rng } from '../src/core/rng'
import { Body, Physics, type Shape, type Stuff } from '../src/play/body'
import { Dig, ROOM } from '../src/play/dig'
import { Feet, type Under } from '../src/play/feet'
import { Furrows, type RakeDef } from '../src/play/furrows'
import { Hush, loudness, type DoorDef, type Indoor } from '../src/play/hush'
import { pack, unpack, type Kept } from '../src/play/keep'
import { EDGE, Nudge, margin } from '../src/play/nudge'
import { HOLD, Press, type Act } from '../src/play/press'
import { block, quad, stageOf } from './fixtures'

const DT = 1 / 60

describe('前足のボタン', () => {
  /** held 秒だけ押したときに起きたことと、その時刻。 */
  const press = (held: number): [Act, number][] => {
    const p = new Press(),
      out: [Act, number][] = []
    for (let i = 0; i < 90; i++) {
      const a = p.update(DT, i * DT < held)
      if (a) out.push([a, i * DT])
    }
    return out
  }
  it('押した瞬間に前足が上がり、早く離せば、すぐにはたく', () => {
    const [raise, strike, ...rest] = press(0.08)
    expect(raise).toEqual(['raise', 0])
    expect(strike[0]).toBe('strike')
    expect(strike[1]).toBeLessThan(0.08 + 2 * DT)
    expect(rest).toEqual([])
  })
  it('押し続けると、はたかずに、そっと押す。離すとやめる', () => {
    const acts = press(1)
    expect(acts.map(([a]) => a)).toEqual(['raise', 'press', 'leave'])
    expect(acts[1][1]).toBeGreaterThanOrEqual(HOLD)
    expect(acts[1][1]).toBeLessThan(HOLD + 2 * DT)
  })
  it('1 コマだけ押しても、取りこぼさない', () => {
    expect(press(DT / 2).map(([a]) => a)).toEqual(['raise', 'strike'])
  })
})

const HIGH = 0.43,
  h = 0.102
const vase: Shape = {
    kind: 'cone',
    r0: 0.04,
    r1: 0.045,
    h,
    rings: [
      [0.0335, -h],
      [0.0545, 0.114 - h],
      [0.0278, h],
    ],
  },
  glaze: Stuff = { mass: 0.62, friction: 0.4, bounce: 0.05, roll: 1.3, tag: 'vase', lift: 0 }
const pot: Shape = { kind: 'cone', r0: 0.057, r1: 0.084, h: 0.078 },
  clay: Stuff = { mass: 1.15, friction: 0.62, bounce: 0.06, roll: 1.6, tag: 'pot', lift: 0 }
const can: Shape = { kind: 'cone', r0: 0.0265, r1: 0.0265, h: 0.052 },
  tin: Stuff = { mass: 0.034, friction: 0.38, bounce: 0.34, roll: 0.45, tag: 'can' }

describe('そっと押す', () => {
  /** 高さ 43 cm の台の、縁から 14 cm の所に物を置き、猫が台の内側から押す。until は押すのをやめる条件。 */
  const scene = (s: Shape, m: Stuff, seconds: number, until?: (n: Nudge) => boolean) => {
    const col = stageOf(quad(-30, 30, 0, -30, 30), block(-3, 0, HIGH, -5, 5)),
      w = new Physics(col),
      b = w.add(new Body(s, m)),
      rng = new Rng(7),
      n = new Nudge(w, col, () => rng.next()),
      log: { t: number; x: number; y: number; left: number; tilt: number }[] = []
    w.rest(b, new Vector3(-0.14, 0.7, 0), 0)
    const cat = new Vector3(-0.14 - 0.24 - b.reach * 0.5, HIGH, 0),
      look = new Vector3(1, -0.6, 0).normalize()
    n.begin(cat, cat.clone().add(new Vector3(0.05, 0.25, 0)), look, 0)
    const found = n.body === b
    let done = false
    for (let t = 0; t < seconds; t += DT) {
      if (n.strain) cat.x += 0.09 * DT
      if (!done && until?.(n)) {
        done = true
        n.end()
      }
      const p = n.update(DT, cat, look, 0)
      w.step(DT, p ? [p] : [])
      n.after(DT)
      log.push({
        t,
        x: b.pos.x,
        y: b.pos.y,
        left: margin(col, b, new Vector3(1, 0, 0)),
        tilt: 1 - new Vector3(0, 1, 0).applyQuaternion(b.rot).y,
      })
    }
    return { b, log, found }
  }
  it.each([
    ['花瓶', vase, glaze],
    ['鉢', pot, clay],
    ['缶', can, tin],
    ['口の広い素焼きの鉢', { kind: 'cone', r0: 0.074, r1: 0.127, h: 0.104 } as Shape, { ...clay, mass: 1.83 }],
  ] as const)('%s は、立ったまま縁までずれ、縁を越えてから落ちる', (_, s, m) => {
    const { log, found } = scene(s, m, 9),
      fell = log.find((q) => q.y < HIGH - 0.05)!,
      before = log.filter((q) => q.t < fell.t - 0.8)
    expect(found).toBe(true)
    expect(fell).toBeDefined()
    // ためる時間がある。けれど、待たせすぎない
    expect(fell.t).toBeGreaterThan(2)
    expect(fell.t).toBeLessThan(7.5)
    for (const q of before) expect(q.tilt).toBeLessThan(0.012)
    // 後ろへ戻らず、少しずつ進む
    for (let i = 1; i < before.length; i++) expect(before[i].x - before[i - 1].x).toBeLessThan(0.006)
  })
  it('縁の手前で離すと、ぐらついていても、落ちずに止まる', () => {
    for (const [s, m] of [
      [vase, glaze],
      [pot, clay],
    ] as const) {
      const { b, log } = scene(s, m, 8, (n) => n.left < EDGE - 0.008)
      expect(b.pos.y).toBeGreaterThan(HIGH)
      expect(b.asleep).toBe(true)
      expect(log[log.length - 1].left).toBeLessThan(EDGE)
      expect(log[log.length - 1].left).toBeGreaterThan(0)
    }
  })
  it('重い物は動かない', () => {
    const big: Shape = { kind: 'cone', r0: 0.13, r1: 0.23, h: 0.17 },
      { b } = scene(big, { ...clay, mass: 13 }, 4)
    expect(Math.abs(b.pos.x + 0.14)).toBeLessThan(0.01)
  })
  it('何もない所では、少し出して引っ込める', () => {
    const col = stageOf(quad(-30, 30, 0, -30, 30)),
      n = new Nudge(new Physics(col), col, () => 0.5),
      cat = new Vector3(),
      look = new Vector3(0, -0.4, -1).normalize()
    let far = 0
    n.begin(cat, new Vector3(0, 0.25, -0.05), look, 0)
    for (let t = 0; t < 1; t += DT) {
      expect(n.update(DT, cat, look, 0)).toBeNull()
      if (n.out) far = Math.max(far, -n.tip.z)
    }
    expect(far).toBeGreaterThan(0.15)
    expect(n.out).toBe(false)
  })
})

describe('コンクリートの足あとの保存', () => {
  const list: Kept[] = Array.from({ length: 12 }, (_, i) => ({ x: i * 0.05 - 0.3, z: 0.1, yaw: i * 0.4 - 2, deep: 0.8 })),
    half: [number, number] = [0.9, 0.8]
  it('書いて読むと、1 mm・1 度より細かい違いしか出ない', () => {
    const back = unpack(pack(list), 100, half)
    expect(back).toHaveLength(list.length)
    back.forEach((k, i) => {
      expect(k.x).toBeCloseTo(list[i].x, 2)
      expect(k.z).toBeCloseTo(list[i].z, 2)
      expect(Math.abs(k.yaw - list[i].yaw)).toBeLessThan(0.01)
      expect(k.deep).toBeCloseTo(0.8, 2)
    })
  })
  it('上限を超えたら、新しい方を残す', () => {
    const back = unpack(pack(list), 5, half)
    expect(back).toHaveLength(5)
    expect(back[4].x).toBeCloseTo(list[11].x, 2)
  })
  it('壊れた値や、古い形でも落ちない', () => {
    for (const bad of [
      null,
      '',
      '{',
      'null',
      '3',
      '[]',
      '"a"',
      '{"v":0,"p":[1,2,3,4]}',
      '{"v":1}',
      '{"v":1,"p":"x"}',
      '{"v":1,"p":[1,2,3]}',
    ])
      expect(unpack(bad, 100, half)).toEqual([])
    // 数でない物、区画の外の物だけを捨てる
    expect(unpack('{"v":1,"p":[100,100,0,80,"a",0,0,50,null,0,0,50,9000,0,0,50,-100,50,90,500]}', 100, half)).toEqual([
      { x: 0.1, z: 0.1, yaw: 0, deep: 0.8 },
      { x: -0.1, z: 0.05, yaw: Math.PI / 2, deep: 1 },
    ])
  })
  it('280 個でも、6 KB に収まる', () => {
    const many: Kept[] = Array.from({ length: 280 }, (_, i) => ({
      x: -0.899 + (i % 20) * 0.09,
      z: -0.79 + (i % 14) * 0.11,
      yaw: -3.1,
      deep: 0.86,
    }))
    expect(pack(many).length).toBeLessThan(6000)
  })
})

describe('やった後の静けさ', () => {
  const door: DoorDef = { at: [0, 1, 0], in: [-1, 0] },
    near = new Vector3(2, 0, 1),
    lucky = () => 0
  /** seconds だけ進めて、家の中の音を時刻つきで集める。 */
  const pass = (h: Hush, seconds: number, speed = 0) => {
    const out: (Indoor & { t: number })[] = []
    for (let t = 0; t < seconds; t += DT) {
      h.update(DT, speed)
      out.push(...h.stirs.map((s) => ({ ...s, t })))
    }
    return out
  }
  it('大きな音で鳥の声がすぐに止み、家から遠ければ、数秒で戻り始める', () => {
    const h = new Hush([door], lucky)
    h.loud(new Vector3(40, 0, 0), 1)
    expect(pass(h, 0.5)).toEqual([])
    expect(h.level).toBeGreaterThan(0.95)
    pass(h, 1)
    expect(h.level).toBeGreaterThan(0.9)
    expect(pass(h, 12)).toEqual([])
    expect(h.level).toBeLessThan(0.05)
  })
  it('小さい音では、何も起きない', () => {
    const h = new Hush([door], lucky)
    h.loud(near, loudness('can', 1.5))
    h.loud(near, loudness('leaf', 9))
    expect(pass(h, 5)).toEqual([])
    expect(h.level).toBe(0)
  })
  it('家の近くでは、足音が近づき、戸が開いて止まり、じっとしていれば閉まって遠ざかる', () => {
    const h = new Hush([door], lucky)
    h.loud(near, 1)
    const s = pass(h, 40),
      kinds = s.map((q) => q.type).join(' ')
    expect(kinds).toMatch(/^(step )+open shut( step)+$/)
    const open = s.findIndex((q) => q.type === 'open'),
      far = s.flatMap((q) => (q.type === 'step' ? [q.far] : []))
    // 先に静けさがある
    expect(s[0].t).toBeGreaterThan(1)
    for (let i = 1; i < open; i++) expect(far[i]).toBeLessThan(far[i - 1])
    for (let i = open + 1; i < far.length; i++) expect(far[i]).toBeGreaterThan(far[i - 1])
    expect(s[open + 1].t - s[open].t).toBeGreaterThan(3.5)
    expect(h.scene).toBe('none')
    expect(h.level).toBeLessThan(0.2)
  })
  it('見られている間に走り回ると、戸はなかなか閉まらない', () => {
    const stay = (speed: number) => {
      const h = new Hush([door], lucky)
      h.loud(near, 1)
      const s = pass(h, 60, speed)
      return s.find((q) => q.type === 'shut')!.t - s.find((q) => q.type === 'open')!.t
    }
    expect(stay(3)).toBeGreaterThan(stay(0) + 3)
    expect(stay(3)).toBeLessThan(15)
  })
  it('続けていると慣れて起きなくなり、しばらくたつと、また起きる', () => {
    const count = (gap: number) => {
      const rng = new Rng(3),
        h = new Hush([door], () => rng.next())
      let n = 0
      for (let i = 0; i < 30; i++) {
        h.loud(near, 1)
        n += pass(h, gap).filter((q) => q.type === 'open').length
      }
      return n
    }
    expect(count(20)).toBeLessThan(10)
    expect(count(20)).toBeGreaterThan(0)
    expect(count(400)).toBeGreaterThan(22)
  })
})

describe('足の裏の汚れ', () => {
  /** 硬い道を歩いて、跡が付かなくなるまでの歩数と、濃さの並び。 */
  const trail = (f: Feet, under: Under = 'hard') => {
    const out: number[] = []
    for (let i = 0; i < 80; i++) {
      const left = f.step(under)
      if (left) out.push(left.amount)
    }
    return out
  }
  it('ペンキは、踏んでから 20〜30 歩で、だんだん薄れて消える', () => {
    const f = new Feet()
    f.step('paint')
    const t = trail(f)
    expect(t[0]).toBe(1)
    expect(t.length).toBeGreaterThanOrEqual(20)
    expect(t.length).toBeLessThanOrEqual(30)
    for (let i = 1; i < t.length; i++) expect(t[i]).toBeLessThan(t[i - 1])
  })
  it('泥は、土を歩いた分だけ付き、十数歩で落ちる。ペンキより早い', () => {
    const f = new Feet()
    f.step('earth')
    const one = trail(f)
    for (let i = 0; i < 12; i++) expect(f.step('earth')).toBeNull()
    const many = trail(f)
    expect(many.length).toBeGreaterThan(one.length)
    expect(many.length).toBeGreaterThanOrEqual(6)
    expect(many.length).toBeLessThanOrEqual(14)
    expect(Math.max(...many)).toBeLessThan(1)
  })
  it('草の上には跡が見えず、そこを歩く間もペンキは落ちる', () => {
    const f = new Feet()
    f.step('paint')
    for (let i = 0; i < 8; i++) expect(f.step('lawn')).toBeNull()
    expect(trail(f).length).toBeLessThan(18)
  })
})

describe('掃き清めた砂利', () => {
  const def: RakeDef = { rect: [0, 3, 0, 2], y: 0, stones: [] }
  /** 区画を東へまっすぐ横切ったときの、乱れた升目の割合。 */
  const cross = (speed: number) => {
    const f = new Furrows(def)
    let kicks = 0
    for (let x = 0.1; x < 2.9; x += speed / 60) if ((f.pass(x, 1, -Math.PI / 2, speed)?.run ?? 0) > 0.5) kicks++
    let n = 0
    for (let i = 0; i < f.data.length; i += 2) if (f.data[i] < 128) n++
    return { f, kicks, share: n / (f.cols * f.rows) }
  }
  it('歩くと通った所だけ筋が消え、走ると、もっと広く崩れて砂利が飛ぶ', () => {
    const walk = cross(1.1),
      run = cross(7)
    expect(walk.f.order(1.5, 1)).toBeLessThan(0.3)
    expect(walk.f.order(1.5, 0.6)).toBe(1)
    expect(walk.kicks).toBe(0)
    expect(run.kicks).toBeGreaterThan(5)
    expect(run.share).toBeGreaterThan(walk.share * 1.5)
    expect(run.share).toBeLessThan(0.35)
  })
  it('止まっている間は乱れず、離れた所へ移っても、途中は踏まない', () => {
    const f = new Furrows(def)
    for (let i = 0; i < 100; i++) f.pass(1, 1, 0, 0)
    f.pass(2.5, 1, 0, 1)
    expect(f.messy).toBe(false)
  })
  it('掃き直すと、すっかり元どおりになる', () => {
    const { f } = cross(7)
    expect(f.messy).toBe(true)
    f.sweep()
    expect(f.messy).toBe(false)
    expect(f.data).toEqual(new Furrows(def).data)
  })
})

describe('土を掘る', () => {
  const up = new Vector3(0, 1, 0),
    cat = new Vector3(),
    /** seconds だけ掘り、かいた回数と、使った足の並びを返す。 */
    run = (d: Dig, seconds: number) => {
      const legs: number[] = []
      for (let t = 0; t < seconds; t += DT) if (d.update(DT, cat, 0)) legs.push(d.leg)
      return legs
    },
    dig = () => new Dig(() => 0.5)
  it('左右の足で交互にかき、だんだん深くなって、底で止まる', () => {
    const d = dig()
    d.begin(new Vector3(0, 0, -0.17), up, 0)
    const one = run(d, 1)
    expect(one.length).toBeGreaterThanOrEqual(3)
    for (let i = 1; i < one.length; i++) expect(one[i]).toBe(1 - one[i - 1])
    const after = d.holes[0].depth
    expect(after).toBeGreaterThan(0.2)
    run(d, 8)
    expect(d.holes[0].depth).toBeGreaterThan(after)
    expect(d.holes[0].depth).toBeLessThanOrEqual(1)
  })
  it('前足は、体の前で、届く所だけを動く', () => {
    const d = dig()
    d.begin(new Vector3(0, 0, -0.17), up, 0)
    for (let t = 0; t < 1.5; t += DT) {
      d.update(DT, cat, 0)
      expect(-d.paw.z).toBeGreaterThan(0.05)
      expect(-d.paw.z).toBeLessThan(0.24)
      expect(Math.abs(d.paw.y)).toBeLessThan(0.06)
    }
  })
  it('同じ所は続きを掘り、離れた所は新しい穴になる。数には上限がある', () => {
    const d = dig()
    d.begin(new Vector3(0, 0, 0), up, 0)
    d.end()
    expect(d.update(DT, cat, 0)).toBe(false)
    d.begin(new Vector3(0.05, 0, 0), up, 0)
    expect(d.holes).toHaveLength(1)
    for (let i = 1; i < 30; i++) d.begin(new Vector3(i, 0, 0), up, 0)
    expect(d.holes.length).toBeLessThanOrEqual(ROOM + 1)
    expect(d.holes.at(-1)!.at.x).toBe(29)
  })
  it('上限を超えると、いちばん遠い穴が、掘るうちに少しずつ埋まる。掘り直せば残る', () => {
    const d = dig(),
      at = (x: number) => new Vector3(x, 0, 0)
    for (let i = 0; i < ROOM; i++) {
      d.begin(at(i), up, 0)
      d.hole!.depth = 1
    }
    d.begin(at(ROOM), up, 0)
    run(d, 0.6)
    const far = d.holes[0]
    expect(far.at.x).toBe(0)
    expect(far.depth).toBeGreaterThan(0)
    expect(far.depth).toBeLessThan(1)
    run(d, 2)
    expect(d.holes).toHaveLength(ROOM)
    expect(d.holes).not.toContain(far)
    // 埋まり始めた穴を掘り直し、また新しい穴を掘っても、数はあふれない
    d.begin(at(20), up, 0)
    run(d, 0.3)
    d.begin(at(1), up, 0)
    run(d, 2)
    expect(d.holes.some((h) => h.at.x === 1)).toBe(true)
    for (let i = 30; i < 36; i++) d.begin(at(i), up, 0)
    expect(d.holes.length).toBeLessThanOrEqual(ROOM + 1)
  })
  it('離れて時間がたつと、埋め戻される', () => {
    const d = dig()
    d.begin(new Vector3(), up, 0)
    d.end()
    expect(d.heal(() => false)).toBe(false)
    expect(d.heal(() => true)).toBe(true)
    expect(d.holes).toEqual([])
  })
})
