import { expect, it } from 'vitest'
import { built } from './town'

/** この幅（m）より近い高さで重なると、描くたびに手前が入れ替わって、ちらつく。 */
const GAP = 0.0012
/** 調べる点の間隔（m）。 */
const STEP = 0.05

it('地面や床の、違う材質の面が、同じ高さで重なっていない', () => {
  // 上を向いた面を真上から見て、点ごとに、そこを通る面の高さと材質を集める
  const cells = new Map<number, number[]>(),
    names: string[] = []
  for (const { name, pos, scale, at, col, index } of built.patches) {
    const [mat, , part] = name.split('|'),
      k = scale / 32767
    if (!part.startsWith('main')) continue
    const p = (i: number, a: number) => pos[i * 4 + a] * k + at[a]
    for (let t = 0; t < index.length; t += 3) {
      const [a, b, c] = index.subarray(t, t + 3),
        y = p(a, 1)
      if (Math.abs(p(b, 1) - y) > 1e-3 || Math.abs(p(c, 1) - y) > 1e-3) continue
      const [ax, az, bx, bz, cx, cz] = [p(a, 0), p(a, 2), p(b, 0), p(b, 2), p(c, 0), p(c, 2)],
        area = (bz - az) * (cx - ax) - (bx - ax) * (cz - az)
      if (area < 2e-3) continue // 下向きの面と、ごく小さな面
      const label = `${mat}#${col[a * 4 + 3]}`
      let id = names.indexOf(label)
      if (id < 0) id = names.push(label) - 1
      for (let i = Math.ceil(Math.min(ax, bx, cx) / STEP); i * STEP < Math.max(ax, bx, cx); i++)
        for (let j = Math.ceil(Math.min(az, bz, cz) / STEP); j * STEP < Math.max(az, bz, cz); j++) {
          const x = i * STEP,
            z = j * STEP,
            u = ((bz - z) * (cx - x) - (bx - x) * (cz - z)) / area,
            v = ((cz - z) * (ax - x) - (cx - x) * (az - z)) / area
          if (u < 0.002 || v < 0.002 || u + v > 0.998) continue
          const key = (i + 5000) * 10000 + j + 5000,
            list = cells.get(key)
          if (list) list.push(y, id)
          else cells.set(key, [y, id])
        }
    }
  }
  expect(cells.size).toBeGreaterThan(100000)
  const areas = new Map<string, number>()
  for (const [key, l] of cells)
    for (let i = 0; i < l.length; i += 2)
      for (let j = 0; j < i; j += 2)
        if (l[i + 1] !== l[j + 1] && Math.abs(l[i] - l[j]) < GAP) {
          const where = `${[names[l[i + 1]], names[l[j + 1]]].sort().join(' と ')} x ${Math.round((Math.floor(key / 10000) - 5000) * STEP)} z ${Math.round(((key % 10000) - 5000) * STEP)}`
          areas.set(where, (areas.get(where) ?? 0) + STEP * STEP)
        }
  // 1 か所 100 cm2 までは、角どうしが触れているだけとみなす
  expect([...areas].filter(([, a]) => a > 0.01).map(([w, a]) => `${w} ${a.toFixed(3)} m2`)).toEqual([])
}, 60000)
