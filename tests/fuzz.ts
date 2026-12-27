import { Vector3 } from 'three'
import { Cat, type Input } from '../src/core/cat'
import type { Collider } from '../src/core/collider'
import { Rng } from '../src/core/rng'
import { idle } from './fixtures'

export interface Solid {
  name: string
  x0: number
  x1: number
  z0: number
  z1: number
  h: number
}
export interface Escape {
  name: string
  at: number[]
  from: number[]
  mode: string
  before: string
  speed: number
  seed: number
  t: number
}

const inside = (s: Solid[], p: Vector3) => s.find((b) => p.x > b.x0 && p.x < b.x1 && p.z > b.z0 && p.z < b.z1 && p.y < b.h && p.y > -1)

/** でたらめに歩き、走り、跳び、狭い所へ体を押し込む猫。家の中へ入ってしまった瞬間を記録する。 */
export function wander(
  col: Collider,
  limit: ConstructorParameters<typeof Cat>[1],
  solids: Solid[],
  starts: [number, number, number][],
  seeds: number,
  seconds: number,
  first = 1,
): Escape[] {
  const out: Escape[] = [],
    DT = 1 / 120
  for (let seed = first; seed < first + seeds; seed++) {
    const r = new Rng(seed * 7919 + 17),
      rnd = () => r.next()
    const c = new Cat(col, limit),
      s = starts[Math.floor(rnd() * starts.length)],
      inp: Input = { ...idle, y: 1, sprint: true },
      last = new Vector3()
    c.place(s[0], s[1], s[2], rnd() * 6.283)
    let next = 0,
      spin = 0,
      was = c.mode as string
    for (let i = 0; i < seconds / DT; i++) {
      if (i >= next) {
        next = i + 10 + rnd() * 110
        spin = (rnd() - 0.5) * (rnd() < 0.3 ? 9 : 2.5)
        c.pitch = (rnd() - 0.42) * 1.7
        inp.y = rnd() < 0.85 ? 1 : -1
        inp.x = rnd() < 0.3 ? (rnd() < 0.5 ? 1 : -1) : 0
        inp.sprint = rnd() < 0.6
        inp.sneak = rnd() < 0.08
      }
      inp.jump = i % 40 < 6 && rnd() < 0.8
      c.yaw += spin * DT
      last.copy(c.pos)
      was = c.mode
      c.step(DT, inp)
      c.events.length = 0
      const b = inside(solids, c.pos)
      if (b) {
        out.push({
          name: b.name,
          at: c.pos.toArray().map((v) => +v.toFixed(3)),
          from: last.toArray().map((v) => +v.toFixed(3)),
          mode: c.mode,
          before: was,
          speed: +c.speed.toFixed(1),
          seed,
          t: +(i * DT).toFixed(2),
        })
        break
      }
    }
  }
  return out
}
