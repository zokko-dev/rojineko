/** ばね。w が大きいほど張りがあり、z が小さいほど行き過ぎて揺れが残る。 */
export class Spring {
  x = 0
  v = 0
  /** rate は 1 秒を何回に刻んで計算するか。 */
  constructor(private readonly rate: number) {}
  to(target: number, w: number, z: number, dt: number): number {
    const n = Math.max(1, Math.ceil(dt * this.rate)),
      h = dt / n
    for (let i = 0; i < n; i++) {
      this.v += (w * w * (target - this.x) - 2 * z * w * this.v) * h
      this.x += this.v * h
    }
    return this.x
  }
}
