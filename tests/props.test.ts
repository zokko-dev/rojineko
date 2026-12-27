import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { compare, frame, pictures, tightness, twoSided, VIEWS } from '../pipeline/shapes/look'
import { seen } from '../pipeline/shapes/source'
import { NearTeller, ThinTeller, type Mesh } from '../pipeline/shapes/teller'
import { passed } from '../pipeline/shapes/thin'
import { Writer } from '../pipeline/shapes/writer'
import { unpack } from '../src/core/parcel'
import { openShapes, type Made } from '../src/props/build'
import { Coder } from '../src/props/coder'
import { readFar, readNet } from '../src/props/mesh'
import { solid } from '../src/props/shape'
import type { WorldInfo } from '../src/render/assets'

const open = (path: string) => readFileSync(new URL(`../public/world/${path}`, import.meta.url)),
  world = JSON.parse(new TextDecoder().decode(await unpack(new Uint8Array(open('world.json.gz')).buffer))) as Pick<
    WorldInfo,
    'props' | 'propInfo'
  >

/** 決まった順に出る、0〜1 の数。 */
const random = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647

describe('符号', () => {
  it('書いた値が、大きさや手がかりによらず、そのまま戻る', () => {
    const g = random(5),
      values = Array.from({ length: 4000 }, (_, i) => Math.round((g() - 0.5) * 2 ** Math.floor(g() * 30)) * (i % 5 ? 1 : 0) || 0),
      run = (c: Coder, T?: number[]) => {
        const got: number[] = []
        for (let i = 0; i < values.length; i++) {
          c.seen(i % 3, got.at(-1) ?? 0, i % 7)
          got.push(c.value(T?.[i] ?? 0, (i % 3) * 13))
        }
        return got
      },
      w = new Writer()
    run(w, values)
    expect(run(new Coder(w.finish()))).toEqual(values)
  })
})

describe('三角形の網', () => {
  /** でこぼこの筒。絵の座標は、継ぎ目で 2 つに分かれる。穴と、離れた三角形も混ぜる。 */
  const tube = (): Mesh => {
    const n = 12,
      m = 9,
      g = random(3),
      out = { pos: [] as number[], nor: [] as number[], uv: [] as number[], index: [] as number[] }
    const bump = Array.from({ length: n * m }, () => 0.1 + g() * 0.01)
    for (let j = 0; j < m; j++)
      for (let i = 0; i <= n; i++) {
        const a = (i / n) * 2 * Math.PI,
          r = bump[j * n + (i % n)]
        out.pos.push(Math.cos(a) * r, j * 0.03, Math.sin(a) * r)
        out.nor.push(Math.cos(a), 0, Math.sin(a))
        out.uv.push(i / n, j / m)
      }
    // 継ぎ目の両側が、ちょうど同じ位置になるようにそろえる
    for (let j = 0; j < m; j++) for (let k = 0; k < 3; k++) out.pos[(j * (n + 1) + n) * 3 + k] = out.pos[j * (n + 1) * 3 + k]
    for (let j = 0; j < m - 1; j++)
      for (let i = 0; i < n; i++) {
        if (i === 4 && j > 2 && j < 5) continue
        const a = j * (n + 1) + i
        out.index.push(a, a + n + 1, a + 1, a + 1, a + n + 1, a + n + 2)
      }
    const first = out.pos.length / 3
    out.pos.push(1, 1, 1, 1.02, 1, 1, 1, 1.02, 1)
    out.nor.push(0, 0, 1, 0, 0, 1, 0, 0, 1)
    out.uv.push(0.51, 0.02, 0.53, 0.02, 0.51, 0.04)
    out.index.push(first, first + 1, first + 2)
    return out
  }
  /** 角を絵の座標で見分け（この筒では、角ごとに違う）、三角形を書く順によらず比べられるようにする。 */
  const name = (uv: ArrayLike<number>, i: number) => [0, 1].map((k) => (uv[i * 2 + k] + 1e-9).toFixed(3)).join(),
    faces = ({ uv, index }: Pick<Mesh, 'uv' | 'index'>) => {
      const list: string[] = []
      for (let t = 0; t < index.length; t += 3) {
        const c = [0, 1, 2].map((k) => name(uv, index[t + k])),
          first = c.indexOf([...c].sort()[0])
        list.push([0, 1, 2].map((k) => c[(first + k) % 3]).join(' '))
      }
      return list.sort()
    }

  it('丸めた所まで、同じ形に戻る。遠くの形も、選んだ三角形のまま戻る', () => {
    const mesh = tube(),
      w = new Writer(),
      near = readNet(w, new NearTeller(mesh, { step: 1e-3, bits: 12, oct: 127 })),
      kept = near.index.filter((_, i) => Math.floor(i / 3) % 4 === 0),
      far = readFar(w, near, new ThinTeller(near, kept)),
      r = new Coder(w.finish()),
      net = readNet(r),
      thin = readFar(r, net)
    expect(net).toEqual(near)
    expect(thin).toEqual(far)
    const s = solid(net),
      uv = Array.from(s.uv, (v) => v / (s.uv instanceof Uint16Array ? 65535 : 1)),
      spots = new Map(Array.from({ length: mesh.pos.length / 3 }, (_, i) => [name(mesh.uv, i), i]))
    expect(faces({ index: s.index, uv })).toEqual(faces(mesh))
    // 位置は、辺に沿った向きで丸めるので、刻みの 1 つぶんまでずれる
    for (let i = 0; i < s.pos.length / 3; i++) {
      const j = spots.get(name(uv, i))!
      expect(Math.hypot(...[0, 1, 2].map((k) => s.pos[i * 3 + k] - mesh.pos[j * 3 + k]))).toBeLessThan(1.8e-3)
    }
    expect(thin.length).toBe(kept.length)
  })

  it('重なった三角形とつぶれた三角形は、1 枚だけ残すか、なくす', () => {
    const m = tube(),
      w = new Writer(),
      index = [...(m.index as number[]), ...(m.index as number[]).slice(0, 30), 0, 0, 1]
    expect(readNet(w, new NearTeller({ ...m, index }, { step: 1e-3, bits: 12, oct: 127 })).index.length).toBe(m.index.length)
  })
})

describe('配る形', () => {
  const file = open('props.bin'),
    count = file.readUInt32LE(0),
    made: Made[] = []
  for (let i = 0, at = 4 + count * 4; i < count; i++) {
    const n = file.readUInt32LE(4 + i * 4)
    made.push(...openShapes(new Uint8Array(file.subarray(at, (at += n)))))
  }
  const shapes = new Map(made.flatMap((m) => m.looks.flatMap(({ names }) => names.map((n, k) => [n, m.parts.map((p) => p[k])] as const))))

  it('町に置く小物と、その遠くの形が、すべてそろっている', () => {
    for (const n of new Set(world.props.map((p) => p.n))) {
      const { lod } = world.propInfo[n]
      expect([...shapes.keys()], n).toEqual(expect.arrayContaining([n, ...(lod ? [`${n}_l`] : [])]))
    }
  })

  it('大きさが、町を作る側の見積もり（描く・隠すを決める箱）と合っている', () => {
    for (const [n, parts] of shapes) {
      const info = world.propInfo[n]
      if (!info || /_(l|f|far)$/.test(n)) continue
      let h = 0,
        r = 0
      for (const { pos, index } of parts)
        for (const i of index) {
          h = Math.max(h, pos[i * 3 + 1])
          r = Math.max(r, Math.hypot(pos[i * 3], pos[i * 3 + 2]))
        }
      expect(h, `${n} 高さ`).toBeLessThan(info.h * 1.03 + 0.002)
      expect(h, `${n} 高さ`).toBeGreaterThan(info.h * 0.95 - 0.002)
      expect(r, `${n} 半径`).toBeLessThan(info.r * 1.05 + 0.002)
    }
  })

  it('遠くの形に、穴・切れ目・絵の引きのばしがなく、見える大きさも近くの形と変わらない', () => {
    // 絵は読まずに灰色で描き、明るさと輪郭だけを比べる
    const views = [0, 3, 6, 9].map((k) => VIEWS[k])
    for (const { looks, parts } of made) {
      const [name] = looks[0].names,
        info = world.propInfo[name]
      if (looks[0].names.length !== 2) continue
      parts.forEach(([near, far], k) => {
        const one = near.uv instanceof Uint16Array ? 65535 : 1,
          look = { ...near, uv: Float32Array.from(near.uv, (v) => v / one) },
          paint = { mips: [{ n: 1, px: Float32Array.of(0.3, 0.3, 0.3, 1) }], both: twoSided(looks[0].mats[k], info.plant) },
          whole = { look, index: near.index, paint, tight: tightness(look, near.index) },
          f = frame(look, seen(info.plant, Math.max(info.h, info.r))),
          gap = compare(pictures(whole, f, views), pictures({ ...whole, index: far.index }, f, views))
        expect(passed(name, gap), `${name} ${looks[0].mats[k]} ${JSON.stringify(gap)}`).toBe(true)
      })
    }
  }, 60000)

  it('1 バイトでも壊れた塊は、読み始めずに断る', () => {
    const at = 4 + count * 4,
      chunk = new Uint8Array(file.subarray(at, at + file.readUInt32LE(4)))
    for (const i of [0, 4, 5000, chunk.length - 1]) {
      const bad = chunk.slice()
      bad[i] ^= 1
      expect(() => openShapes(bad)).toThrow('壊れている')
    }
  })

  it('壊れた値がなく、向きの長さが 1 に近い', () => {
    for (const [n, parts] of shapes)
      for (const { pos, nor, uv, index } of parts) {
        expect(pos.every(Number.isFinite) && uv.every(Number.isFinite), n).toBe(true)
        expect(
          index.reduce((a, b) => Math.max(a, b), 0),
          n,
        ).toBeLessThan(Math.max(1, pos.length / 3))
        for (let i = 0; i < nor.length; i += 3) {
          const l = Math.hypot(nor[i], nor[i + 1], nor[i + 2])
          if (!(l > 0.5 && l < 2)) throw new Error(`${n} の向きの長さが ${l}`)
        }
      }
  })
})
