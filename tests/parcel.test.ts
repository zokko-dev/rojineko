import { readdirSync, readFileSync } from 'node:fs'
import { gunzipSync, gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { Order, pack, unpack, type Section } from '../src/core/parcel'

/** ゆるやかに変わる値に、ときどき大きな飛びを混ぜた、count バイトの列。 */
const wave = (count: number) =>
  Uint8Array.from({ length: count }, (_, i) => (i % 97 === 0 ? 255 - (i % 251) : 128 + 100 * Math.sin(i / 40)))
const buffer = (b: Uint8Array) => new Uint8Array(b).buffer

describe('荷造り', () => {
  const sections: Section[] = [
    { bytes: wave(21), order: Order.AsIs, width: 1 },
    // 行の幅で割り切れない長さも、そのまま戻る
    ...[Order.Planes, Order.ByteSteps, Order.LongSteps].flatMap((order) =>
      [2, 8, 12]
        .filter((width) => order !== Order.LongSteps || width % 4 === 0)
        .flatMap((width) => [1, 5].map((back) => ({ bytes: wave(1003), order, width, back }))),
    ),
  ]
  const whole = sections.flatMap((s) => [...s.bytes]),
    packed = pack(sections)

  it('gzip のまま届いても、サーバーとブラウザが先にほどいていても、同じ中身に戻る', async () => {
    for (const arrived of [gzipSync(packed), packed]) expect([...new Uint8Array(await unpack(buffer(arrived)))]).toEqual(whole)
  })

  it('配っているファイルは、どれも知っている並べ替え方で詰めてある', () => {
    for (const folder of ['world', 'play'])
      for (const name of readdirSync(new URL(`../public/${folder}`, import.meta.url)).filter((f) => f.endsWith('.gz'))) {
        const file = gunzipSync(readFileSync(new URL(`../public/${folder}/${name}`, import.meta.url)))
        expect(file.toString('latin1', 0, 4), name).toBe('NKOJ')
        for (let i = 0; i < file.readUInt32LE(4); i++) expect(Object.values(Order), name).toContain(file.readUInt32LE(12 + i * 16))
      }
  })

  it('荷造りしていないファイルは、そのまま返す', async () => {
    for (const plain of [new Uint8Array(0), wave(5), wave(300)])
      for (const arrived of [plain, gzipSync(plain)]) expect([...new Uint8Array(await unpack(buffer(arrived)))]).toEqual([...plain])
  })
})
