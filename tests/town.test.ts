import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { stamp } from './stamp'
import { built, world } from './town'

/** Python の部品で組み立てた手本と、1 点ずつ比べて合っていた町の指紋（pipeline/replay.mjs が書く）。 */
const model: Record<string, number[]> = JSON.parse(readFileSync(new URL('town.json', import.meta.url), 'utf8'))

describe('手順から組み立てた町', () => {
  it('Python の部品で組み立てた町と同じ', () => {
    // 違うときは、src/town/parts.ts と pipeline/ の @part の付いた部品を見比べ、npm run world をやり直す。
    // 許す差は、値の刻み（描く単位の大きさの 1/32767 など）の 3 個分。三角関数の末尾の桁が機械で違い、四捨五入の境目で 1 つ 2 つ転ぶ分
    const now = stamp(built)
    expect(Object.keys(now)).toEqual(Object.keys(model))
    const wrong = Object.entries(now).filter(
      ([name, v]) => v.length !== model[name].length || v.some((x, i) => !(Math.abs(x - model[name][i]) <= 3)),
    )
    expect(wrong).toEqual([])
  })

  it('当たり判定の並びが、置いた物の番号と合う', () => {
    const { positions, tags } = built.collider
    expect([built.tiles.length / 3, tags.length, positions.length / 9]).toEqual([world.tiles, world.col, world.col])
    // 小物の三角形は、その小物を置いた場所のまわりにある
    for (const { n, p, s, c } of world.props) {
      if (!c) continue
      const reach = n === 'kusu' ? 12 : 8 * s
      for (let i = c[0] * 9; i < (c[0] + c[1]) * 9; i += 3)
        expect(Math.hypot(positions[i] - p[0], positions[i + 2] - p[2])).toBeLessThan(reach)
    }
  })

  it('当たり判定の座標は、どの機械でも同じ値になる刻みに乗る', () => {
    expect(built.collider.positions.every((v) => Number.isInteger(v * 65536))).toBe(true)
  })
})
