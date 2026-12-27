import { expect, it } from 'vitest'
import { Gate } from '../src/core/gate'
import { Rng } from '../src/core/rng'

it('重さの合計を抑えながら、頼まれた順に、最後まで進む', async () => {
  const ROOM = 12,
    dice = new Rng(5)
  for (let round = 0; round < 20; round++) {
    // 小数の重さを足し引きすると、わずかな端数が残る。そのあとでも、入りきらない重さが順番を得られること
    const gate = new Gate(ROOM),
      costs = Array.from({ length: 80 }, () => 1 + dice.next() ** 6 * 20),
      begun: number[] = [],
      running: { cost: number; end: () => void }[] = []
    let ended = 0
    costs.forEach((cost, i) => {
      void gate
        .run(() => {
          begun.push(i)
          return new Promise<void>((end) => running.push({ cost, end }))
        }, cost)
        .then(() => ended++)
    })
    while (ended < costs.length) {
      await new Promise((r) => setTimeout(r, 0))
      if (ended === costs.length) break
      expect(running.length, `${begun.length} 番目で止まった`).toBeGreaterThan(0)
      if (running.length > 1) expect(running.reduce((n, j) => n + j.cost, 0)).toBeLessThan(ROOM + 1e-9)
      running.splice(Math.floor(dice.next() * running.length), 1)[0].end() // 終わる順番は、ばらばら
    }
    expect(begun).toEqual(costs.map((_, i) => i))
  }
})

it('途中で失敗しても、次へ進む', async () => {
  const gate = new Gate(1)
  await expect(gate.run(() => Promise.reject(new Error('だめ')))).rejects.toThrow('だめ')
  expect(await gate.run(async () => 7)).toBe(7)
})
