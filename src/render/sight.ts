import type { Vector3 } from 'three'
import { clamp } from '../core/math'
import type { WorldInfo } from './assets'
import VIEW from './sightgrid.json'

/** その場所から見える区画の表。塀や家の向こうの、見えない区画を描かずに済ませる。表は pipeline/visible.mjs が、同じ升目（sightgrid.json）で作る。 */
export class Sight {
  /** 区画ごとに、見えるなら 1。 */
  readonly seen: Uint8Array
  private readonly nx: number
  private readonly nz: number
  private readonly bytes: number
  private last = -2

  constructor(
    private readonly bits: Uint8Array,
    private readonly L: WorldInfo['limit'],
    private readonly C: WorldInfo['cells'],
  ) {
    this.seen = new Uint8Array(C.n).fill(1)
    this.nx = Math.ceil((L.x1 - L.x0) / VIEW.d)
    this.nz = Math.ceil((L.z1 - L.z0) / VIEW.d)
    this.bytes = Math.ceil(C.n / 8)
    const size = this.nx * this.nz * (VIEW.layers.length - 1) * this.bytes
    if (bits.length !== size) throw new Error(`vis.bin の大きさが町の範囲と合わない（${bits.length} バイト。正しくは ${size}）`)
  }

  /** 位置から区画の番号（下の段）。上の段は +1。 */
  cell(x: number, z: number): number {
    const { C } = this,
      k = (v: number, o: number, n: number) => clamp(Math.floor((v - o) / C.d), 0, n - 1)
    return (k(x, C.x0, C.nx) + k(-z, C.y0, C.ny) * C.nx) * 2
  }

  /** 位置から表の番号。範囲の外なら -1。 */
  private at(p: Vector3): number {
    const { L, nx, nz } = this,
      ix = Math.floor((p.x - L.x0) / VIEW.d),
      iz = Math.floor((p.z - L.z0) / VIEW.d)
    const layer = p.y < 0 ? 0 : VIEW.layers.findIndex((y, i) => p.y >= y && p.y < (VIEW.layers[i + 1] ?? -1))
    return ix < 0 || iz < 0 || ix >= nx || iz >= nz || layer < 0 ? -1 : (layer * nz + iz) * nx + ix
  }

  update(p: Vector3): void {
    const q = this.at(p)
    if (q === this.last) return
    this.last = q
    if (q < 0) {
      this.seen.fill(1)
      return
    } // 範囲の外や、ずっと高い所からは全部を見せる
    for (let i = 0; i < this.C.n; i++) this.seen[i] = (this.bits[q * this.bytes + (i >> 3)] >> (i & 7)) & 1
  }
}
