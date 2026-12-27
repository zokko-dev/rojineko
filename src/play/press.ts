/** 前足のボタンを押してから、これより早く離せば「はたく」、押し続ければ「そっと押す」になる（秒）。 */
export const HOLD = 0.17

/** raise 前足を上げる / strike はたく / press そっと押し始める / leave 押すのをやめる。 */
export type Act = 'raise' | 'strike' | 'press' | 'leave'

/**
 * 前足のボタンの、短い押しと長い押しを分ける。
 * 押した瞬間に前足が上がるので、どちらになるかを待つ間も、遅れては見えない。
 */
export class Press {
  /** 押してからの秒数。押していないときは負。 */
  private t = -1

  /** そっと押している最中。 */
  get pressing(): boolean {
    return this.t >= HOLD
  }

  /** held はボタンを押しているか。何かが始まるコマにだけ、その名前を返す。 */
  update(dt: number, held: boolean): Act | null {
    const was = this.t
    this.t = held ? (was < 0 ? 0 : was + dt) : -1
    if (held) return was < 0 ? 'raise' : was < HOLD && this.pressing ? 'press' : null
    return was < 0 ? null : was < HOLD ? 'strike' : 'leave'
  }
}
