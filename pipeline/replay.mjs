// 組み立ての手順（build/world/town.bin）から、ゲームと同じやり方で町を組み立て、Python の部品で組み立てた手本と 1 点ずつ比べる。 node pipeline/replay.mjs
// 手本は、export.py world が書く build/world.glb と build/geo.bin。kit.py の部品と src/town/parts.ts がずれていれば、ここで止まる。
// 合っていたら、組み立てた町の指紋を tests/town.json に書く。手元に build/ がなくても、npm test が部品のずれに気づけるように。
import { readFileSync, writeFileSync } from 'node:fs'
import { build } from '../src/town/build.ts'
import { stamp } from '../tests/stamp.ts'

const root = new URL('../', import.meta.url),
  read = (path) => {
    const b = readFileSync(new URL(path, root))
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.length)
  },
  json = (b) => JSON.parse(new TextDecoder().decode(b))

/** 種類ごとの、いちばん大きなずれ。limit を超えたら、町が違うとみなす。 */
const worst = new Map()
let wrong = 0
const fail = (...what) => {
  if (wrong++ < 12) console.log('×', ...what)
}
function compare(kind, where, a, b, limit, value = (v) => v) {
  if (a.length !== b.length) return fail(where, kind, '数が違う', a.length, b.length)
  let most = 0
  for (let i = 0; i < a.length; i++) most = Math.max(most, Math.abs(value(a[i], i) - b[i]))
  if (!(most <= limit)) fail(where, kind, 'ずれ', most, '許す幅', limit)
  worst.set(kind, Math.max(worst.get(kind) ?? 0, most))
}

const start = performance.now(),
  town = build(read('build/world/town.bin'))
console.log('組み立て', Math.round(performance.now() - start), 'ms')

// ---------------------------------------------------------------- 描く形
const glb = read('build/world.glb'),
  size = new DataView(glb).getUint32(12, true),
  { meshes, accessors, bufferViews } = json(new Uint8Array(glb, 20, size)),
  open = (i, T) => {
    if (i === undefined) return new T(0)
    const v = bufferViews[accessors[i].bufferView]
    return new T(glb, 28 + size + v.byteOffset, v.byteLength / T.BYTES_PER_ELEMENT)
  },
  model = (m) => {
    const { attributes: a, indices } = m.primitives[0]
    return {
      name: m.name,
      pos: open(a.POSITION, Float32Array),
      nor: open(a.NORMAL, Float32Array),
      col: open(a.COLOR_0, Uint8Array),
      uv: open(a.TEXCOORD_0, Float32Array),
      uv1: open(a.TEXCOORD_1, Float32Array),
      index: open(indices, Uint32Array),
    }
  },
  /** 4 つずつ並んだ整数の、はじめの 3 つ。 */
  three = (a) => a.filter((_, i) => i % 4 < 3)
const truth = meshes.map(model),
  bike = truth.pop()
if (truth.length !== town.patches.length) fail('描く単位の数', town.patches.length, truth.length)
truth.forEach((t, i) => {
  const p = town.patches[i]
  if (p?.name !== t.name) return fail('描く単位の名前', p?.name, t.name)
  compare('面の番号', t.name, p.index, t.index, 0)
  // 整数に直したときの刻みの半分までは、ずれてよい
  const step = p.scale / 32767
  compare('位置（m）', t.name, three(p.pos), t.pos, step / 2 + 1e-5, (v, k) => v * step + p.at[k % 3])
  compare('向き', t.name, three(p.nor), t.nor, 0.5 / 127 + 1e-5, (v) => v / 127)
  compare('色', t.name, p.col, t.col, 1)
  compare('模様の座標（m）', t.name, p.uv ?? [], t.uv, 1e-4)
  compare('光の座標', t.name, p.uv1 ?? [], t.uv1, 0.5 / 65535 + 1e-6, (v) => v / 65535)
})
for (const k of ['pos', 'nor', 'uv']) compare('自転車', k, town.spare[k], bike[k], 1e-5)
compare('自転車の色', 'col', town.spare.col, bike.col, 1)
compare('自転車の面', 'index', town.spare.index, bike.index, 0)

// ---------------------------------------------------------------- 瓦と当たり判定
const geo = read('build/geo.bin'),
  info = json(read('build/world/world.json')),
  [n, m] = [info.tiles * 3, info.col * 9]
compare('瓦（m）', 'geo.bin', town.tiles, new Float32Array(geo, 0, n), 1e-5)
compare('当たり判定（m）', 'geo.bin', town.collider.positions, new Float32Array(geo, n * 4, m), 2e-5)
compare('面の種類', 'geo.bin', town.collider.tags, new Uint8Array(geo, (n + m) * 4), 0)

console.log([...worst].map(([k, v]) => `${k} ${+v.toPrecision(2)}`).join('、'))
if (wrong) {
  console.log(`組み立てた町が、手本と ${wrong} か所で違う。pipeline/kit.py などの @part の付いた部品と、src/town/parts.ts を見比べる`)
  process.exit(1)
}
writeFileSync(new URL('tests/town.json', root), JSON.stringify(stamp(town)).replaceAll('],"', '],\n"') + '\n')
console.log('組み立てた町は、手本と同じ。描く単位', truth.length, '当たり判定の三角形', town.collider.tags.length)
