import { readFileSync, readdirSync } from 'node:fs'
import { expect, it } from 'vitest'

it('確認用のスクリプトが、普段使いの Google Chrome を起動しない', () => {
  // 画面なしで起動すると、その間、Dock から Chrome を開いてもウィンドウが出なくなる。必ず Playwright 専用のブラウザを使う
  const dir = new URL('./', import.meta.url),
    bad = readdirSync(dir)
      .filter((f) => f.endsWith('.mjs'))
      .filter((f) => {
        const t = readFileSync(new URL(f, dir), 'utf8')
        return t.includes('.launch(') && (!/channel:\s*'chromium'/.test(t) || /channel:\s*['"]chrome|Google Chrome\.app/.test(t))
      })
  expect(bad).toEqual([])
})

it('確認用のスクリプトが、使っている人の本物のマウスを固定しない', () => {
  // 画面を出さないブラウザでも、固定するとカーソルが飛び、別のブラウザで遊んでいる人のマウスが効かなくなる。ページの中だけのまねに替えておく
  const dir = new URL('./', import.meta.url),
    bad = readdirSync(dir)
      .filter((f) => f.endsWith('.mjs'))
      .filter((f) => {
        const t = readFileSync(new URL(f, dir), 'utf8')
        return t.includes('.launch(') && !t.includes('Element.prototype.requestPointerLock =')
      })
  expect(bad).toEqual([])
})
