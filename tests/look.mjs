// 雀や小物を近くから撮る。 node tests/look.mjs 出力先 '{"name":..}' …
//   引数は JSON。cam: 位置[x,y,z]・見る点[x,y,z]・画角、js: 撮る前に走らせる式（g は window.__cat）、wait: 待つ ms
import { open, stats } from './browser.mjs'
import { mkdirSync } from 'node:fs'
const [out, ...shots] = process.argv.slice(2)
mkdirSync(out, { recursive: true })
const { b, p, log } = await open({ dpr: process.env.DPR ?? 1, sound: true })
for (const s of shots.map((x) => JSON.parse(x))) {
  const r = await p.evaluate(({ js, cam }) => {
    const g = window.__cat
    let r = null
    if (js) r = (0, eval)(`(g)=>{${js}}`)(g)
    if (cam) g.free = { p: cam[0], t: cam[1], f: cam[2] ?? 63 }
    return r
  }, s)
  if (r !== null && r !== undefined) console.log(s.name, JSON.stringify(r))
  await p.waitForTimeout(s.wait ?? 700)
  if (s.name) await p.screenshot({ path: `${out}/${s.name}.png` })
}
console.log(JSON.stringify(await stats(p)))
console.log([...new Set(log)].slice(0, 8).join('\n'))
await b.close()
