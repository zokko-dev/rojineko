// 全言語で、はじめの画面を開き、文字のはみ出しと取り残しを調べて撮る。 node tests/langs.mjs 出力先
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { open } from './browser.mjs'
const out = process.argv[2]
mkdirSync(out, { recursive: true })
const { b, p, log } = await open({ height: 900, hide: false, context: { locale: 'fr-FR' } })
// 検索や SNS が受け取る HTML と、メニューで英語に戻したときの画面を比べる。
const pageText = () => ({
  lang: document.documentElement.lang,
  title: document.title,
  description: document.querySelector('meta[name=description]').content,
  menu: [...document.querySelectorAll('[data-t], #start')].map((e) => e.textContent.trim()),
})
const preview = await b.newPage({ javaScriptEnabled: false })
await preview.goto(p.url())
const english = await preview.evaluate(pageText)
assert.equal(english.lang, 'en')
assert.match(english.title, /^Roji Neko/)
assert.match(english.description, /^[A-Z].*路地ねこ/)
const meta = await preview.evaluate(() =>
  Object.fromEntries([...document.querySelectorAll('meta')].map((e) => [e.name || e.getAttribute('property'), e.content])),
)
assert.equal(meta['twitter:card'], 'summary_large_image')
for (const key of ['title', 'description', 'image', 'image:alt']) {
  assert.ok(meta[`og:${key}`])
  assert.equal(meta[`twitter:${key}`], meta[`og:${key}`])
}
// 本番の絶対 URL のパスを、検査中のサーバーで開く。画像がゲームの束に入るとここで失敗する。
const image = new URL(meta['og:image'])
assert.equal(image.origin, 'https://rojineko.zokko.dev')
await preview.goto(new URL(image.pathname, p.url()).href)
assert.deepEqual(await preview.evaluate(() => [document.images[0].naturalWidth, document.images[0].naturalHeight]), [
  Number(meta['og:image:width']),
  Number(meta['og:image:height']),
])
await preview.close()
assert.equal(await p.evaluate(() => document.documentElement.lang), 'fr')
await p.waitForTimeout(2600)
console.log(
  'フランス語のブラウザーで開くと',
  await p.evaluate(() => [document.documentElement.lang, document.title, document.querySelector('#start').textContent]),
)
/** 今の画面で、文字が枠や画面からはみ出している要素の一覧。 */
const over = () => {
  const bad = []
  document.querySelectorAll('#menu *, .words *').forEach((e) => {
    const s = getComputedStyle(e),
      r = e.getBoundingClientRect()
    if (s.visibility === 'hidden' || !r.width || e.id === 'cats' || e.closest('svg') || e.tagName === 'OPTION') return
    const box = e.closest('#menu, .words').getBoundingClientRect()
    if (
      r.right > Math.min(innerWidth, e.closest('.words, #start, #tip') ? innerWidth : box.right) + 1 ||
      r.left < -1 ||
      r.bottom > (e.closest('#menu') ? 1e9 : innerHeight) + 1 ||
      (e.scrollWidth > e.clientWidth + 2 && s.display !== 'inline' && e.tagName !== 'SELECT' && e.tagName !== 'INPUT')
    )
      bad.push(`${e.tagName}#${e.id} ${(e.textContent ?? '').slice(0, 30)}`)
  })
  const m = document.querySelector('#menu').getBoundingClientRect()
  for (const s of document.querySelectorAll('#start, #tip'))
    if (getComputedStyle(s).position === 'fixed' && s.getBoundingClientRect().left < m.right) bad.push(`#${s.id} が左の欄に重なる`)
  return bad
}
console.log('はじめの画面から、チップの案内が出ている', await p.evaluate(() => !!document.querySelector('#tip').offsetWidth))
const pick = (code) =>
  p.evaluate((v) => {
    const s = document.querySelector('#lang')
    s.value = v
    s.dispatchEvent(new Event('change'))
  }, code)
const codes = await p.evaluate(() => [...document.querySelectorAll('#lang option')].map((o) => o.value))
for (const c of codes) {
  await pick(c)
  if (c === 'en') assert.deepEqual(await p.evaluate(pageText), english)
  await p.waitForTimeout(120)
  const bad = await p.evaluate(over)
  await p.screenshot({ path: `${out}/${c}-menu.png`, clip: { x: 0, y: 0, width: 400, height: 900 } })
  const left = await p.evaluate(() => [...document.querySelectorAll('[data-t]')].filter((e) => !e.textContent).map((e) => e.dataset.t))
  console.log(c, bad.length ? '× はみ出し ' + [...new Set(bad)].join(' / ') : '○', left.length ? '空 ' + left : '')
}
// 狭い画面でも、はみ出さないか
for (const [w, h] of [
  [1024, 640],
  [420, 860],
]) {
  await p.setViewportSize({ width: w, height: h })
  for (const c of codes) {
    await pick(c)
    await p.waitForTimeout(60)
    const bad = await p.evaluate(over)
    if (bad.length) console.log('×', w, c, [...new Set(bad)].join(' / '))
    if (['de', 'ru'].includes(c)) await p.screenshot({ path: `${out}/${c}-menu-${w}.png` })
  }
}
console.log('保存', await p.evaluate(() => JSON.parse(localStorage.getItem('roji-neko')).lang), [...new Set(log)])
await b.close()
