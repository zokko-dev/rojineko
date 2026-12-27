// 小物の絵のうち、形が実際に使う所を調べる。 node pipeline/spread.mjs   public/world/props.bin -> build/spread/*.f32（読むのは skins.py）
// 配る形の、三角形ごとの絵の座標（u, v が 3 点ぶん）を、材質ごとに並べる。遠くの軽い形は、荒い三角形が絵の隙間をまたぐので、別に分ける。
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { openShapes } from '../src/props/build.ts'

const TO = new URL('../build/spread/', import.meta.url),
  FAR = /_[lf]$|_far$/
const { buffer, byteOffset, length } = readFileSync(new URL('../public/world/props.bin', import.meta.url)),
  data = buffer.slice(byteOffset, byteOffset + length),
  [count] = new Uint32Array(data, 0, 1),
  sizes = new Uint32Array(data, 4, count),
  used = new Map()
let from = 4 + count * 4
for (const size of sizes)
  for (const { looks, parts } of openShapes(new Uint8Array(data.slice(from, (from += size)))))
    for (const { names, mats } of looks)
      names.forEach((name, level) =>
        mats.forEach((mat, i) => {
          const { uv, index } = parts[i][level],
            one = uv instanceof Uint16Array ? 65535 : 1,
            file = `${mat}_${FAR.test(name) ? 'far' : 'near'}`,
            at = new Float32Array(index.length * 2)
          index.forEach((v, k) => at.set([uv[v * 2] / one, uv[v * 2 + 1] / one], k * 2))
          if (!used.has(file)) used.set(file, [])
          used.get(file).push(at)
        }),
      )
// 変わった物だけを書く。skins.py は、ここのファイルより古い絵を書き出し直す
mkdirSync(TO, { recursive: true })
for (const file of readdirSync(TO)) if (!used.has(file.slice(0, -4))) rmSync(new URL(file, TO))
let changed = 0
for (const [file, list] of used) {
  const path = new URL(`${file}.f32`, TO),
    now = Buffer.concat(list.map((a) => new Uint8Array(a.buffer)))
  if (existsSync(path) && now.equals(readFileSync(path))) continue
  writeFileSync(path, now)
  changed++
}
console.log('絵の使う所', used.size, '変わった物', changed)
