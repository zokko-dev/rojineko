import type { Input } from './core/cat'
import type { Toggle } from './ui'

/** 設定を切り替えるキー。 */
const TOGGLES: Record<string, Toggle | undefined> = { Digit1: 'shake', Digit2: 'dot', Tab: 'map' }

/** クリックを、少なくともこの間（秒）は押していることにする。トラックパッドの軽いタップは 1 コマより短く、そのままでは跳ばないことがある。 */
const CLICK = 0.05

/**
 * まれに 1 回だけ届く、異常に大きいマウスの動きか。素早く振ったときは大きい値が続くので、直前の動き last と比べて見分ける。
 * 画面が止まっていた間の動きは、1 つにまとまって届く。前のコマからの時間 late（ms）が長いほど、大きい値を認める。
 */
export const freak = (size: number, last: number, late = 0): boolean => size > Math.max(500, last * 4) * Math.max(1, late / 16)

/** 指でしか操作できない端末か。視点を動かすマウスを捕まえられないので、まだ遊べない。 */
export const touchOnly = (): boolean => !('requestPointerLock' in document.body) || matchMedia('(pointer: coarse)').matches

/**
 * キーボード・マウスとゲームパッド。右手はマウス、左手は W A S D に置いたまま、すべてのキーに届くように決めている。
 * Ctrl は使わない。W と一緒に押すと、Windows ではブラウザーのタブが閉じてしまう。
 */
export class Controls {
  readonly state: Input = { x: 0, y: 0, sprint: false, jump: false, sneak: false }
  lookX = 0
  lookY = 0
  sensitivity = 1
  locked = false
  /** 自動操作（確認用）。 */
  script: (Partial<Input> & { paw?: boolean }) | null = null
  onMeow: () => void = () => {}
  onToggle: (id: Toggle) => void = () => {}
  /** 視点を切り替える。V、ゲームパッドは Y。 */
  onView: () => void = () => {}
  /** 前足のボタンを押しているか。スペース、ゲームパッドは X。 */
  paw = false
  /** 1 コマの間に押して離されても、取りこぼさないための印。 */
  private tapped = false
  private readonly keys = new Set<string>()
  private mouseJump = false
  private padView = false
  /** 直前のクリックの、残りの時間（秒）。 */
  private click = 0
  /** 直前に届いたマウスの動きの大きさと、前のコマで読んだ時刻（ms）。 */
  private pace = 0
  private polled = 0

  constructor(
    private readonly el: HTMLElement,
    onLock: (on: boolean) => void,
  ) {
    addEventListener('keydown', (e) => {
      if (!this.locked) return
      if (['Space', 'Tab', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault()
      if (!e.repeat) this.press(e)
      this.keys.add(e.code)
    })
    addEventListener('keyup', (e) => {
      this.keys.delete(e.code)
    })
    addEventListener('blur', () => {
      this.keys.clear()
      this.mouseJump = false
    })
    addEventListener('mousemove', (e) => {
      if (!this.locked) return
      const size = Math.max(Math.abs(e.movementX), Math.abs(e.movementY)),
        skip = freak(size, this.pace, performance.now() - this.polled)
      this.pace = size
      if (skip) return
      this.lookX += e.movementX * 0.0021 * this.sensitivity
      this.lookY += e.movementY * 0.0021 * this.sensitivity
    })
    addEventListener('mousedown', (e) => {
      if (!this.locked) return
      e.preventDefault()
      if (e.button !== 0) return
      this.mouseJump = true
      this.click = CLICK
    })
    addEventListener('contextmenu', (e) => {
      if (this.locked) e.preventDefault()
    })
    addEventListener('mouseup', () => {
      this.mouseJump = false
    })
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === el
      if (!this.locked) this.keys.clear()
      onLock(this.locked)
    })
  }

  /** 押した瞬間に 1 回だけ働くキー。 */
  private press(e: KeyboardEvent): void {
    const flag = TOGGLES[e.code]
    if (flag) this.onToggle(flag)
    if (e.code === 'KeyE') this.onMeow()
    if (e.code === 'KeyV') this.onView()
    if (e.code === 'Space') this.tap()
  }

  /** 前足のボタンを、短く 1 回押す。 */
  tap(): void {
    this.tapped = true
  }

  async lock(): Promise<void> {
    try {
      await (this.el.requestPointerLock({ unadjustedMovement: true }) as unknown as Promise<void>)
    } catch {
      await (this.el.requestPointerLock() as unknown as Promise<void>)
    }
  }

  poll(dt: number): Input {
    this.polled = performance.now()
    const k = this.keys,
      s = this.state,
      on = (...c: string[]) => c.some((x) => k.has(x))
    s.x = (on('KeyD', 'ArrowRight') ? 1 : 0) - (on('KeyA', 'ArrowLeft') ? 1 : 0)
    s.y = (on('KeyW', 'ArrowUp') ? 1 : 0) - (on('KeyS', 'ArrowDown') ? 1 : 0)
    s.sprint = on('ShiftLeft', 'ShiftRight')
    s.jump = this.mouseJump || this.click > 0
    this.click -= dt
    s.sneak = on('KeyC')
    this.paw = on('Space') || this.tapped || !!this.script?.paw
    this.tapped = false
    const pad = navigator.getGamepads?.().find((p) => p?.connected && p.mapping === 'standard')
    if (pad) {
      const dz = (v: number) => (Math.abs(v) < 0.14 ? 0 : (v - Math.sign(v) * 0.14) / 0.86),
        [lx, ly, rx, ry] = pad.axes.map(dz)
      if (lx || ly) {
        s.x = lx
        s.y = -ly
      }
      this.lookX += rx * Math.abs(rx) * dt * 3.6 * this.sensitivity
      this.lookY += ry * Math.abs(ry) * dt * 2.4 * this.sensitivity
      s.sprint ||= pad.buttons[7].pressed || pad.buttons[10].pressed
      s.jump ||= pad.buttons[0].pressed
      s.sneak ||= pad.buttons[1].pressed
      this.paw ||= pad.buttons[2].pressed
      if (pad.buttons[3].pressed && !this.padView) this.onView()
      this.padView = pad.buttons[3].pressed
    }
    if (this.script) {
      const { paw: _, ...move } = this.script
      Object.assign(s, { x: 0, y: 0, sprint: false, jump: false, sneak: false }, move)
    }
    return s
  }
}
