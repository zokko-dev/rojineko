import type { Coat } from './cat/coats'
import { read } from './core/files'
import { LANGS, Trouble, at, lang, onLang, pickLang, setLang, t } from './i18n'

/** 視点。猫の目・後ろから・首輪のカメラ。並びは、キーで切り替える順。 */
export const VIEWS = ['eye', 'behind', 'collar'] as const
export type ViewId = (typeof VIEWS)[number]
export interface Options {
  sensitivity: number
  volume: number
  shake: boolean
  hint: boolean
  view: ViewId
  dot: boolean
  /** 右上の小さい地図。 */
  map: boolean
  coat: string
  /** 選んだ言語。空なら、ブラウザーの言語に合わせる。 */ lang: string
}
/** 遊んでいる最中に、キーで切り替えられる設定。 */
export type Toggle = 'shake' | 'dot' | 'map'
const KEY = 'roji-neko'
/** 床の足あと: 写真の中の位置（%）、大きさ（幅の %）、向き（度）。手前の左から座布団へ、奥ほど小さい。 */
const PRINTS = Array.from({ length: 14 }, (_, i) => {
  const t = i / 13,
    far = 1 - (1 - t) ** 1.25,
    side = i % 2 ? 1 : -1,
    x = 1.5 + 30.5 * far,
    y = 97.5 - 18.2 * far ** 0.86,
    size = 4.6 - 2.3 * far
  return { x: x + side * 0.42 * size * 0.42, y: y + side * 0.34 * size * 0.62, size, turn: 62 + 9 * Math.sin(i * 2.3), look: (i * 5) % 6 }
})
/** ひとこと（t().say）が切り替わる進み具合。 */
const SAY_AT = [0, 0.2, 0.45, 0.68, 0.86, 0.97]
const $ = <T extends HTMLElement>(q: string) => document.querySelector<T>(q)!

/** 設定のチェック欄。地図だけは、地図そのものと id がぶつからないように別の名前。 */
const box = (id: Toggle | 'hint') => $<HTMLInputElement>(id === 'map' ? '#map-on' : `#${id}`)

/** 毛色の名前と一言。 */
const coatText = (c: Coat): string[] => (t().coats as Record<string, string[]>)[c.id]

/** はじめの画面と設定。遊んでいる間は何も重ねない。 */
export class Ui {
  options: Options = {
    sensitivity: 1,
    volume: 0.8,
    shake: false,
    hint: true,
    view: 'eye',
    dot: true,
    map: true,
    coat: 'kijishiro',
    lang: '',
  }
  onStart: () => void = () => {}
  private started = false
  private done = 0
  private awake = false
  // 英語に戻したときは、検索用の題名と日英の説明をそのまま使う。
  private readonly description = $<HTMLMetaElement>('meta[name=description]')
  private readonly pageTitle = document.title
  private readonly pageDescription = this.description.content

  constructor() {
    try {
      const { collar, ...kept } = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Options> & { collar?: boolean }
      Object.assign(this.options, kept)
      // 前の版では、首輪のカメラだけを入り切りしていた
      if (collar && !kept.view) this.options.view = 'collar'
    } catch {
      /* 壊れた設定は使わない */
    }
    const bind = (id: 'sensitivity' | 'volume') => {
      const e = $<HTMLInputElement>(`#${id}`)
      e.value = String(this.options[id])
      e.addEventListener('input', () => {
        this.options[id] = Number(e.value)
        this.save()
      })
    }
    const flag = (id: Toggle | 'hint') => {
      const e = box(id)
      e.checked = this.options[id]
      e.addEventListener('change', () => {
        this.options[id] = e.checked
        this.save()
      })
    }
    bind('sensitivity')
    bind('volume')
    flag('shake')
    flag('hint')
    flag('dot')
    flag('map')
    if (!VIEWS.includes(this.options.view)) this.options.view = 'eye'
    const camera = $<HTMLSelectElement>('#camera')
    camera.value = this.options.view
    camera.addEventListener('change', () => {
      this.options.view = camera.value as ViewId
      this.save()
    })
    const pick = $<HTMLSelectElement>('#lang')
    pick.replaceChildren(
      ...LANGS.map((l) => {
        const o = new Option(l.name, l.code)
        o.lang = l.code
        return o
      }),
    )
    pick.addEventListener('change', () => {
      this.options.lang = pick.value
      this.save()
      setLang(pick.value)
    })
    onLang(() => this.write())
    setLang(pickLang([new URLSearchParams(location.search).get('lang'), this.options.lang, ...navigator.languages]))
    this.marks()
    $('#prints').innerHTML = PRINTS.map(
      (p) =>
        `<i style="--n:${p.look};left:${p.x.toFixed(2)}%;top:${p.y.toFixed(2)}%;width:${p.size.toFixed(2)}%;transform:translate(-50%,-50%) scaleY(.36) rotate(${p.turn.toFixed(0)}deg)"></i>`,
    ).join('')
    $('#start').addEventListener('click', () => this.onStart())
  }

  /** 画面の文章を、今の言語に書き換える。 */
  private write(): void {
    const english = lang() === 'en'
    document.documentElement.lang = lang()
    document.title = english ? this.pageTitle : t().title
    this.description.content = english ? this.pageDescription : t().about
    document.querySelectorAll<HTMLElement>('[data-t]').forEach((e) => {
      e.textContent = at(e.dataset.t!)
    })
    document.querySelectorAll<HTMLElement>('[data-t-label]').forEach((e) => e.setAttribute('aria-label', at(e.dataset.tLabel!)))
    $<HTMLSelectElement>('#lang').value = lang()
    $('#start').textContent = this.started ? t().resume : t().start
    if (!document.body.classList.contains('failed')) $('#saying').textContent = this.saying()
    void this.moveKeys()
  }
  private saying(): string {
    return this.awake ? t().morning : t().say[SAY_AT.findLastIndex((f) => this.done >= f)]
  }
  /** 移動のキーは場所で決めているので、フランスの AZERTY 配列などでは刻印に合わせて Z Q S D と書く。 */
  private async moveKeys(): Promise<void> {
    const code = lang(),
      board = (navigator as Navigator & { keyboard?: { getLayoutMap?: () => Promise<Map<string, string>> } }).keyboard,
      map = await board?.getLayoutMap?.().catch(() => undefined)
    const keys = ['KeyW', 'KeyA', 'KeyS', 'KeyD'].map((k) => map?.get(k)?.toUpperCase() ?? '')
    if (code === lang())
      $('#move-keys').textContent = keys.every((k) => /^[A-Z]$/.test(k)) ? keys.join(' ') : code === 'fr' ? 'Z Q S D' : 'W A S D'
  }

  /** 遊んでいる間に重ねる物（中心の点と地図）の表示を、設定に合わせる。 */
  private marks(): void {
    for (const id of ['dot', 'map'] as const) document.body.classList.toggle(id, this.options[id])
  }
  private save(): void {
    this.marks()
    try {
      localStorage.setItem(KEY, JSON.stringify(this.options))
    } catch {
      /* 保存できなくても遊べる */
    }
  }
  /** 遊んでいる最中に、キーで設定を切り替える。 */
  toggle(id: Toggle): void {
    this.options[id] = !this.options[id]
    box(id).checked = this.options[id]
    this.save()
  }
  /** 次の視点へ切り替える。 */
  turnView(): void {
    this.options.view = VIEWS[(VIEWS.indexOf(this.options.view) + 1) % VIEWS.length]
    $<HTMLSelectElement>('#camera').value = this.options.view
    this.save()
  }
  setCoat(id: string): void {
    this.options.coat = id
    this.save()
    const e = document.querySelector<HTMLInputElement>(`#faces input[value="${id}"]`),
      c = this.coats.find((x) => x.id === id)
    if (e) e.checked = true
    if (c) {
      const [name, note] = coatText(c),
        b = document.createElement('strong')
      b.textContent = name
      $('#about').replaceChildren(b, note)
    }
  }
  private coats: Coat[] = []
  /** 猫選び。顔を並べ、選んだ猫の名前と一言を下に出す。 */
  cats(coats: Coat[], pick: (id: string) => void): void {
    this.coats = coats
    $('#faces').replaceChildren(
      ...coats.map((c) => {
        const l = document.createElement('label'),
          i = document.createElement('input'),
          m = document.createElement('img')
        i.type = 'radio'
        i.name = 'coat'
        i.value = c.id
        i.addEventListener('change', () => pick(c.id))
        void read(`ui/cats/${c.id}.webp`).then((b) => {
          m.src = URL.createObjectURL(b)
        })
        m.width = m.height = 96
        l.append(i, m)
        return l
      }),
    )
    const write = () => {
      $('#faces')
        .querySelectorAll('label')
        .forEach((l, i) => {
          const [name] = coatText(coats[i])
          l.title = name
          l.querySelector('img')!.alt = name
        })
      this.setCoat(this.options.coat)
    }
    if (!coats.some((c) => c.id === this.options.coat)) this.options.coat = coats[0].id
    write()
    onLang(write)
  }
  /** 素材を読み始めてよいかを、読む量を添えて聞く。押されたら進む。 */
  ask(bytes: number): Promise<void> {
    const b = $<HTMLButtonElement>('#fetch')
    b.querySelector('small')!.textContent = `${Math.round(bytes / 1e6)} MB`
    document.body.classList.add('asking')
    b.focus({ preventScroll: true })
    return new Promise((go) =>
      b.addEventListener(
        'click',
        () => {
          document.body.classList.remove('asking')
          go()
        },
        { once: true },
      ),
    )
  }
  /** 読み込みの進み。後戻りはさせない。 */
  progress(f: number): void {
    if (f <= this.done || document.body.classList.contains('failed')) return
    this.done = f
    $('#prints')
      .querySelectorAll('i')
      .forEach((e, i) => e.classList.toggle('on', (i + 1) / PRINTS.length <= f + 0.001))
    const say = this.saying()
    if ($('#saying').textContent !== say) $('#saying').textContent = say
  }
  /** 最初の絵まで描き終わったら、猫が目を覚まして、はじめの画面へ移る。 */
  ready(): void {
    this.progress(1)
    this.awake = true
    $('#saying').textContent = t().morning
    document.body.classList.add('ready')
    $<HTMLButtonElement>('#start').disabled = false
    setTimeout(() => $('#start').focus(), 2300)
  }
  fail(e: unknown): void {
    const key = e instanceof Trouble ? e.key : 'other',
      detail = e instanceof Trouble ? e.detail : ''
    document.body.classList.add('failed')
    $('#saying').textContent = t().err[key] + (detail ? ` (${detail})` : '')
  }
  playing(on: boolean): void {
    document.body.classList.toggle('playing', on)
    if (on) {
      this.started = true
    } else if (this.started) $('#start').textContent = t().resume
  }
}
