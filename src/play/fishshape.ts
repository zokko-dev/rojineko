import * as THREE from 'three/webgpu'

/** 魚の種類。aji は青い背の細い魚、tai は赤く体高のある魚、dry は煮干し。 */
export type FishKind = 'aji' | 'tai' | 'dry'

/** 口先から尾の付け根までの断面。at は位置（0〜1）、back・belly・thick は、背側・腹側の高さと、厚みの半分。体の長さを 1 とする。 */
const SECTIONS = [
  { at: 0.0, back: 0.006, belly: 0.01, thick: 0.007 },
  { at: 0.02, back: 0.028, belly: 0.03, thick: 0.021 },
  { at: 0.06, back: 0.053, belly: 0.054, thick: 0.037 },
  { at: 0.12, back: 0.079, belly: 0.077, thick: 0.051 },
  { at: 0.19, back: 0.099, belly: 0.096, thick: 0.061 },
  { at: 0.3, back: 0.114, belly: 0.114, thick: 0.066 },
  { at: 0.42, back: 0.112, belly: 0.114, thick: 0.064 },
  { at: 0.55, back: 0.094, belly: 0.094, thick: 0.053 },
  { at: 0.67, back: 0.066, belly: 0.066, thick: 0.037 },
  { at: 0.78, back: 0.038, belly: 0.038, thick: 0.021 },
  { at: 0.87, back: 0.022, belly: 0.022, thick: 0.01 },
]
/** 種類ごとの、体の高さと厚みの倍率。 */
const BUILD: Record<FishKind, [high: number, thick: number]> = { aji: [1, 1], tai: [1.55, 1.12], dry: [0.78, 0.62] }
/** えらぶたの後ろの縁の位置と、そこで落ちる段の高さ（厚みに対する割合）。 */
export const GILL = 0.225
const STEP = 0.075
/** 目の、中心の位置（at と、体の高さのうち背側への割合）と、半径。 */
export const EYE = { at: 0.092, up: 0.27, r: 0.0205 }

type Vec = [number, number, number]
interface Mesh {
  pos: number[]
  uv: number[]
  idx: number[]
}

/** 断面の表の間を、なめらかにつなぐ。 */
function section(at: number): { back: number; belly: number; thick: number } {
  const i = Math.max(
      1,
      SECTIONS.findIndex((s) => s.at >= at),
    ),
    [a, b, c, d] = [i - 2, i - 1, i, i + 1].map((k) => SECTIONS[Math.min(SECTIONS.length - 1, Math.max(0, k))]),
    f = (at - b.at) / (c.at - b.at),
    mix = (k: 'back' | 'belly' | 'thick'): number => {
      const m0 = ((c[k] - a[k]) / (c.at - a.at || 1)) * (c.at - b.at),
        m1 = ((d[k] - b[k]) / (d.at - b.at || 1)) * (c.at - b.at),
        f2 = f * f,
        f3 = f2 * f
      return b[k] * (2 * f3 - 3 * f2 + 1) + m0 * (f3 - 2 * f2 + f) + c[k] * (3 * f2 - 2 * f3) + m1 * (f3 - f2)
    }
  return { back: mix('back'), belly: mix('belly'), thick: mix('thick') }
}

/** 縦横に並んだ点を面にして足す。 */
function sheet(m: Mesh, rows: number, cols: number, at: (i: number, j: number) => [Vec, [number, number]]): void {
  const base = m.pos.length / 3
  for (let i = 0; i <= rows; i++)
    for (let j = 0; j <= cols; j++) {
      const [p, q] = at(i / rows, j / cols)
      m.pos.push(...p)
      m.uv.push(...q)
    }
  for (let i = 0; i < rows; i++)
    for (let j = 0; j < cols; j++) {
      const a = base + i * (cols + 1) + j
      m.idx.push(a, a + cols + 1, a + cols + 2, a, a + cols + 2, a + 1)
    }
}

/** 体の面の上の点。at は口先からの位置、f は体を回る角度（0 が腹、π が背）。 */
function skin(kind: FishKind, at: number, f: number): Vec {
  const [high, wide] = BUILD[kind],
    s = section(at),
    c = Math.cos(f),
    // えらぶたの縁は、後ろへふくらんだ弓なり。縁のまわりの断面を、それに沿って曲げる
    bow = Math.exp(-(((at - GILL) / 0.075) ** 2)) * 0.05 * (0.35 - c * c),
    gill = at > GILL ? 1 - STEP * Math.exp(-(at - GILL) / 0.035) : 1
  return [at + bow, Math.sin(f) * s.thick * wide * gill, (c > 0 ? c * s.belly : c * s.back) * high * (1 + (gill - 1) * 0.3)]
}

/** 目の中心の、体の軸からの高さ。 */
export const eyeHeight = (kind: FishKind): number => -skin(kind, EYE.at, EYE_TURN)[2]
const EYE_TURN = Math.PI / 2 + Math.asin(EYE.up)

/**
 * 横たえた魚。長さ 1 で、口先が原点、+x が尾、+y が上を向いた横腹、+z が腹。
 * uv は模様の座標。体は (口先からの位置, 背 -1〜腹 1)。ひれは (2 + 付け根 0〜先 1, 筋の番号)、目は (4 + 中心 0〜縁 1, 0)。
 */
export function fishShape(kind: FishKind, fine: boolean): THREE.BufferGeometry {
  const m: Mesh = { pos: [], uv: [], idx: [] },
    [high] = BUILD[kind],
    around = fine ? 28 : 12,
    // えらぶたの縁では、段の上と下に 1 列ずつ置く
    rings = fine
      ? [0, 0.006, 0.016, 0.03, 0.05, 0.075, 0.1, 0.13, 0.16, 0.19, 0.212, GILL, GILL + 0.002, 0.24, 0.27, 0.31, 0.36, 0.42, 0.48].concat([
          0.54, 0.6, 0.66, 0.72, 0.78, 0.83, 0.87,
        ])
      : [0, 0.012, 0.05, 0.1, 0.16, GILL, GILL + 0.002, 0.3, 0.42, 0.55, 0.67, 0.78, 0.87]
  sheet(m, rings.length - 1, around, (i, j) => {
    const at = rings[Math.round(i * (rings.length - 1))],
      f = j * Math.PI * 2
    return [skin(kind, at, f), [at, Math.cos(f)]]
  })

  // 尾びれ。上下に分かれ、先は薄い。NoBlending なので、裏表の両方が見えるよう 1 枚で作る
  const rays = fine ? 14 : 4
  sheet(m, fine ? 5 : 2, rays, (i, j) => {
    const a = j * 2 - 1,
      far = 0.045 + 0.1 * Math.abs(a) ** 1.25
    return [
      [0.862 + i * far, 0.004 * Math.sin(a * 5) * i, a * (0.02 + i ** 0.8 * 0.108 * Math.min(1.15, high))],
      [2 + i, j * 13],
    ]
  })
  // 背びれ 2 つと、しりびれ。寝かせて、後ろへなびかせる
  const ridge = (from: number, to: number, side: -1 | 1, tall: (u: number) => number, lay: number): void =>
    sheet(m, 1, fine ? 12 : 4, (i, j) => {
      const at = from + (to - from) * j,
        [x, , z] = skin(kind, at, side < 0 ? Math.PI : 0),
        h = tall(j) * i
      return [
        [x + h * lay, 0.002 * i, z * 0.97 + side * h],
        [2 + i, (at + h * lay) * 60],
      ]
    })
  if (kind !== 'dry') {
    ridge(0.3, 0.46, -1, (u) => 0.055 * high * Math.sin(Math.PI * Math.min(1, u * 1.6 + 0.12) ** 0.7) * (1 - u * 0.55), 0.8)
    ridge(0.47, 0.82, -1, (u) => 0.03 * (1 - u * 0.65), 0.9)
    ridge(0.55, 0.82, 1, (u) => 0.03 * (1 - u * 0.65), 0.9)
  }
  // 胸びれ。えらぶたのすぐ後ろから、体に沿って後ろへ伸びる
  for (const side of [1, -1])
    sheet(m, fine ? 7 : 2, fine ? 4 : 1, (i, j) => {
      const at = GILL + 0.012 + i * 0.15,
        wide = 0.03 * (1 - i) ** 0.6 + 0.004,
        f = Math.PI / 2 - (0.16 + i * 0.1 + (j - 0.35) * wide * 11),
        [x, y, z] = skin(kind, at, f)
      return [
        [x, side * (y + 0.002 + 0.007 * Math.sin(i * 2.6)), z],
        [2 + i, j * 6],
      ]
    })
  // 目。濡れて盛り上がった玉
  if (fine)
    for (const side of [1, -1]) {
      const [x, y, z] = skin(kind, EYE.at, EYE_TURN)
      sheet(m, 5, 16, (i, j) => {
        const f = j * Math.PI * 2,
          r = EYE.r * i
        return [
          [x + Math.cos(f) * r, side * (y * 0.985 + 0.0085 * Math.sqrt(1 - (i * 0.985) ** 2)), z + Math.sin(f) * r],
          [4 + i, 0],
        ]
      })
    }

  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(m.pos, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(m.uv, 2))
  g.setIndex(m.idx)
  g.computeVertexNormals()
  weld(g, rings.length, around)
  return g
}

/** 体を 1 周した継ぎ目の、両側の面の向きをそろえる。 */
function weld(g: THREE.BufferGeometry, rings: number, around: number): void {
  const n = g.getAttribute('normal'),
    a = new THREE.Vector3(),
    b = new THREE.Vector3()
  for (let i = 0; i < rings; i++) {
    const k = i * (around + 1)
    a.fromBufferAttribute(n, k)
      .add(b.fromBufferAttribute(n, k + around))
      .normalize()
    n.setXYZ(k, a.x, a.y, a.z)
    n.setXYZ(k + around, a.x, a.y, a.z)
  }
}
