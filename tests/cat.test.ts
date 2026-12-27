import type { Tag } from '../src/core/ground'
import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { Cat, type Input } from '../src/core/cat'
import { Collider } from '../src/core/collider'
import { G, arcPoint, ballistic } from '../src/core/leap'
import { block, idle, quad, stageOf, upright } from './fixtures'
import { town, world } from './town'

const DT = 1 / 120
const run = (c: Cat, s: number, inp: Partial<Input>, each?: () => boolean | void) => {
  for (let i = 0; i < s / DT; i++) {
    c.step(DT, { ...idle, ...inp })
    if (each?.()) return true
  }
  return false
}
const everywhere = { x0: -50, x1: 50, z0: -50, z1: 50 }

describe('移動', () => {
  it('歩く・走る・全力疾走で速さが変わる', () => {
    const c = new Cat(stageOf(quad(-50, 50, 0, -50, 50)), everywhere)
    c.place(0, 0, 40, 0)
    run(c, 1, { y: 1 })
    expect(c.speed).toBeCloseTo(2.8, 1)
    run(c, 1.5, { y: 1, sprint: true })
    expect(c.speed).toBeGreaterThan(6.9)
    run(c, 1, {})
    expect(c.speed).toBeLessThan(0.01)
    expect(c.pos.y).toBeCloseTo(0, 3)
  })
  it('止まらず走ると最高速が伸び、止まると戻る', () => {
    const c = new Cat(stageOf(quad(-500, 500, 0, -500, 500)), { x0: -500, x1: 500, z0: -500, z1: 500 })
    c.place(0, 0, 400, 0)
    run(c, 12, { y: 1, sprint: true })
    const f = c.flow
    expect(f).toBeGreaterThan(0.4)
    expect(c.speed).toBeGreaterThan(7.8)
    run(c, 3, {})
    expect(c.flow).toBeLessThan(f * 0.2)
  })
  it('走らなければ高い縁で止まり、全力疾走なら飛び出す', () => {
    const col = stageOf(quad(-2, 2, 3, -2, 2), quad(-50, 50, 0, -50, 50))
    const a = new Cat(col, everywhere)
    a.place(0, 3, 0, 0)
    run(a, 2, { y: 1 })
    expect(a.pos.y).toBeCloseTo(3, 2)
    const b = new Cat(col, everywhere)
    b.place(0, 3, 0, 0)
    run(b, 2, { y: 1, sprint: true })
    expect(b.pos.y).toBeCloseTo(0, 2)
  })
  it('壁に向かって全力で走っても、手前で自分から減速する', () => {
    const wall = upright(-5, -8, 5, -8, 6),
      c = new Cat(stageOf(quad(-50, 50, 0, -50, 50), wall), everywhere),
      hits: number[] = []
    c.place(0, 0, 4, 0)
    let top = 0
    run(c, 3.5, { y: 1, sprint: true }, () => {
      top = Math.max(top, c.speed)
      c.events.forEach((e) => {
        if (e.type === 'bump') hits.push(e.speed)
      })
      c.events.length = 0
    })
    expect(top).toBeGreaterThan(6.9)
    expect(hits).toEqual([])
    expect(c.pos.z).toBeGreaterThan(-8)
    expect(c.pos.z).toBeLessThan(-7.6)
  })
  it('壁を突き抜けない', () => {
    const wall = upright(-5, -3, 5, -3, 6)
    const c = new Cat(stageOf(quad(-50, 50, 0, -50, 50), wall), everywhere)
    c.place(0, 0, 3, 0)
    c.flow = 1
    run(c, 3, { y: 1, sprint: true })
    expect(c.pos.z).toBeGreaterThan(-3)
  })
})

describe('跳躍', () => {
  /** 高さ h の台が、z = -1.2 から奥にある。 */
  const stage = (h: number) => stageOf(quad(-50, 50, 0, -50, 50), quad(-1, 1, h, -3.5, -1.2), upright(-1, -1.2, 1, -1.2, h))
  const jump = (h: number, pitch: number) => {
    const c = new Cat(stage(h), everywhere),
      log: { t: number; y: number; vy: number; mode: string }[] = [],
      ev: string[] = []
    c.place(0, 0, 0, 0)
    c.pitch = pitch
    run(c, 0.1, {})
    const aim = c.aim
    let t = 0
    const rec = () => {
      t += DT
      log.push({ t, y: c.pos.y, vy: c.vel.y, mode: c.mode })
      c.events.forEach((e) => ev.push(e.type + ('part' in e ? e.part : '')))
      c.events.length = 0
    }
    run(c, 0.05, { jump: true }, rec)
    run(c, 1.6, {}, rec)
    return { c, log, ev, aim }
  }
  it('放物線は着地点をちょうど通り、重力は実際の値である', () => {
    const a = new Vector3(0, 0, 0),
      b = new Vector3(2, 0.6, -1),
      l = ballistic(a, b, 0.75)
    expect(arcPoint(a, l.velocity, l.time, new Vector3()).distanceTo(b)).toBeLessThan(1e-9)
    expect(G).toBe(9.81)
  })
  it('低い台へは、溜めて、押し出し、上から足をつく', () => {
    const { c, log, ev, aim } = jump(0.6, 0.05)
    expect(aim?.kind).toBe('land')
    expect(c.pos.y).toBeCloseTo(0.6, 2)
    const order = log.map((l) => l.mode).filter((m, i, a) => m !== a[i - 1])
    expect(order.join(' ')).toMatch(/gather push air ground/)
    // 前足が先、後ろ足があと
    expect(ev.indexOf('landfore')).toBeLessThan(ev.indexOf('landhind'))
    // 空中では、本物の重力で落ちている
    const air = log.filter((l) => l.mode === 'air'),
      g = (air[3].vy - air[air.length - 3].vy) / (air[air.length - 3].t - air[3].t)
    expect(g).toBeCloseTo(9.81, 1)
  })
  it('高い塀へは、縁に前足をかけて体を引き上げる', () => {
    const { c, log, ev, aim } = jump(1.65, 0.75)
    expect(aim?.kind).toBe('grab')
    expect(c.pos.y).toBeCloseTo(1.65, 2)
    expect(ev).toContain('grab')
    const air = log.filter((l) => l.mode === 'air').at(-1)!
    expect(air.y).toBeLessThan(1.65 - 0.25) // 塀より高くは飛ばない
    // 高さが途切れずにつながっている（瞬間移動しない）
    log.forEach((l, i) => {
      if (i) expect(Math.abs(l.y - log[i - 1].y)).toBeLessThan(0.065)
    })
  })
  it.each([
    { side: '左', z: 7, yaw: Math.PI, flow: 0 },
    { side: '右', z: 18, yaw: 0, flow: 1 },
  ])('西の路地を全力で走りながら少し上を見ると、$side の塀に跳んでそのまま走れる', ({ z, yaw, flow }) => {
    const c = new Cat(town, world.limit),
      sprint = { y: 1, sprint: true }
    c.place(-18.42, 0.1, z, yaw)
    c.flow = flow
    c.pitch = 0.13
    run(c, 0.8, sprint, () => {
      // 塀の下に猫穴があっても、走っている途中で印が消えない。
      if (c.speed > 5.4) expect(c.goal?.target.y).toBeCloseTo(1.855)
    })
    expect(c.speed).toBeGreaterThan(flow ? 9 : 6.9)
    const target = c.goal!.target
    expect(target.x).toBeCloseTo(-18, 1)
    expect((c.pos.z - target.z) * Math.cos(yaw)).toBeGreaterThan(3)
    run(c, 0.05, { ...sprint, jump: true })
    expect(c.mode).toBe('gather')
    expect(c.leap?.kind).toBe('grab')
    run(c, 1.5, sprint)
    expect(c.mode).toBe('ground')
    expect(c.pos.x).toBeCloseTo(-18, 1)
    expect(c.pos.y).toBeCloseTo(1.855)
    expect((target.z - c.pos.z) * Math.cos(yaw)).toBeGreaterThan(1)
  })
  it('歩いているときや正面を向いたままのダッシュでは横の塀を狙わず、高すぎる塀にも印を出さない', () => {
    const aim = (height: number, sprint: boolean, pitch: number) => {
      const c = new Cat(stageOf(quad(-10, 10, 0, -15, 15), block(0.5, 0.65, height, -12, 12)), everywhere)
      c.place(0, 0, 4, 0)
      c.pitch = pitch
      run(c, 0.8, { y: 1, sprint })
      return c.goal
    }
    expect(aim(1.8, true, 0.13)?.kind).toBe('grab')
    expect(aim(1.8, false, 0.13)).toBeNull()
    expect(aim(1.8, true, 0)).toBeNull()
    expect(aim(2.6, true, 0.13)).toBeNull()
  })
  it('公園の上段の土管をのぞいて跳べば、入口の内側に着地して奥まで走れる', () => {
    const c = new Cat(town, world.limit)
    c.place(8.43, 0.1, -12.82, -Math.atan(0.35))
    c.pitch = 0.5
    run(c, 0.05, { jump: true })
    run(c, 1.5, {})
    expect(c.pos.y).toBeCloseTo(1.09, 2)
    run(c, 0.5, { y: 1, sprint: true })
    expect(c.pos.z).toBeLessThan(-16.5)
    expect(c.pos.y).toBeCloseTo(1.09, 2)
  })
  it('遠い跳び先へは、近づいてから跳ぶ。途中で後ろへ動かせば、やめる', () => {
    const stage = stageOf(quad(-20, 20, 0, -20, 20), block(-3, 3, 0.6, -4, -1)),
      far = () => {
        const c = new Cat(stage, everywhere)
        c.place(0, 0.1, 1.7, 0)
        c.pitch = 0.03
        run(c, 0.2, {})
        expect(c.goal).not.toBeNull()
        expect(c.pos.z - c.goal!.target.z).toBeGreaterThan(2.4)
        run(c, 0.05, { jump: true })
        return c
      }
    const c = far()
    let off = -9
    run(c, 3, {}, () => {
      if (off < -5 && c.mode === 'push') off = c.pos.z
      return off > -5 && c.mode === 'ground'
    })
    // 台の縁（z = -1）の 1.2 m 手前より近くで踏み切り、上に乗る
    expect(off).toBeGreaterThan(-0.8)
    expect(off).toBeLessThan(0.2)
    expect(c.pos.y).toBeCloseTo(0.6, 1)
    const back = far()
    run(back, 0.3, {})
    run(back, 2, { y: -1 })
    expect(back.pos.y).toBeCloseTo(0, 1)
    expect(back.pos.z).toBeGreaterThan(1.7)
  })
  it('高すぎる塀には跳べない', () => {
    expect(jump(2.6, 0.95).aim).toBeNull()
  })
  it('走っていると遠くまで届く', () => {
    const gap = stageOf(quad(-1, 1, 3, 0, 12), quad(-1, 1, 3, -8, -3.6), quad(-50, 50, 0, -50, 50)),
      still = new Cat(gap, everywhere),
      fast = new Cat(gap, everywhere)
    still.place(0, 3, 0.2, 0)
    still.pitch = -0.06
    run(still, 0.2, {})
    expect(still.aim === null || still.aim.target.y < 2.9).toBe(true)
    fast.place(0, 3, 9, 0)
    fast.pitch = -0.06
    run(fast, 5, { y: 1, sprint: true }, () => fast.pos.z < 0.75)
    run(fast, 0.95, { y: 1, sprint: true, jump: true })
    expect(fast.pos.y).toBeCloseTo(3, 1)
    expect(fast.pos.z).toBeLessThan(-3.6)
  })
})

describe('木登り', () => {
  /** 一辺 0.4 m、高さ h の柱と、その上の足場。 */
  const trunk = (h: number, tag: Tag) => {
    const s = 0.2,
      z0 = -1.4,
      z1 = z0 - 0.4
    const q = [
      quad(-20, 20, 0, -20, 20),
      upright(-s, z0, s, z0, h),
      upright(s, z0, s, z1, h),
      upright(s, z1, -s, z1, h),
      upright(-s, z1, -s, z0, h),
      quad(-s, s, h, z1, z0),
    ]
    const p = new Float32Array(q.flat()),
      ids = new Uint8Array(p.length / 9).fill(1)
    ids[0] = ids[1] = 0
    return new Collider(p, ids, ['grass', tag])
  }
  const climber = (h = 3) => {
    const c = new Cat(trunk(h, 'bark'), everywhere)
    c.place(0, 0, -0.6, 0)
    return c
  }
  it('幹へ歩いていくだけで爪をかけ、跳ばずに登って、上に乗れる', () => {
    const c = climber(),
      ev: string[] = [],
      ys: number[] = []
    run(c, 9, { y: 1 }, () => {
      c.events.forEach((e) => ev.push(e.type))
      c.events.length = 0
      ys.push(c.pos.y)
      return c.mode === 'ground' && c.pos.y > 2.9
    })
    expect(c.pos.y).toBeCloseTo(3, 1)
    expect(ev).not.toContain('leap')
    expect(ev.filter((e) => e === 'climb').length).toBeGreaterThan(9) // 左右の足をかけ替えた回数
    const T = ys.length * DT
    expect(T).toBeGreaterThan(3)
    expect(T).toBeLessThan(7)
    // 一定の速さで滑り上がるのではなく、引くたびに速く、かけ替えるときに緩む
    const v = ys
      .slice(1)
      .map((y, i) => (y - ys[i]) / DT)
      .slice(Math.floor(ys.length * 0.3), Math.floor(ys.length * 0.7))
    expect(Math.max(...v)).toBeGreaterThan(Math.min(...v) * 1.8)
  })
  it('手を止めればその場にとまり、後ろで下りられる', () => {
    const c = climber()
    run(c, 3, { y: 1 })
    const y = c.pos.y
    expect(y).toBeGreaterThan(0.8)
    expect(c.mode).toBe('climb')
    run(c, 1, {})
    const held = c.pos.y
    run(c, 1, {})
    expect(c.pos.y).toBeCloseTo(held, 3)
    run(c, 8, { y: -1 }, () => c.mode === 'ground')
    expect(c.mode).toBe('ground')
    expect(c.pos.y).toBeCloseTo(0, 2)
  })
  it('幹のまわりを横へ回れる', () => {
    const c = climber()
    run(c, 2.5, { y: 1 })
    const a0 = Math.atan2(c.pos.x, c.pos.z + 1.6)
    run(c, 3.5, { x: 1 })
    expect(c.mode).toBe('climb')
    expect(Math.abs(Math.atan2(c.pos.x, c.pos.z + 1.6) - a0)).toBeGreaterThan(1.2)
  })
  it('跳ぶボタンで幹から離れる', () => {
    const c = climber()
    run(c, 2.5, { y: 1 })
    run(c, 0.1, { jump: true })
    run(c, 1.5, {})
    expect(c.mode).toBe('ground')
    expect(c.pos.y).toBeCloseTo(0, 2)
  })
  it('つるつるの柱は、勢いの分しか登れない', () => {
    const c = new Cat(trunk(3, 'metal'), everywhere)
    c.place(0, 0, 0, 0)
    let top = 0
    run(c, 4, { y: 1, jump: true }, () => {
      top = Math.max(top, c.pos.y)
    })
    expect(top).toBeLessThan(1.6)
  })
})

describe('町', () => {
  it('塀や家の壁に全力で何度ぶつかっても、向こう側へ抜けない', () => {
    // 路地に面した塀ぞいに、角度を変えて体当たりする。塀の外（庭側）に出るなら、必ず上を越えていること
    for (let y = -8; y < 5.5; y += 0.45)
      for (const yaw of [0.5, 1.0, 1.5708, 2.2]) {
        if (y > -1.7 && y < 0.5) continue
        const c = new Cat(town, world.limit)
        c.place(-0.6, 0.2, -y, yaw)
        c.flow = 1
        let top = 0
        run(c, 0.8, { y: 1, sprint: true }, () => {
          top = Math.max(top, c.pos.y)
          return Math.abs(c.pos.z + y) > 0.9
        })
        if (c.pos.x < -1.5) expect(top).toBeGreaterThan(1.5)
      }
  })
  it('路地を南から北まで、止まらずに走り抜けられる', () => {
    const c = new Cat(town, world.limit)
    c.place(0, 0.2, 20, 0)
    const ok = run(c, 12, { y: 1, sprint: true }, () => c.pos.z < -20.5)
    expect(ok).toBe(true)
    expect(c.pos.y).toBeLessThan(0.1)
  })
  it('路地のどこに立っても、町の下へ落ちない', () => {
    // 側溝のふたの上なども含めて、細かい格子で足場を確かめる
    for (let x = -1.45; x <= 1.45; x += 0.1)
      for (let y = -21.5; y < 21; y += 0.7) {
        const c = new Cat(town, world.limit)
        c.place(x, 0.25, -y, 0)
        let low = 0
        run(c, 0.35, {}, () => {
          low = Math.min(low, c.pos.y)
        })
        expect(low, `x=${x.toFixed(2)} y=${y.toFixed(1)}`).toBeGreaterThan(-0.08)
      }
  }, 30000)
  it('瓦屋根の棟や低い段は、跳ばずに歩くだけでよじ登れる', () => {
    const down = new Vector3(0, -1, 0)
    let tries = 0,
      over = 0
    for (let x = -32; x <= 32; x += 1.7)
      for (let z = -44; z <= 42; z += 1.3) {
        const h = town.raycast(new Vector3(x, 14, z), down, 12)
        if (!h || h.point.y < 2.4 || h.normal.y < 0.6 || h.tag !== 'tile') continue
        for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
          // 1 m 先までに、棟の高さの段があるか
          let last = h.point.y,
            rise = 0
          for (let d = 0.05; d < 1 && !rise; d += 0.03) {
            const g = town.raycast(new Vector3(x - Math.sin(yaw) * d, last + 1.2, z - Math.cos(yaw) * d), down, 2)
            if (!g) break
            if (g.point.y - last > 0.12) rise = g.point.y - last
            else last = g.point.y
          }
          if (!rise || rise > 0.4) continue
          tries++
          const c = new Cat(town, world.limit)
          c.place(x, h.point.y + 0.05, z, yaw)
          if (run(c, 1.8, { y: 1 }, () => c.grounded && c.mode === 'ground' && c.pos.y > last + rise - 0.06)) over++
        }
      }
    expect(tries).toBeGreaterThan(80)
    expect(over / tries).toBeGreaterThan(0.95)
  }, 60000)
  it('塀の上に乗って歩ける', () => {
    const c = new Cat(town, world.limit)
    c.place(-1.42, 1.9, 7.5, 0)
    expect(c.pos.y).toBeCloseTo(1.655, 1)
    run(c, 2, { y: 1, sneak: true })
    expect(c.pos.y).toBeCloseTo(1.655, 1)
    expect(c.pos.z).toBeLessThan(6.4)
  })
})
