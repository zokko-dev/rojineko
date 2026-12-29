import { afterEach, describe, expect, it, vi } from 'vitest'
import { Controls, freak } from '../src/input'

/** 続けて届く動きのうち、受け取った分の合計。 */
const taken = (moves: number[]): number => moves.reduce((s, v, i) => (freak(Math.abs(v), Math.abs(moves[i - 1] ?? 0)) ? s : s + v), 0)

describe('マウス', () => {
  it('素早く横へ振っても、動きを取りこぼさない', () => {
    for (const peak of [300, 700, 1200, 2500]) {
      const swing = Array.from({ length: 14 }, (_, i) => Math.round(peak * Math.sin((Math.PI * (i + 0.5)) / 14)))
      expect(taken(swing)).toBe(swing.reduce((a, b) => a + b, 0))
    }
  })
  it('画面が止まっていた間の動きが、1 つにまとまって届いても捨てない', () => {
    for (const late of [60, 120, 400]) expect(freak(1100, 0, late)).toBe(false)
    expect(freak(3000, 5, 17)).toBe(true)
  })
  it('1 回だけの異常に大きい値は捨てる', () => {
    expect(taken([5, 6, 3000, 5, 6])).toBe(22)
    expect(taken([0, -2000, 0])).toBe(0)
  })
})

describe('キーの割り当て', () => {
  afterEach(() => vi.unstubAllGlobals())
  /** 画面のない所で、キーとマウスを押したことにする。 */
  const hands = () => {
    const heard: Record<string, (e: object) => void> = {},
      el = {} as HTMLElement,
      listen = (type: string, f: (e: object) => void) => void (heard[type] = f)
    vi.stubGlobal('addEventListener', listen)
    vi.stubGlobal('document', { addEventListener: listen, pointerLockElement: el })
    vi.stubGlobal('navigator', {})
    const c = new Controls(el, () => {}),
      send = (type: string, e: object) => heard[type]({ preventDefault() {}, ...e })
    send('pointerlockchange', {})
    return { c, send }
  }

  it('クリックで跳び、スペースは前足だけに使う', () => {
    const { c, send } = hands()
    send('keydown', { code: 'Space' })
    expect(c.poll(0).jump).toBe(false)
    expect(c.paw).toBe(true)
    send('keyup', { code: 'Space' })
    c.poll(0)
    expect(c.paw).toBe(false)
    send('mousedown', { button: 0 })
    expect(c.poll(0).jump).toBe(true)
    expect(c.paw).toBe(false)
  })
  it('1 コマより短いクリックでも跳び、押しっぱなしにはならない', () => {
    const { c, send } = hands()
    send('mousedown', { button: 0 })
    send('mouseup', {})
    expect([0.008, 0.008, 0.05].map((dt) => c.poll(dt).jump)).toEqual([true, true, true])
    expect(c.poll(0.008).jump).toBe(false)
    send('mousedown', { button: 2 })
    expect(c.poll(0.008).jump).toBe(false)
  })
  it('1 コマの間に離したスペースも、前足に届く', () => {
    const { c, send } = hands()
    send('keydown', { code: 'Space' })
    send('keyup', { code: 'Space' })
    c.poll(0)
    expect(c.paw).toBe(true)
  })
  it('左手だけで、鳴く・設定を切り替える・身を低くする', () => {
    const { c, send } = hands(),
      done: string[] = []
    c.onMeow = () => done.push('meow')
    c.onToggle = (id) => done.push(id)
    c.onView = () => done.push('view')
    for (const code of ['KeyE', 'KeyV', 'Digit1', 'Digit2', 'Tab']) send('keydown', { code })
    expect(done).toEqual(['meow', 'view', 'shake', 'dot', 'map'])
    expect(c.poll(0).sneak).toBe(false)
    send('keydown', { code: 'KeyC' })
    expect(c.poll(0).sneak).toBe(true)
  })
})
