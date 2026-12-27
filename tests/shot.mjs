// 確認専用のブラウザで画面を撮る。 node tests/shot.mjs 出力先 [視点名 ...]   視点は pipeline/preview.py と同じ
import { readFileSync, mkdirSync } from 'node:fs'
import { open, stats } from './browser.mjs'
/** 視点。{名前: {eye: 目の位置, at: 見る点}}。座標は町を作る側（x 東, y 北, z 上） */
const VIEWS = JSON.parse(readFileSync(new URL('views.json', import.meta.url), 'utf8'))
const [out, ...names] = process.argv.slice(2)
mkdirSync(out, { recursive: true })
const { b, p, log } = await open({ dpr: 1 })
const up = ([x, y, z]) => [x, z, -y]
// 'play:x,y,z,向き(度),見上げ(度),操作,秒' は、実際に動かして撮る（x,y は東・北、操作は w=前 s=全力 j=跳ぶ c=低く a/d=左右）
for (const n of names.length ? names : Object.keys(VIEWS)) {
  if (n.startsWith('play:')) {
    const [x, y, z, yaw, pitch, keys, sec, name] = n.slice(5).split(',')
    await p.evaluate(
      ({ x, y, z, yaw, pitch, keys }) => {
        const g = window.__cat
        g.free = null
        g.cat.place(+x, +z, -y, (-yaw * Math.PI) / 180)
        g.cat.pitch = (pitch * Math.PI) / 180
        g.controls.script = {
          x: keys.includes('d') ? 1 : keys.includes('a') ? -1 : 0,
          y: keys.includes('w') ? 1 : 0,
          sprint: keys.includes('s'),
          sneak: keys.includes('c'),
          jump: false,
        }
        g.run = true
        if (keys.includes('j'))
          setTimeout(() => {
            g.controls.script.jump = true
          }, 350)
      },
      { x, y, z, yaw, pitch, keys },
    )
    await p.waitForTimeout(+sec * 1000)
    await p.screenshot({ path: `${out}/${name}.png` })
    console.log(
      name,
      JSON.stringify(
        await p.evaluate(() => {
          const g = window.__cat,
            c = g.cat
          const r = {
            pos: [c.pos.x, -c.pos.z, c.pos.y].map((v) => +v.toFixed(2)),
            speed: +c.speed.toFixed(1),
            mode: c.mode,
            aim: c.aim && c.aim.target.toArray().map((v) => +v.toFixed(2)),
            ms: +g.ms.toFixed(1),
          }
          g.controls.script = null
          g.run = false
          return r
        }),
      ),
    )
    continue
  }
  await p.evaluate(
    (f) => {
      if (window.__cat) window.__cat.free = f
    },
    { p: up(VIEWS[n].eye), t: up(VIEWS[n].at), f: 63 },
  )
  await p.waitForTimeout(900)
  await p.screenshot({ path: `${out}/${n}.png` })
}
console.log(JSON.stringify(await stats(p)))
console.log([...new Set(log)].slice(0, 12).join('\n'))
await b.close()
