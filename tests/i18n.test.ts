import { expect, it } from 'vitest'
import { COATS } from '../src/cat/coats'
import { LANGS, lang, pickLang, setLang } from '../src/i18n'
import { ja } from '../src/i18n/ja'

/** 入れ子の文章を、道筋と中身の組に平らにする。 */
const flat = (o: unknown, path = ''): [string, string][] =>
  typeof o === 'string' ? [[path, o]] : Object.entries(o as object).flatMap(([k, v]) => flat(v, path ? `${path}.${k}` : k))
const base = flat(ja)

it('言語を選ぶ前と、指定した言語がないときは英語', () => {
  expect(lang()).toBe('en')
  setLang('ja')
  expect(lang()).toBe('ja')
  setLang('unknown')
  expect(lang()).toBe('en')
})

it.each(LANGS.map((l) => [l.code, l] as const))('%s: 文章がそろっている', (code, l) => {
  const m = new Map(flat(l.text))
  expect([...m.keys()].sort()).toEqual(base.map(([k]) => k).sort())
  for (const [k] of base) {
    const v = m.get(k)!
    expect(v.trim(), k).toBe(v)
    expect(v.length, k).toBeGreaterThan(0)
    if (code !== 'ja') expect(v, `${k} に、かなが残っている`).not.toMatch(/[\u3041-\u3096\u30a1-\u30fa]/)
    if (!['ja', 'zh-Hans', 'zh-Hant'].includes(code)) expect(v, `${k} に、漢字が残っている`).not.toMatch(/[\u4e00-\u9fff]/)
  }
})
it('簡体字と繁体字が混ざっていない', () => {
  const all = (c: string) =>
    flat(LANGS.find((l) => l.code === c)!.text)
      .map(([, v]) => v)
      .join('')
  expect(all('zh-Hans')).not.toMatch(/[貓貝開關個來還這長時會過電覽請載儲檔們體頭點圍牆銀鬚寶藍]/)
  expect(all('zh-Hant')).not.toMatch(/[猫贝开关个来还这长时会过电览请载储档们体头点围墙银须宝蓝]/)
})
it('どの毛色にも、名前と一言がある', () => {
  for (const l of LANGS) for (const c of COATS) expect(l.text.coats, `${l.code} ${c.id}`).toHaveProperty(c.id)
})
it('ブラウザーの言語から選ぶ', () => {
  const cases: [string[], string][] = [
    [['ja-JP'], 'ja'],
    [['en-GB', 'ja'], 'en'],
    [['zh-TW'], 'zh-Hant'],
    [['zh-HK'], 'zh-Hant'],
    [['zh-Hant-TW'], 'zh-Hant'],
    [['zh-CN'], 'zh-Hans'],
    [['zh'], 'zh-Hans'],
    [['zh-Hans-HK'], 'zh-Hans'],
    [['pt-PT'], 'pt-BR'],
    [['pt'], 'pt-BR'],
    [['fr-CA'], 'fr'],
    [['es-419'], 'es'],
    [['ko'], 'ko'],
    [['in'], 'id'],
    [['id-ID'], 'id'],
    [['sv-SE', 'de-AT'], 'de'],
    [['sv'], 'en'],
    [[], 'en'],
  ]
  for (const [want, code] of cases) expect(pickLang(want), want.join()).toBe(code)
  expect(pickLang([null, '', 'ko', 'ja']), '選んだ言語を先に見る').toBe('ko')
})
