import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import type { Tag } from '../src/core/ground'
import { VOICES } from '../src/play/noises'
import { Stir } from '../src/play/stir'
import { contact, FEEL, Hanging } from '../src/play/touch'
import { town, world } from './town'

const REACH = 0.36
const down = new Vector3(0, -1, 0)

describe('どこを叩いても手応えがある', () => {
  it('町にあるすべての種類の面に、音がある。軽い面には、ほこりかかけらもある', () => {
    for (const tag of world.tags as Tag[]) {
      const f = FEEL[tag]
      expect(f, tag).toBeDefined()
      expect(['leaves', 'cloth'].includes(f.sound) || f.sound in VOICES, `${tag} の音 ${f.sound}`).toBe(true)
      expect(f.loud).toBeGreaterThan(0)
      if (!['metal', 'glass'].includes(tag)) expect(f.dust ?? f.chips, tag).toBeDefined()
    }
  })

  it('町じゅうの、猫が立てる所から前足を出すと、触れた面が必ず返る', () => {
    const found = new Map<string, number>()
    let seed = 11,
      stood = 0,
      missed = 0
    const R = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    for (let i = 0; i < 24000; i++) {
      const f = town.raycast(new Vector3(-28 + 62 * R(), [1.2, 4.4, 7.5][i % 3], -32 + 64 * R()), down, 8)
      if (!f || f.normal.y < 0.6) continue
      const at = f.point.clone().setY(f.point.y + 0.17),
        a = R() * Math.PI * 2,
        dir = new Vector3(Math.sin(a), [-0.55, 0, 0.5][Math.floor(3 * R())], Math.cos(a)).normalize()
      if ((town.nearest(at, 0.12)?.distance ?? 1) < 0.12) continue
      stood++
      const c = contact(town, at, dir, REACH + 0.07),
        wall = town.raycast(at, dir, REACH)
      if (c) found.set(c.tag, (found.get(c.tag) ?? 0) + 1)
      if (wall && !c) missed++
      if (!c) continue
      expect(c.normal.length()).toBeCloseTo(1, 2)
      expect(c.point.distanceTo(at)).toBeLessThan(REACH + 0.2)
    }
    expect(stood).toBeGreaterThan(18000)
    expect(missed).toBe(0)
    // 猫の届く所にあるおもな面を、ひととおり引き当てている
    for (const tag of ['concrete', 'soil', 'asphalt', 'wood', 'tile', 'tin', 'metal', 'glass'])
      expect(found.get(tag) ?? 0, tag).toBeGreaterThan(0)
  })

  it('当たり判定のない草とのぼりにも触れる。タンポポは綿毛が飛ぶ', () => {
    const h = new Hanging(world),
      try_ = (name: string) => {
        const p = world.props.find((q: { n: string }) => q.n === name),
          at = new Vector3(p.p[0], p.p[1] + 0.17, p.p[2] + 0.3)
        return h.find(at, new Vector3(0, -0.45, -1).normalize(), REACH)
      }
    for (const n of ['weed_a', 'fern_a', 'shrub1_a', 'nettle_a']) expect(try_(n)?.tag, n).toBe('plant')
    expect(try_('dandelion_a')?.fluff).toBe(true)
    const flag = world.loose.drape.find((d: { size: number[] }) => d.size[1] > 1.5),
      mid = new Vector3(...(flag.p as [number, number, number])).addScaledVector(new Vector3(...(flag.d as [number, number, number])), 0.2)
    const side = new Vector3(-flag.d[2], 0, flag.d[0])
    mid.y -= 1.5
    expect(h.find(mid.clone().addScaledVector(side, 0.25), side.clone().negate(), REACH)?.sways).toBeGreaterThan(0)
  })

  it('揺れはしばらくでおさまり、おさまれば計算の印も消える', () => {
    const vec = () => ({ x: 0, y: 0, z: 0, w: 0, set(x: number, y: number, z: number, w: number) { Object.assign(this, { x, y, z, w }) } }), // prettier-ignore
      S = { stirs: { at: [vec(), vec(), vec()], by: [vec(), vec(), vec()] }, stirred: { value: 0 } },
      s = new Stir(S as never)
    s.update(0.1)
    expect(S.stirred.value).toBe(0)
    for (let i = 0; i < 5; i++) s.add(new Vector3(i, 0, 0), new Vector3(1, 0, 0), 0.3, 1)
    s.update(0.08)
    expect(S.stirred.value).toBe(1)
    expect(Math.max(...S.stirs.by.map((b) => Math.abs(b.x)))).toBeGreaterThan(0.6)
    for (let t = 0; t < 4; t += 0.05) s.update(0.05)
    expect(S.stirred.value).toBe(0)
    expect(S.stirs.by.every((b) => b.x === 0)).toBe(true)
  })
})
