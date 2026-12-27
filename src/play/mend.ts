/** 猫がこの距離（m）より遠くにいる間だけ、荒らした跡の時計が進む。 */
export const AWAY = 40
/** 遠くにいて見えない時間が、合わせてこの秒数になったら、もとに戻す。 */
export const HEAL = 180

/**
 * 荒らした跡が、もとに戻るまでの時計。だれかが片付けたように、猫の知らない間に戻る。
 * 近くへ戻ってくると、はじめから数え直す。遠くから見えている間は、止まって待つ。
 */
export class Mend {
  private t = 0

  /** distance は猫までの距離（m）、seen は画面に写っているか。戻してよいときに true。 */
  due(dt: number, distance: number, seen: boolean): boolean {
    if (distance < AWAY) this.t = 0
    else if (!seen) this.t += dt
    if (this.t < HEAL) return false
    this.t = 0
    return true
  }
}
