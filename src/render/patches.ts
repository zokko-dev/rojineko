/** 平面での範囲。x0, y0, x1, y1。 */
export type Rect = [number, number, number, number]

/** 1 フレームに描き直す範囲の数と、合わせた広さ（m²）の上限。 */
export const MOST = 4,
  WIDEST = 40
const areaOf = ([x0, y0, x1, y1]: Rect): number => (x1 - x0) * (y1 - y0)

/** 描き直す範囲の順番待ち。重なる範囲はまとめ、上限を超えた分は次のフレームに回す。 */
export class Patches {
  private list: Rect[] = []

  add(rect: Rect): void {
    let a = rect
    this.list = this.list.filter((b) => {
      const both: Rect = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])],
        apart = b[0] > a[2] || b[2] < a[0] || b[1] > a[3] || b[3] < a[1]
      if (apart || areaOf(both) > WIDEST) return true
      a = both
      return false
    })
    this.list.push(a)
  }

  /** このフレームで描き直す範囲を、古い順に取り出す。 */
  take(): Rect[] {
    const out: Rect[] = []
    let area = 0
    while (this.list.length && out.length < MOST) {
      area += areaOf(this.list[0])
      if (out.length && area > WIDEST) break
      out.push(this.list.shift()!)
    }
    return out
  }

  clear(): void {
    this.list.length = 0
  }
}
