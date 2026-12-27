// 確認用のスクリプトが共通で使う、ブラウザの用意。先に npm run dev を動かしておく。行き先は環境変数 URL で変えられる。
import { chromium } from 'playwright'

const FLAGS = ['--enable-unsafe-webgpu', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist']

/**
 * ゲームを開き、読み込みが終わるまで待つ。
 *   dpr     … 描く細かさの倍率。省くと、遊ぶ人と同じ自動の調整になる
 *   sound   … true なら、画面に触る前から音を鳴らせる
 *   hide    … true なら、はじめの画面を隠して町だけを写す
 *   context … 言語など、Playwright の newPage へそのまま渡す設定
 * 戻り値は、b ブラウザ、p ページ、log 出たエラーと警告。
 */
export async function open({ width = 1280, height = 720, dpr, sound = false, hide = true, context = {} } = {}) {
  // channel は必ず 'chromium'（Playwright 専用のブラウザ）。普段使いのブラウザを画面なしで起動すると、その間、本人がウィンドウを開けなくなる
  const b = await chromium.launch({ channel: 'chromium', args: sound ? [...FLAGS, '--autoplay-policy=no-user-gesture-required'] : FLAGS })
  const p = await b.newPage({ viewport: { width, height }, ...context }),
    log = []
  // マウスの固定は、ページの中だけのまねにする。本物は、画面を出さないブラウザでも、この機械を使っている人のカーソルを飛ばす。
  // その人が別のブラウザで遊んでいると、マウスの動きがゲームに届かなくなり、Esc で入り直すまで戻らない
  await p.addInitScript(() => {
    let held = null
    const hold = (e) => {
      held = e
      setTimeout(() => document.dispatchEvent(new Event('pointerlockchange')))
    }
    Object.defineProperty(Document.prototype, 'pointerLockElement', { get: () => held })
    Element.prototype.requestPointerLock = async function () {
      hold(this)
    }
    Document.prototype.exitPointerLock = () => hold(null)
  })
  p.on('console', (m) => {
    if (['error', 'warning'].includes(m.type())) log.push(m.text().slice(0, 1200))
  })
  p.on('pageerror', (e) => log.push(`例外 ${e.message}${(e.stack ?? '').slice(0, 500)}`))
  p.on('response', (r) => {
    if (r.status() >= 400) log.push(`${r.status()} ${r.url()}`)
  })
  await p.goto((process.env.URL ?? 'http://localhost:5199/') + (dpr ? `?dpr=${dpr}` : ''))
  // 組み立てた版では、素材を読み始める前に、押すのを待つ
  await p.waitForFunction(() => /asking|ready|failed/.test(document.body.className), null, { timeout: 60000 }).catch(() => {})
  if (await p.evaluate(() => document.body.classList.contains('asking'))) await p.click('#fetch')
  await p
    .waitForFunction(() => /ready|failed/.test(document.body.className), null, { timeout: 60000 })
    .catch(() => {
      log.push('読み込みが終わらない')
      console.error(log.join('\n'))
    })
  if (hide) await p.addStyleTag({ content: '#menu,#loading{display:none!important}' })
  return { b, p, log }
}

/** 確かめた結果を 1 行で出す。だめなものがあれば、終了コードを 1 にする。 */
export function ok(name, pass, info = '') {
  console.log(pass ? '○' : '×', name, info)
  if (!pass) process.exitCode = 1
}

/** 描画の重さ。読み込みに失敗していれば、画面の状態（body の class）を返す。 */
export const stats = (p) =>
  p.evaluate(() => {
    const g = window.__cat
    if (!g) return document.body.className
    const { triangles, drawCalls } = g.renderer.info.render
    return { ms: +g.ms.toFixed(1), load: Math.round(g.load), frames: g.frames, tris: triangles, calls: drawCalls }
  })
