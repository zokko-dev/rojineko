import { Vector3 } from 'three'
import { expect, it } from 'vitest'
import { Cat } from '../src/core/cat'
import { idle } from './fixtures'
import { town, world } from './town'

/** 神社の木立。欅（zelk）と楠（kusu）。葉は幹からずっと離れた所まで茂る。 */
const OTHERS = (world.props as { n: string; p: number[]; s: number }[]).filter((p) => /^(zelk|kusu|tree)$/.test(p.n)),
  TREES = OTHERS.filter((p) => p.n !== 'tree' && p.p[2] > world.limit.z0 && p.p[2] < world.limit.z1)

it('木立も、足場になるのは幹と太い枝だけで、葉の上には立てない', () => {
  expect(TREES.length).toBeGreaterThan(6)
  for (const t of TREES) {
    const wide = t.n === 'kusu' ? 4.8 : 3.6,
      tall = t.n === 'kusu' ? 7.6 : 6.6,
      R = 5.5
    let bark = 0,
      all = 0
    for (let x = -R; x <= R; x += 0.12)
      for (let z = -R; z <= R; z += 0.12) {
        const h = town.raycast(new Vector3(t.p[0] + x * t.s, t.p[1] + 12 * t.s, t.p[2] + z * t.s), new Vector3(0, -1, 0), 12 * t.s)
        all++
        if (
          h?.tag !== 'bark' ||
          OTHERS.some((q) => q !== t && Math.hypot(q.p[0] - h.point.x, q.p[2] - h.point.z) < (q.n === 'kusu' ? 5 : 2.7) * q.s)
        )
          continue // 隣の木の幹は数えない
        bark++
        expect(Math.hypot(x, z), `${t.n} の幹からの距離`).toBeLessThan(wide)
        expect((h.point.y - t.p[1]) / t.s, `${t.n} の高さ (${t.p}) → ${h.point.toArray().map((v) => v.toFixed(2))}`).toBeLessThan(
          tall + 0.1,
        )
      }
    expect(bark, `${t.n} ${t.p}`).toBeGreaterThan(20)
    expect(bark / all, '真上から見て、足場は茂みのごく一部').toBeLessThan(0.12)
  }
})

it('木立の幹へ歩いていくだけで、爪をかけて登れる', () => {
  let ok = 0
  const got: string[] = []
  for (const t of TREES) {
    let best = 0
    for (let k = 0; k < 8 && best < 1.5; k++) {
      const a = (k * Math.PI) / 4,
        r = (t.n === 'kusu' ? 2.6 : 1.3) * t.s,
        c = new Cat(town, world.limit)
      c.place(t.p[0] + Math.sin(a) * r, t.p[1] + 0.3, t.p[2] + Math.cos(a) * r, a)
      for (let i = 0; i < 120 * 9; i++) {
        c.step(1 / 120, { ...idle, y: 1 })
        c.events.length = 0
        best = Math.max(best, c.pos.y - t.p[1])
      }
    }
    got.push(`${t.n}(${t.p[0]}, ${t.p[2]}) ${best.toFixed(1)}m`)
    if (best > 1) ok++
  }
  if (process.env.SHOW) console.log(got.join(' '))
  expect(ok, got.join(' ')).toBe(TREES.length)
}, 60000)
