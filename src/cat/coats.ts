/**
 * 猫の毛色。いつも見えている前足・胸・ひげ（paws.ts）が使う。色はすべて線形の反射率。
 * 名前と一言は src/i18n/ に、はじめの画面の顔写真は public/ui/cats/ にある。
 */
import { read } from '../core/files'

export type RGB = [number, number, number]

export interface Coat {
  id: string
  /** 肉球。 */
  pad: RGB
  whisker: RGB
}

const PINK: RGB = [0.62, 0.3, 0.27],
  SNOW: RGB = [0.9, 0.88, 0.85]

/** 選べる毛色。並びは、はじめの画面での順で、毛の色の表（coats.png）の左からの順でもある。 */
export const COATS: Coat[] = [
  { id: 'kijishiro', pad: PINK, whisker: SNOW },
  { id: 'chatora', pad: PINK, whisker: SNOW },
  { id: 'sabashiro', pad: PINK, whisker: SNOW },
  { id: 'mike', pad: PINK, whisker: SNOW },
  { id: 'sabi', pad: [0.085, 0.045, 0.04], whisker: [0.62, 0.58, 0.54] },
  { id: 'kuro', pad: [0.026, 0.02, 0.019], whisker: [0.4, 0.38, 0.36] },
  { id: 'shiro', pad: [0.7, 0.36, 0.33], whisker: SNOW },
  { id: 'hachiware', pad: PINK, whisker: SNOW },
  { id: 'haiiro', pad: [0.15, 0.105, 0.11], whisker: [0.8, 0.8, 0.82] },
  { id: 'point', pad: [0.07, 0.038, 0.033], whisker: [0.82, 0.79, 0.74] },
  { id: 'choumou', pad: PINK, whisker: SNOW },
]
export const coatOf = (id: string | null | undefined): Coat => COATS.find((c) => c.id === id) ?? COATS[0]

/** 毛の色の表の大きさ。縦は足先からの長さ 0〜0.25 m を 40 段と、最後の 1 段が胸。横は足のまわりの角度を 16 に分けたもの。 */
const ROWS = 41,
  COLS = 16
/** 1 種の毛色の表。1 点につき 4 バイトで、赤・緑・青の平方根と、毛ごとのばらつき。 */
export type Paint = Uint8Array

/** 画像 1 枚に、毛色ごとの表が横に並ぶ。上半分が色、下半分がばらつき（灰色）。絵を描く道具で直せる。 */
async function readSheet(): Promise<Paint[]> {
  const im = await createImageBitmap(await read('world/coats.png'), { colorSpaceConversion: 'none' }),
    g = new OffscreenCanvas(im.width, im.height).getContext('2d', { willReadFrequently: true })!
  g.drawImage(im, 0, 0)
  im.close()
  return COATS.map((_, k) => {
    const colour = g.getImageData(k * COLS, 0, COLS, ROWS).data,
      spread = g.getImageData(k * COLS, ROWS, COLS, ROWS).data,
      out = new Uint8Array(colour)
    for (let i = 3; i < out.length; i += 4) out[i] = spread[i - 3]
    return out
  })
}
let sheet: Promise<Paint[]> | null = null
export async function loadPaint(coat: Coat): Promise<Paint> {
  sheet ??= readSheet()
  return (await sheet)[COATS.indexOf(coat)]
}

/** 毛 1 本の色。根もとから先へ変わる。 */
export interface Hair {
  root: RGB
  tip: RGB
}
/** 乱数 0〜1 を、だいたい正規分布に直す。 */
const bell = (r: number) => (((r * 7919) % 1) + ((r * 6101) % 1) + ((r * 4523) % 1) - 1.5) * 2

/** 毛 1 本の色を、表から決める。along は足先からの長さ(m)で 0.3 より大きければ胸、ang は足のまわりの角度、r は毛ごとの乱数。 */
export function pawHair(p: Paint, along: number, ang: number, r: number, out: Hair): void {
  const row = along > 0.3 ? ROWS - 1 : Math.min(ROWS - 2, Math.max(0, Math.floor((along / 0.25) * 40 + ((r * 3571) % 1) - 0.5))),
    col = (Math.floor(((ang + Math.PI) / (2 * Math.PI)) * COLS + ((r * 2801) % 1) - 0.5) + COLS) % COLS,
    i = (row * COLS + col) * 4
  const g = Math.exp(bell(r) * (p[i + 3] / 200) * 1.25),
    at = (k: number, m: number) => {
      const v = p[i + k] / 255
      return Math.min(0.92, v * v * m)
    }
  // 根もとは少し暗い。白い毛ほど差が小さい
  const light = (at(0, g) + at(1, g) + at(2, g)) / 3,
    dim = 0.72 + 0.2 * Math.min(1, light * 1.5)
  for (let k = 0; k < 3; k++) {
    out.tip[k] = at(k, g * 1.04)
    out.root[k] = at(k, Math.sqrt(g)) * dim
  }
}
