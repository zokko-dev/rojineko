import { unfold, type Net } from './mesh.ts'

/** 組み立てた形。位置は m。 */
export interface Shape {
  pos: Float32Array
  nor: Float32Array
  uv: Float32Array | Uint16Array
  index: Uint32Array
}

/** 読み出した網を、描ける形にする。絵の座標が 0〜1 に収まる物は、場所を取らないように 2 バイトの整数で持つ。 */
export function solid({ step, bits, oct, spots, home, turn, paint, index }: Net): Shape {
  const n = home.length,
    pos = new Float32Array(n * 3),
    nor = new Float32Array(n * 3),
    one = 2 ** bits,
    small = paint.every((v) => v >= 0 && v <= one),
    uv = small ? new Uint16Array(n * 2) : new Float32Array(n * 2)
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) pos[i * 3 + k] = spots[home[i] * 3 + k] * step
    unfold(turn[i * 2], turn[i * 2 + 1], oct, nor, i * 3)
  }
  for (let i = 0; i < n * 2; i++) uv[i] = small ? Math.round((paint[i] / one) * 65535) : paint[i] / one
  return { pos, nor, uv, index }
}
