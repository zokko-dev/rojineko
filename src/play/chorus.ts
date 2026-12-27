import type { Vector3 } from 'three'

/** 姿を見せずに鳴く鳥のいる所。 */
export interface VoiceDef {
  kind: 'sparrow' | 'dove' | 'tit'
  at: [number, number, number]
}

/** 鳴き終わってから次に鳴くまでの、おおよその秒数（短いときと長いとき）。 */
const REST: Record<VoiceDef['kind'], [number, number]> = { sparrow: [14, 50], dove: [38, 110], tit: [26, 80] }
/** 別の場所どうしでも、これより続けては鳴かない（秒）。 */
const GAP = 4.5
/** これより近くに猫がいる間は、黙っている（m）。 */
const SHY = 9

/** 遠くの鳥が、いつどこで鳴くかを決める。音にも描画にも触れない。 */
export class Chorus {
  private readonly wait: number[]
  private gap = 3

  constructor(
    readonly defs: VoiceDef[],
    private readonly rnd: () => number,
  ) {
    this.wait = defs.map((d) => rnd() * REST[d.kind][1] * 0.6)
  }

  update(dt: number, cat: Vector3, sing: (d: VoiceDef) => void): void {
    this.gap -= dt
    this.defs.forEach((d, i) => {
      this.wait[i] -= dt
      if (this.wait[i] > 0 || this.gap > 0) return
      const [a, b] = REST[d.kind],
        near = (cat.x - d.at[0]) ** 2 + (cat.y - d.at[1]) ** 2 + (cat.z - d.at[2]) ** 2 < SHY * SHY
      // 続けて何度か鳴くこともあれば、長く黙ることもある
      this.wait[i] = near ? 6 : this.rnd() < 0.3 ? a * (0.35 + 0.4 * this.rnd()) : a + (b - a) * this.rnd()
      if (near) return
      this.gap = GAP * (0.8 + 0.8 * this.rnd())
      sing(d)
    })
  }
}
