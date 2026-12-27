// 試験で使う、猫の操作と、小さな舞台の部品。面は、三角形の頂点を x, y, z の順に並べた数の列で表す。
import type { Input } from '../src/core/cat'
import { Collider } from '../src/core/collider'

/** 何もしない操作。{ ...idle, y: 1 } のように、使うところだけを変える。 */
export const idle: Input = { x: 0, y: 0, sprint: false, jump: false, sneak: false }

/** 高さ y の、水平な長方形。 */
export const quad = (x0: number, x1: number, y: number, z0: number, z1: number): number[] => [
  x0,
  y,
  z0,
  x0,
  y,
  z1,
  x1,
  y,
  z1,
  x0,
  y,
  z0,
  x1,
  y,
  z1,
  x1,
  y,
  z0,
]

/** (ax, az) から (bx, bz) へ、床から高さ h まで立つ壁。 */
export const upright = (ax: number, az: number, bx: number, bz: number, h: number): number[] => [
  ax,
  0,
  az,
  bx,
  0,
  bz,
  bx,
  h,
  bz,
  ax,
  0,
  az,
  bx,
  h,
  bz,
  ax,
  h,
  az,
]

/** 上面と四方の面を持つ、高さ h の台。 */
export const block = (x0: number, x1: number, h: number, z0: number, z1: number): number[] =>
  [
    quad(x0, x1, h, z0, z1),
    upright(x0, z0, x1, z0, h),
    upright(x1, z0, x1, z1, h),
    upright(x1, z1, x0, z1, h),
    upright(x0, z1, x0, z0, h),
  ].flat()

/** 面を集めた、すべてコンクリートの舞台。 */
export function stageOf(...faces: number[][]): Collider {
  const p = new Float32Array(faces.flat())
  return new Collider(p, new Uint8Array(p.length / 9), ['concrete'])
}
