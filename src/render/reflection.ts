/** 映り込みに使う、全天の空。空の絵を縮めて作るので、配らない。 */
import { halves } from './probes.ts'

/** 出来上がりの大きさ（画素）。 */
export const WIDE = 256,
  HIGH = 128
/** 空の絵（sky.webp）の、いちばん明るい画素の明るさ。絵の値は、明るさの平方根。pipeline/export.py の sky と同じ値にする。 */
export const BRIGHTEST = 9
/** 地面の色と、地平線から下で、空の色から地面の色へ移る幅（ラジアン）。 */
const GROUND = [0.3, 0.28, 0.25],
  FADE = 0.12

/**
 * 空の絵を、明るさの平均で縮める。strip は、縮めた絵の上から y 段目にあたる、元の絵の横長の切れ端（1 画素 4 バイト）を返す。
 * rows はその段数で、天頂から地平線の少し下まで。その下には、いちばん下の段を続ける。戻り値は 16 ビットの小数で、下の段から並ぶ。
 */
export function shrink(strip: (y: number) => Uint8ClampedArray, rows: number): Uint16Array<ArrayBuffer> {
  const out = new Float32Array(WIDE * HIGH * 4).fill(1),
    light = new Float64Array(WIDE * 3)
  for (let y = 0; y < HIGH; y++) {
    if (y < rows) {
      const pixels = strip(y),
        count = pixels.length / 4,
        size = Math.sqrt(count / WIDE), // 1 画素に縮める正方形の一辺
        width = WIDE * size
      light.fill(0)
      for (let i = 0; i < count; i++) {
        const x = Math.floor((i % width) / size)
        for (let c = 0; c < 3; c++) light[x * 3 + c] += pixels[i * 4 + c] ** 2
      }
      for (let i = 0; i < light.length; i++) light[i] *= BRIGHTEST / (255 * size) ** 2
    }
    const down = (y / (HIGH - 1) - 0.5) * Math.PI,
      ground = Math.min(Math.max(down / FADE, 0), 1)
    for (let x = 0; x < WIDE; x++)
      for (let c = 0; c < 3; c++) out[((HIGH - 1 - y) * WIDE + x) * 4 + c] = light[x * 3 + c] * (1 - ground) + GROUND[c] * ground
  }
  return halves(out)
}

/** 空の絵のファイルから、映り込みに使う空を作る。 */
export async function reflection(file: Blob): Promise<Uint16Array<ArrayBuffer>> {
  const image = await createImageBitmap(file, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }),
    { width, height } = image,
    size = width / WIDE,
    // 絵を丸ごと写すと重いので、1 段ずつ読む
    brush = new OffscreenCanvas(width, size).getContext('2d', { willReadFrequently: true })!
  if (size % 1) throw new Error(`空の絵の横幅 ${width} が、${WIDE} で割り切れない`)
  const made = shrink(
    (y) => {
      brush.drawImage(image, 0, -y * size)
      return brush.getImageData(0, 0, width, size).data
    },
    Math.floor(height / size),
  )
  image.close()
  return made
}
