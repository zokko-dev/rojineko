/** 同時に進める作業の量を抑える。cost はその作業の重さで、合計が room に収まるだけを同時に進める。順番は、頼まれた順。 */
export class Gate {
  private readonly waiting: { cost: number; go: () => void }[] = []
  /** 進めている作業の数と、重さの合計。 */
  private running = 0
  private used = 0
  constructor(private readonly room: number) {}

  async run<T>(job: () => Promise<T>, cost = 1): Promise<T> {
    await new Promise<void>((go) => {
      this.waiting.push({ cost, go })
      this.next()
    })
    try {
      return await job()
    } finally {
      this.running--
      this.used = this.running ? this.used - cost : 0
      this.next()
    }
  }
  private next(): void {
    // room より重い作業は、ほかが全部終わってから、1 つだけで進める
    while (this.waiting.length && (!this.running || this.used + this.waiting[0].cost <= this.room)) {
      const { cost, go } = this.waiting.shift()!
      this.running++
      this.used += cost
      go()
    }
  }
}
