import { readFileSync } from 'node:fs'
import { DataUtils } from 'three'
import { describe, expect, it } from 'vitest'
import { unpack } from '../src/core/parcel'
import { openProbes } from '../src/render/probes'
import RULES from '../src/render/probes.json'

const file = (name: string) => readFileSync(new URL(`../public/world/${name}`, import.meta.url)),
  half = (v: Uint16Array) => Array.from(v, DataUtils.fromHalfFloat)

describe('光の格子', () => {
  it('両どなりの平均に差を足して、もとの値に戻す', () => {
    // 4 点の並び。4 つめは使わない点なので、値は入っていない。埋める順は 0・2・1 番の点
    const valid = [1, 1, 1, 0],
      [light, way] = RULES.green,
      fine = (k: number) => Math.max(RULES.least, RULES.finer ** k),
      coded = (...q: number[]) => q.flatMap((v) => ((v = v < 0 ? -2 * v - 1 : 2 * v), v < 255 ? [v] : [255, v & 255, v >> 8])),
      zero = [0, 0, 0],
      red = [zero, zero, zero, zero].flat(),
      green = [coded(-100, -200, 3), coded(5, 0, -4), zero, zero].flat(),
      out = half(openProbes(Uint8Array.from([...valid, ...red, ...green, ...red]), [4, 1, 1]))
    // 0 番は、いちばん粗い段。2 番は、間隔 2 の段の東西。1 番は、間隔 1 の段の東西
    const a = -100 * light * fine(12),
      c = a - 200 * light * fine(4),
      b = (a + c) / 2 + 3 * light * fine(1),
      wa = 5 * way * fine(12),
      wc = wa,
      wb = (wa + wc) / 2 - 4 * way * fine(1)
    const point = (l: number, w: number) => [Math.exp(l) - RULES.dark, w * Math.exp(l), 0, 0],
      line = [point(a, wa), point(b, wb), point(c, wc), point(c, wc)].flat() // 4 つめは、となりの値で埋まる
    const near = (got: number[]) => got.forEach((v, i) => expect(v).toBeCloseTo(line[i], 3))
    for (const colour of [0, 1, 2]) near(out.slice(colour * 16, colour * 16 + 16)) // 赤と青は、緑との差が 0
  })

  it('配っている格子を、余りも不足もなくほどける', async () => {
    const { probe, sky } = JSON.parse(file('light.json').toString()),
      packed = new Uint8Array(await unpack(new Uint8Array(file('probe.bin.gz')).buffer)),
      v = openProbes(packed, probe.n),
      [nx, ny, nz] = probe.n,
      n = nx * ny * nz,
      number = (i: number) => DataUtils.fromHalfFloat(v[i])
    // 数でない値も、負の明るさもない
    expect(v.every((x, i) => (x & 0x7c00) !== 0x7c00 && (i & 3 || x < 0x8000))).toBe(true)
    // いちばん上の段で、上を向いた面に届く明るさは、空の明るさに近い
    for (const c of [0, 1, 2]) {
      let sum = 0
      for (let z = 0; z < nz; z++)
        for (let x = 0; x < nx; x++) {
          const i = (c * n + x + (ny - 1 + z * ny) * nx) * 4
          sum += number(i) + number(i + 2)
        }
      expect(Math.abs(sum / (nx * nz) / sky[c] - 1)).toBeLessThan(0.15)
    }
    expect(() => openProbes(packed.subarray(0, -1), probe.n)).toThrow(/probe\.bin/)
  })
})
