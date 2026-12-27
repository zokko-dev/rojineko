import { de } from './de'
import { en } from './en'
import { es } from './es'
import { fr } from './fr'
import { id } from './id'
import { it } from './it'
import { ja, type Text } from './ja'
import { ko } from './ko'
import { ptBR } from './pt-BR'
import { ru } from './ru'
import { th } from './th'
import { tr } from './tr'
import { vi } from './vi'
import { zhHans } from './zh-Hans'
import { zhHant } from './zh-Hant'

export type { Text }
const ENGLISH = { code: 'en', name: 'English', text: en }
/** 選べる言語。並びは、選ぶ欄での順。言語を足すときは、ja.ts と同じ形のファイルを作って、ここに 1 行加える。 */
export const LANGS = [
  ENGLISH,
  { code: 'ja', name: '日本語', text: ja },
  { code: 'ko', name: '한국어', text: ko },
  { code: 'zh-Hans', name: '简体中文', text: zhHans },
  { code: 'zh-Hant', name: '繁體中文', text: zhHant },
  { code: 'fr', name: 'Français', text: fr },
  { code: 'es', name: 'Español', text: es },
  { code: 'pt-BR', name: 'Português (Brasil)', text: ptBR },
  { code: 'de', name: 'Deutsch', text: de },
  { code: 'it', name: 'Italiano', text: it },
  { code: 'ru', name: 'Русский', text: ru },
  { code: 'tr', name: 'Türkçe', text: tr },
  { code: 'id', name: 'Bahasa Indonesia', text: id },
  { code: 'th', name: 'ไทย', text: th },
  { code: 'vi', name: 'Tiếng Việt', text: vi },
]

/** 希望の順に見て、最初に合った言語を返す。どれも合わなければ英語。 */
export function pickLang(wants: readonly (string | null | undefined)[]): string {
  for (const w of wants) {
    const s = (w ?? '').toLowerCase().replaceAll('_', '-'),
      base = s.split('-')[0]
    if (!s) continue
    // 中国語は、文字の指定がなければ地域で決める。台湾・香港・マカオは繁体字
    if (base === 'zh' || base === 'yue') return /hans|-cn|-sg/.test(s) ? 'zh-Hans' : /hant|-tw|-hk|-mo|yue/.test(s) ? 'zh-Hant' : 'zh-Hans'
    const hit = LANGS.find((l) => l.code.toLowerCase() === s) ?? LANGS.find((l) => l.code.split('-')[0] === (base === 'in' ? 'id' : base))
    if (hit) return hit.code
  }
  return ENGLISH.code
}

let now = ENGLISH
const heard: (() => void)[] = []
/** 今の言語の文章。 */
export const t = (): Text => now.text
export const lang = (): string => now.code
export function setLang(code: string): void {
  now = LANGS.find((l) => l.code === code) ?? ENGLISH
  heard.forEach((f) => f())
}
/** 言語が変わったときに呼ばれる。 */
export const onLang = (f: () => void): void => {
  heard.push(f)
}
/** 'do.walk' のような道筋で文章を引く。 */
export const at = (path: string): string =>
  path.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], t()) as string

/** 遊ぶ人に見せる困りごと。detail は調べるときの手がかりで、どの言語でも同じ。 */
export class Trouble extends Error {
  constructor(
    readonly key: keyof Text['err'],
    readonly detail = '',
  ) {
    super(`${key} ${detail}`)
  }
}
