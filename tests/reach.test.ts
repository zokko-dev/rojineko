import { Vector3 } from 'three'
import { expect, it } from 'vitest'
import { reachable, spots } from './reach'
import { town, world } from './town'

interface Roof {
  name: string
  x0: number
  x1: number
  z0: number
  z1: number
  y: number
}

// 歩きながらの、少し控えめな脚力。走ればもっと跳べる
const LIMITS = { speed: 1.5, power: 6.1 }

const all = spots(),
  seen = reachable(all, new Vector3(0, 0, 0), LIMITS)

it('地面から、町じゅうの家と神社の大屋根へ跳び移って行ける', () => {
  const poor: string[] = []
  console.log('立てる場所', all.length, '行ける', seen.size)
  for (const r of world.roofs as Roof[]) {
    const s = all
        .map((v, i) => [v, i] as const)
        .filter(
          ([v]) =>
            v.p.x > r.x0 &&
            v.p.x < r.x1 &&
            v.p.z > r.z0 &&
            v.p.z < r.z1 &&
            v.p.y > r.y - 0.05 &&
            ['tile', 'tin', 'concrete'].includes(v.tag),
        ),
      ok = s.filter(([, i]) => seen.has(i)).length
    console.log(ok / Math.max(s.length, 1) > 0.6 ? '○' : '×', r.name, `${ok}/${s.length}`)
    if (s.length < 8 || ok / s.length <= 0.6) poor.push(r.name)
  }
  expect(poor).toEqual([])
  expect((world.roofs as Roof[]).length).toBeGreaterThan(35)
}, 180000)

it('入ったら出られない場所がない', () => {
  const back = reachable(all, new Vector3(0, 0, 0), LIMITS, true),
    stuck = [...seen].filter((i) => !back.has(i)).map((i) => all[i])
  for (const q of stuck.slice(0, 40))
    console.log(
      '出られない',
      q.p
        .toArray()
        .map((v) => v.toFixed(2))
        .join(', '),
      q.tag,
    )
  expect(stuck.length).toBe(0)
}, 180000)

it('範囲内のどこにも、町の下へ落ちる穴がない', () => {
  const L = world.limit,
    down = new Vector3(0, -1, 0),
    holes: string[] = []
  for (let x = L.x0 + 0.12; x < L.x1 - 0.1; x += 0.13)
    for (let z = L.z0 + 0.12; z < L.z1 - 0.1; z += 0.13) {
      // 上から順に面をたどり、いちばん下が地面（道の 0 m 〜 境内の 1.35 m、石段の袖石は 1.75 m）になっていること
      let y = 14,
        last = 99
      for (let k = 0; k < 14; k++) {
        const h = town.raycast(new Vector3(x, y, z), down, y + 0.3)
        if (!h) break
        last = h.point.y
        if (last < 0.12) break
        y = last - 0.01
      }
      if (last > 1.8) holes.push(`${x.toFixed(2)}, ${z.toFixed(2)} (${last.toFixed(2)})`)
    }
  expect(holes.slice(0, 10)).toEqual([])
}, 120000)
