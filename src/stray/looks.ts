/** 町の猫の毛色。毛色ごとの絵（public/tex/cat-*_c.avif）は pipeline/cats/coats.mjs が作る。 */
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
export const LOOKS = {
  chatora: { iris: COPPER },
  kijishiro: { iris: AMBER },
  sabashiro: { iris: GREEN },
  mike: { iris: AMBER },
} as const satisfies Record<string, { iris: Ramp }>
export type Coat = keyof typeof LOOKS
