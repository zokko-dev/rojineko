// 遊ぶ人と同じ操作で通す: 始める → 歩く → 見回す → 走る → 塀へ跳ぶ → メニューに戻る。 node tests/play.mjs 出力先
import { ok, open } from './browser.mjs'
import { mkdirSync } from 'node:fs'
const out = process.argv[2]
mkdirSync(out, { recursive: true })
const { b, p, log } = await open({ sound: true, hide: false })
await p.waitForTimeout(1500)
await p.screenshot({ path: `${out}/menu.png` })
const s = () =>
  p.evaluate(() => {
    const c = window.__cat.cat
    return { x: c.pos.x, y: c.pos.y, z: c.pos.z, yaw: c.yaw, v: c.speed, mode: c.mode, flow: c.flow, aim: c.aim?.target.y ?? null }
  })
await p.click('#start')
await p.waitForTimeout(500)
ok('始めるとメニューが消える', await p.evaluate(() => document.body.classList.contains('playing') && document.pointerLockElement !== null))
// 初期設定では揺れが切れている。走っている間の、体に対する目の高さと、画面の傾きを毎コマ測る
const sway = async () =>
  p.evaluate(async () => {
    const g = window.__cat,
      ys = []
    let roll = 0,
      fov = [999, 0]
    for (let i = 0; i < 50; i++) {
      await new Promise((r) => requestAnimationFrame(r))
      ys.push(g.camera.position.y - g.cat.pos.y)
      roll = Math.max(roll, Math.abs(g.camera.rotation.z))
      fov = [Math.min(fov[0], g.camera.fov), Math.max(fov[1], g.camera.fov)]
    }
    return { y: Math.max(...ys) - Math.min(...ys), roll, fov: fov[1] - fov[0] }
  })
let a = await s()
await p.keyboard.down('KeyW')
await p.waitForTimeout(700)
let c = await s()
ok('W で前へ歩く', Math.hypot(c.x - a.x, c.z - a.z) > 0.8, `${Math.hypot(c.x - a.x, c.z - a.z).toFixed(2)} m`)
await p.keyboard.down('ShiftLeft')
await p.waitForTimeout(600)
c = await s()
ok('Shift で速くなる', c.v > 6, `${c.v.toFixed(1)} m/s`)
await p.evaluate(() => window.__cat.cat.place(0, 0.2, 19, 0))
await p.waitForTimeout(500)
let q = await sway()
ok(
  '初期設定では、走っても画面が揺れない',
  q.y < 0.002 && q.roll === 0 && q.fov < 0.01,
  `上下 ${(q.y * 1000).toFixed(2)} mm 傾き ${(q.roll * 57.3).toFixed(2)}°`,
)
await p.evaluate(() => window.__cat.cat.place(0, 0.2, 19, 0))
await p.keyboard.press('Digit1')
await p.waitForTimeout(500)
q = await sway()
ok('1 で揺れを入れられる', q.y > 0.01 && q.roll > 0.002, `上下 ${(q.y * 1000).toFixed(0)} mm 傾き ${(q.roll * 57.3).toFixed(1)}°`)
await p.keyboard.press('Digit1')
await p.keyboard.up('ShiftLeft')
await p.keyboard.up('KeyW')
a = await s()
await p.mouse.move(640, 360)
await p.mouse.move(760, 360, { steps: 6 })
await p.waitForTimeout(150)
c = await s()
ok('マウスで向きが変わる', Math.abs(c.yaw - a.yaw) > 0.1, `${((a.yaw - c.yaw) * 57.3).toFixed(0)}°`)
// 塀の前に立ち、上の縁を見て跳ぶ
await p.evaluate(() => {
  const c = window.__cat.cat
  c.place(0.1, 0.2, 5, Math.PI / 2)
  c.pitch = 0.62
})
await p.waitForTimeout(350)
c = await s()
ok('跳べる場所が見つかる', c.aim !== null, `高さ ${c.aim?.toFixed(2)} m`)
await p.screenshot({ path: `${out}/aim.png` })
await p.mouse.down()
await p.waitForTimeout(60)
await p.mouse.up()
await p.waitForTimeout(2000)
c = await s()
ok('塀の上に着地する', c.mode === 'ground' && Math.abs(c.y - 1.655) < 0.08, `高さ ${c.y.toFixed(2)} m`)
await p.screenshot({ path: `${out}/top.png` })
// 縁側の花瓶の前で、スペースを短く押すとはたき、押し続けるとそっと押す
const paw = () =>
  p.evaluate(() => {
    const { nudge, things } = window.__cat.play,
      vase = things.list.find((t) => t.kind === 'vase')
    return {
      out: nudge.out,
      what: nudge.body?.stuff.tag ?? null,
      x: vase.body.pos.x,
      broken: vase.wreck !== null,
      awake: !vase.body.asleep,
    }
  })
await p.evaluate(() => {
  const c = window.__cat.cat
  c.place(-8.86, 0.5, 2.16, -Math.PI / 2)
  c.pitch = -0.7
})
await p.waitForTimeout(500)
const v0 = await paw()
await p.keyboard.down('Space')
await p.waitForTimeout(1500)
const v1 = await paw()
ok(
  'スペースを押し続けると、花瓶が少しずつずれる',
  v1.what === 'vase' && v1.x - v0.x > 0.004 && v1.x - v0.x < 0.09,
  `${((v1.x - v0.x) * 1000).toFixed(0)} mm`,
)
await p.screenshot({ path: `${out}/nudge.png` })
await p.keyboard.up('Space')
await p.waitForTimeout(700)
const v2 = await paw()
await p.waitForTimeout(400)
ok('離すと、花瓶も止まる', !v2.out && !v2.broken && Math.abs((await paw()).x - v2.x) < 1e-4)
await p.keyboard.press('Space', { delay: 70 })
await p.waitForTimeout(900)
const v3 = await paw()
ok(
  '短く押すと、はたいて飛ばす',
  !v3.out && (v3.broken || v3.x - v2.x > 0.05),
  v3.broken ? '割れた' : `${((v3.x - v2.x) * 1000).toFixed(0)} mm`,
)
// 鳴き声は、ひと回りするまで同じものが続かない
const said = await p.evaluate(async () => {
  const s = window.__cat.sound,
    out = [],
    v = s.voice.bind(s)
  s.voice = (n, g) => {
    s.lastMeow = 0
    const r = v(n, g)
    if (r) out.push(n)
    return r
  }
  for (let i = 0; i < 9; i++) s.meow()
  s.voice = v
  return out
})
ok('鳴き声が 9 種類とも出る', new Set(said).size === 9, said.join(' '))
const dot = () =>
  p.evaluate(() => {
    const e = document.querySelector('#dot-mark'),
      r = e.getBoundingClientRect()
    return {
      on: getComputedStyle(e).visibility === 'visible',
      dx: r.x + r.width / 2 - innerWidth / 2,
      dy: r.y + r.height / 2 - innerHeight / 2,
    }
  })
const map = () =>
  p.evaluate(() => {
    const { visibility } = getComputedStyle(document.querySelector('#map'))
    return {
      on: visibility === 'visible',
      at: document.querySelector('#map-sheet').style.transform + document.querySelector('#map-cat').style.transform,
    }
  })
const m0 = await map()
await p.evaluate(() => (window.__cat.controls.script = { y: 1 }))
await p.waitForTimeout(500)
await p.evaluate(() => (window.__cat.controls.script = null))
const m1 = await map()
ok('右上の地図が、猫と一緒に動く', m0.on && m1.on && m0.at !== m1.at)
await p.keyboard.press('Tab')
ok('Tab で地図を消せる', !(await map()).on)
await p.keyboard.press('Tab')
let m = await dot()
ok('初期設定で、中心に点が出ている', m.on && Math.abs(m.dx) < 0.6 && Math.abs(m.dy) < 0.6, `ずれ ${m.dx}, ${m.dy} px`)
await p.screenshot({ path: `${out}/dot.png` })
await p.keyboard.press('Digit2')
m = await dot()
ok('2 で中心の点を消せる', !m.on)
await p.keyboard.press('Digit2')
await p.keyboard.press('KeyV')
await p.waitForTimeout(900)
await p.screenshot({ path: `${out}/behind.png` })
ok(
  'V で後ろからの視点になり、自分の猫が写る',
  await p.evaluate(() => {
    const { ui, follow, self, paws } = window.__cat
    return ui.options.view === 'behind' && follow.k > 0.9 && self.figure.root.visible && !paws.group.visible
  }),
)
await p.keyboard.press('KeyV')
await p.waitForTimeout(900)
await p.screenshot({ path: `${out}/collar.png` })
ok(
  'もう一度 V で首輪カメラに切り替わる',
  await p.evaluate(() => window.__cat.ui.options.view === 'collar' && window.__cat.paws.group.visible),
)
await p.keyboard.press('KeyV')
ok('さらに V で猫の目に戻る', await p.evaluate(() => window.__cat.ui.options.view === 'eye'))
ok('音が動いている', await p.evaluate(() => window.__cat.sound.state() === 'running'))
await p.evaluate(() => document.exitPointerLock())
await p.waitForTimeout(500)
ok('抜けるとメニューに戻る', await p.evaluate(() => !document.body.classList.contains('playing')))
ok('エラーや警告が出ていない', log.length === 0, [...new Set(log)].slice(0, 5).join(' | '))
await b.close()
