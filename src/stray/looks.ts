/** 猫の毛色。毛色ごとの絵（public/tex/cat-*_c.avif）は pipeline/cats/coats.mjs が作る。 */
type RGB = readonly [number, number, number]
/** 虹彩の色（線形）。黒目のまわり → 中ほど → ふち。 */
type Ramp = readonly [RGB, RGB, RGB]

const AMBER: Ramp = [
    [0.46, 0.34, 0.09],
    [0.52, 0.3, 0.06],
    [0.24, 0.12, 0.03],
  ],
  GREEN: Ramp = [
    [0.43, 0.44, 0.12],
    [0.24, 0.36, 0.1],
    [0.09, 0.17, 0.05],
  ],
  COPPER: Ramp = [
    [0.6, 0.25, 0.04],
    [0.48, 0.13, 0.02],
    [0.2, 0.05, 0.01],
  ]
const YELLOW: Ramp = [
    [0.58, 0.44, 0.1],
    [0.62, 0.42, 0.07],
    [0.3, 0.18, 0.03],
  ],
  EMERALD: Ramp = [
    [0.26, 0.42, 0.16],
    [0.12, 0.34, 0.12],
    [0.04, 0.15, 0.06],
  ],
  BLUE: Ramp = [
    [0.3, 0.46, 0.62],
    [0.16, 0.32, 0.55],
    [0.05, 0.12, 0.26],
  ]
/** 毛色ごとの、目とひげの色。名前は src/cat/coats.ts と同じ。 */
export const LOOKS = {
  chatora: { iris: COPPER, whisker: 0.55 },
  kijishiro: { iris: AMBER, whisker: 0.55 },
  sabashiro: { iris: GREEN, whisker: 0.55 },
  mike: { iris: AMBER, whisker: 0.55 },
  kuro: { iris: YELLOW, whisker: 0.16 },
  shiro: { iris: BLUE, whisker: 0.55 },
  hachiware: { iris: GREEN, whisker: 0.55 },
  haiiro: { iris: EMERALD, whisker: 0.45 },
} as const satisfies Record<string, { iris: Ramp; whisker: number }>
export type Coat = keyof typeof LOOKS
export const isCoat = (id: string): id is Coat => id in LOOKS
