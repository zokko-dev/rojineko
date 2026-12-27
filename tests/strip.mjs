// 動きを連続コマで撮る。時間を 1/60 秒ずつ正確に進めるので、実時間の速さに左右されない。
// node tests/strip.mjs 出力.jpg x,y,z,向き(度),見上げ(度) "0:w 0.5:ws 1.2:wsj 1.3:ws" 秒数 [コマ間隔(秒)] [collar]
//   操作: w 前 / s 全力 / a d 左右 / c 低く / j 跳ぶ / e はたく / . なし。  "1.0:w@30,-10" のように @向き,見上げ を足すと視線を動かす
import { open } from './browser.mjs'
import { writeFileSync } from 'node:fs'
const [out, at, script, sec, every = '0.1', mode] = process.argv.slice(2)
const { b, p, log } = await open({ width: 640, height: 360, dpr: 1 })
const r = await p.evaluate(
  async ({ at, script, sec, every, collar }) => {
    const g = window.__cat,
      [x, y, z, yaw, pitch] = at.split(',').map(Number),
      D = Math.PI / 180
    const keys = script.split(' ').map((s) => {
      const [t, k] = s.split(':'),
        [key, look] = k.split('@')
      return { t: +t, key, look: look?.split(',').map(Number) }
    })
    g.renderer.setAnimationLoop(null)
    g.cat.place(x, z, -y, -yaw * D)
    g.cat.pitch = pitch * D
    g.run = true
    if (g.ui) g.ui.options.collar = collar
    let clock = performance.now()
    g.clock = clock
    const frames = [],
      info = [],
      W = 320,
      H = 180,
      cv = document.querySelector('#view')
    const n = Math.round(sec * 60),
      warm = 40
    for (let i = -warm; i < n; i++) {
      const t = i / 60,
        k = keys.filter((q) => q.t <= Math.max(t, 0)).at(-1),
        key = i < 0 ? '.' : k.key
      g.controls.script = {
        x: key.includes('d') ? 1 : key.includes('a') ? -1 : 0,
        y: key.includes('w') ? 1 : 0,
        sprint: key.includes('s'),
        sneak: key.includes('c'),
        jump: key.includes('j'),
      }
      if (i >= 0 && key.includes('e') && !(keys.last ?? '').includes('e')) g.controls.tap()
      keys.last = key
      if (i >= 0 && k.look) {
        const next = keys[keys.indexOf(k) + 1]?.t ?? sec,
          u = Math.min(1, 1 / Math.max(1, (next - t) * 60))
        g.cat.yaw += (-k.look[0] * D - g.cat.yaw) * u * 1.0
        g.cat.pitch += (k.look[1] * D - g.cat.pitch) * u
      }
      clock += 1000 / 60
      g.clock = clock
      await new Promise((r) => requestAnimationFrame(r))
      g.tick()
      if (i >= 0 && i % Math.max(1, Math.round(every * 60)) === 0) {
        const c = new OffscreenCanvas(W, H)
        c.getContext('2d').drawImage(cv, 0, 0, W, H)
        frames.push(c)
        info.push([t, g.cat.mode, g.cat.pos.y])
      }
    }
    g.controls.script = null
    g.run = false
    g.clock = null
    const C = 6,
      s = document.createElement('canvas')
    s.width = W * C
    s.height = Math.ceil(frames.length / C) * H
    const q = s.getContext('2d')
    q.font = '13px sans-serif'
    frames.forEach((c, i) => {
      q.drawImage(c, (i % C) * W, ((i / C) | 0) * H)
      q.fillStyle = 'rgba(0,0,0,.75)'
      q.fillRect((i % C) * W, ((i / C) | 0) * H, 132, 17)
      q.fillStyle = '#fff'
      q.fillText(`${info[i][0].toFixed(2)} ${info[i][1]} y${info[i][2].toFixed(2)}`, (i % C) * W + 3, ((i / C) | 0) * H + 13)
    })
    return s.toDataURL('image/jpeg', 0.88)
  },
  { at, script, sec: +sec, every: +every, collar: mode === 'collar' },
)
writeFileSync(out, Buffer.from(r.split(',')[1], 'base64'))
if (log.length) console.log([...new Set(log)].join('\n'))
await b.close()
