import type * as THREE from 'three/webgpu'

/** 目標の 1 コマの時間（ms）と、これより粗くはしない細かさ。 */
const SLOW = 19.5,
  FLOOR = 0.7

/** 画面の細かさ（CSS の 1 px あたりの画素の数）。重いときは下げ、しばらく安定していれば少し戻す。 */
export class Quality {
  private scale: number
  private readonly auto: boolean
  /** 重かった段階。これより細かくは、二度と戻さない。 */
  private ceiling: number
  /** 安定して続いた回数。戻した直後は負から始め、その間に重くなったら、戻しすぎとみなす。 */
  private steady = 0

  /** fixed は、URL の ?dpr= で決めた細かさ。null なら自動で変える。 */
  constructor(
    private readonly renderer: THREE.WebGPURenderer,
    private readonly camera: THREE.PerspectiveCamera,
    fixed: string | null,
  ) {
    this.auto = fixed === null
    this.scale = Number(fixed) || Math.min(devicePixelRatio, 1.5)
    this.ceiling = this.scale
    this.apply()
    addEventListener('resize', this.apply)
  }

  /** 今の窓の大きさと細かさで描くようにする。 */
  readonly apply = (): void => {
    this.renderer.setPixelRatio(this.scale)
    this.renderer.setSize(innerWidth, innerHeight)
    this.camera.aspect = innerWidth / innerHeight
  }

  /** 毎コマ呼ぶ。frames は描いたコマの数、ms は 1 コマにかかる時間の平均。90 コマごとに見直す。 */
  update(frames: number, ms: number): void {
    if (!this.auto || frames % 90 !== 0 || frames <= 180) return
    if (ms > SLOW) {
      if (this.steady < 0) this.ceiling = Math.max(FLOOR, this.scale - 0.01)
      if (this.scale > FLOOR) {
        this.scale = Math.max(FLOOR, this.scale * 0.88)
        this.apply()
      }
      this.steady = 0
    } else if (++this.steady >= 6 && this.scale * 1.08 <= this.ceiling) {
      this.scale *= 1.08
      this.apply()
      this.steady = -2
    }
  }
}
