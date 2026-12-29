// 毛色ごとの絵。毛の色の式は、cat-3d の coatColor（web/src/cat/CatMaterials.ts）を、毛を絵に焼いた低画質版の分だけ写した物。
/** 毛色ごとの絵の一辺と、毛筋の絵の一辺（画素）。 */
export const SIZE = 1024,
  FINE = 2048
/** 毛の明るさ。cat-3d の光で合わせた色を、この町の光に合わせる。 */
const DIM = 0.78
const NAMES = ['root', 'body', 'black', 'tip', 'tan', 'ochre', 'pale', 'rust', 'w_root', 'w'],
  LUMA = [0.2126, 0.7152, 0.0722]

const clamp = (x) => Math.min(1, Math.max(0, x)),
  ss = (a, b, x) => {
    const t = clamp((x - a) / (b - a))
    return t * t * (3 - 2 * t)
  },
  mix = (a, b, t) => a + (b - a) * t,
  mix3 = (a, b, t) => a.map((v, i) => mix(v, b[i], t)),
  luma = (c) => c[0] * LUMA[0] + c[1] * LUMA[1] + c[2] * LUMA[2]
export const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4),
  toSrgb = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)

/** キジの色から、サバ（銀色がかった灰色）の色を作る。cat-3d にはない毛色で、前からこの町にいる。 */
const silver = (palette) =>
  Object.fromEntries(
    NAMES.slice(0, 8).map((k) => {
      const l = luma(palette[k]) * (k === 'black' || k === 'tip' ? 0.9 : 1.25)
      return [k, [l * 0.985, l, l * 1.045]]
    }),
  )

/** 0〜255 の色から、線形の色へ。 */
const rgb = (...c) => c.map((v) => toLinear(v / 255))
/** 縞の薄い、一色に近い毛。light・mid・dark は、毛先・地・縞の色。 */
const plain = (light, mid, dark) => ({
  root: light,
  body: mid,
  black: dark,
  tip: mix3(mid, dark, 0.4),
  tan: mid,
  ochre: mid,
  pale: light,
  rust: mix3(mid, dark, 0.2),
})

/** 猫の毛色。名前は src/cat/coats.ts と同じ。町の猫も、この中から使う。値の意味は、cat-3d の CatConfig.ts の COATS と同じ。 */
export const coats = (COATS, palette) => ({
  chatora: { ...COATS.chatora, vivid: 1.02 },
  kijishiro: COATS.kijishiro,
  sabashiro: { ...COATS.kijishiro, base: silver(palette) },
  mike: COATS.mike,
  kuro: COATS.black,
  shiro: COATS.white,
  hachiware: COATS.hachiware,
  haiiro: { ...COATS.black, base: plain(rgb(142, 146, 156), rgb(98, 103, 114), rgb(72, 76, 86)), stripe: 0.3, skin: [0.2, 0.19, 0.21] },
})

/** 毛の色。t は根もと 0 → 先 1、u は明るい帯のある毛（-1）かない毛（2）か。 */
function hair(coat, palette, p, u, t) {
  const second = coat.second ? ss(0.46, 0.54, p.hue) : 0,
    pick = (k) => mix3(coat.base[k] ?? palette[k], (coat.second ?? coat.base)[k] ?? palette[k], second),
    [root, body, black, tip, tan, ochre, pale, rust, wRoot, w] = NAMES.map(pick),
    d = clamp(p.dark * coat.stripe),
    white = Math.max(
      p.white * coat.white[0],
      ss(0.4, 0.6, p.hachi) * coat.white[1],
      ss(0.56, 0.44, p.patch) * coat.white[2],
      coat.white[3],
    ),
    band = mix3(mix3(mix3(tan, ochre, p.warm), pale, p.lite * 0.8), rust, p.rust * 0.85),
    share = (1 - ss(0.08, 0.74, d) * 0.9) * (p.lite * 0.16 + 0.84),
    wide = 0.15 * (1 - d * 0.5),
    at = 0.69 - p.lite * 0.05,
    lit = ss(-0.08, 0.08, share - u) * ss(at - wide - 0.05, at - wide + 0.06, t) * ss(at + wide + 0.06, at + wide - 0.03, t),
    low = mix3(
      mix3(root, mix3(body, band, p.lite * 0.3 + p.rust * 0.25 + 0.22), ss(0.08, 0.36, t)),
      black,
      ss(0.1, 0.75, d) * ss(0.02, 0.3, t),
    ),
    fur = mix3(mix3(low, tip, ss(0.72, 0.95, t) * (1 - p.lite * 0.75)), band, clamp(lit))
  return mix3(fur, mix3(wRoot, w, ss(0, 0.5, t)), ss(0.35, 0.65, white)).map((v) => Math.min(0.93, Math.max(0.002, v)))
}

/** 毛色ごとの絵（0〜255 の色）と、毛筋の絵（0〜255 の灰色。128 で、色をそのまま使う）。 */
export async function paint(cat, config) {
  const [a, b, c, skin, surface, mask, fine] = await Promise.all([
      ...['coat0', 'coat1', 'coat2', 'skin', 'surface', 'mask'].map((n) => cat.image(n, SIZE)),
      cat.image('mask', FINE),
    ]),
    list = coats(config.COATS, cat.palette),
    colors = Object.fromEntries(Object.keys(list).map((k) => [k, new Uint8Array(SIZE * SIZE * 3)]))
  for (let i = 0; i < SIZE * SIZE * 3; i += 3) {
    const p = {
        dark: a[i],
        white: a[i + 1],
        lite: a[i + 2],
        warm: b[i],
        patch: b[i + 1],
        hue: b[i + 2],
        hachi: c[i],
        rust: c[i + 1] * config.RUST,
      },
      open = surface[i],
      thin = surface[i + 2],
      hairy = ss(0.15, 0.6, mask[i + 2]),
      bare = [0, 1, 2].map((k) => toLinear(skin[i + k])),
      grey = luma(bare)
    // 耳の中は、奥ほど暗いくぼみで、細いうぶ毛に覆われて白っぽくくすむ
    const ear = mix3(
        mix3([grey, grey, grey], bare, 0.62).map((v) => v * (open ** 1.5 * 0.75 + 0.3)),
        [0.42, 0.36, 0.31].map((v) => v * (open * 0.6 + 0.4)),
        ss(0.42, 0.72, mask[i]) * 0.5,
      ),
      flesh = mix3(bare, ear, ss(0.01, 0.2, thin))
    for (const [name, coat] of Object.entries(list)) {
      let color = flesh.map((v, k) => v * mix(1, coat.skin[k], mix(0.93, 0.62, thin)))
      if (hairy > 0) {
        const share = (1 - ss(0.08, 0.74, p.dark * coat.stripe) * 0.9) * (p.lite * 0.16 + 0.84),
          fur = mix3(hair(coat, cat.palette, p, 2, 0.62), hair(coat, cat.palette, p, -1, 0.69), share * 0.62),
          l = luma(fur)
        // この町の強い日なたで白く飛ばないよう、毛の間に落ちる影のぶん暗くする。黒は、とくに深く沈める
        color = mix3(
          color,
          fur.map((v) => Math.max(0, mix(l, v, coat.vivid ?? 0.92)) * DIM * mix(0.5, 1, ss(0.005, 0.06, l)) + 0.002),
          hairy,
        )
      }
      // 指の溝や、足の付け根のくぼみ
      color.forEach((v, k) => (colors[name][i + k] = Math.round(255 * clamp(toSrgb(v * mix(0.45, 1, open))))))
    }
  }
  const grain = new Uint8Array(FINE * FINE)
  for (let i = 0; i < grain.length; i++) grain[i] = Math.round(127.5 * mix(1, (fine[i * 3] * 2) ** 1.4, ss(0.15, 0.6, fine[i * 3 + 2])))
  return { colors, grain }
}
