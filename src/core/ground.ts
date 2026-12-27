/** 面の種類。町の当たり判定の三角形が 1 枚ごとに持つ。名前は pipeline/ が町の手順（town.bin）に書く物と同じ。 */
export type Tag = 'asphalt' | 'bark' | 'cloth' | 'concrete' | 'glass' | 'grass' | 'metal' | 'plant' | 'soil' | 'tile' | 'tin' | 'wood'

/** 面そのものの響きの 1 つ。decay は消えるまでの秒数。 */
export type Mode = [hz: number, gain: number, decay: number]

/** 猫の足音の作り方。thud は肉球が着く低い音、scratch は面をこする高い音で、tail はその長さ（秒）。 */
export interface Footfall {
  thud: number
  thudHz: number
  scratch: number
  scratchHz: number
  tail: number
  modes: Mode[]
}

export interface Ground {
  footfall: Footfall
  /** 物が当たったときの跳ね返り。硬い面が 1 で、柔らかいほど小さい。 */
  bounce: number
  /** 物が当たったときの音の響き。硬い面が 1 で、柔らかいほどこもる。 */
  ring: number
  /** 猫の足あとが残るか。 */
  prints: boolean
}

const CONCRETE: Footfall = { thud: 0.5, thudHz: 520, scratch: 0.13, scratchHz: 5000, tail: 0.02, modes: [[1150, 0.015, 0.02]] }

/** 面の種類ごとの性質。猫の足音は小さいので、面の響きで場所が分かるようにする。 */
export const GROUND: Record<Tag, Ground> = {
  asphalt: {
    bounce: 1,
    ring: 1,
    prints: false,
    footfall: { thud: 0.5, thudHz: 420, scratch: 0.1, scratchHz: 4200, tail: 0.022, modes: [] },
  },
  concrete: { bounce: 1, ring: 1, prints: false, footfall: CONCRETE },
  tile: {
    bounce: 1,
    ring: 1,
    prints: false,
    footfall: {
      thud: 0.34,
      thudHz: 700,
      scratch: 0.16,
      scratchHz: 5200,
      tail: 0.018,
      modes: [
        [1870, 0.075, 0.05],
        [2930, 0.05, 0.035],
        [4410, 0.028, 0.022],
      ],
    },
  },
  tin: {
    bounce: 1,
    ring: 1,
    prints: false,
    footfall: {
      thud: 0.55,
      thudHz: 300,
      scratch: 0.2,
      scratchHz: 3600,
      tail: 0.05,
      modes: [
        [212, 0.2, 0.2],
        [417, 0.15, 0.24],
        [689, 0.1, 0.2],
        [1123, 0.06, 0.16],
        [1790, 0.035, 0.12],
      ],
    },
  },
  metal: {
    bounce: 1,
    ring: 1,
    prints: false,
    footfall: {
      thud: 0.4,
      thudHz: 480,
      scratch: 0.12,
      scratchHz: 5000,
      tail: 0.02,
      modes: [
        [540, 0.1, 0.14],
        [1240, 0.05, 0.12],
        [2310, 0.03, 0.09],
      ],
    },
  },
  glass: {
    bounce: 1,
    ring: 1,
    prints: false,
    footfall: { thud: 0.3, thudHz: 500, scratch: 0.05, scratchHz: 6000, tail: 0.02, modes: [[1500, 0.05, 0.1]] },
  },
  wood: {
    bounce: 0.85,
    ring: 0.9,
    prints: false,
    footfall: {
      thud: 0.6,
      thudHz: 360,
      scratch: 0.09,
      scratchHz: 3400,
      tail: 0.025,
      modes: [
        [168, 0.24, 0.07],
        [331, 0.14, 0.055],
        [545, 0.06, 0.04],
      ],
    },
  },
  bark: {
    bounce: 1,
    ring: 0.8,
    prints: false,
    footfall: { thud: 0.42, thudHz: 330, scratch: 0.34, scratchHz: 2900, tail: 0.05, modes: [[205, 0.07, 0.05]] },
  },
  grass: {
    bounce: 0.35,
    ring: 0.22,
    prints: true,
    footfall: { thud: 0.3, thudHz: 260, scratch: 0.3, scratchHz: 4800, tail: 0.075, modes: [] },
  },
  soil: {
    bounce: 0.4,
    ring: 0.3,
    prints: true,
    footfall: { thud: 0.38, thudHz: 300, scratch: 0.24, scratchHz: 3300, tail: 0.05, modes: [] },
  },
  // 日よけの布と草木は、足音だけコンクリートと同じにしてある
  cloth: { bounce: 1, ring: 1, prints: false, footfall: CONCRETE },
  plant: { bounce: 0.3, ring: 0.3, prints: false, footfall: CONCRETE },
}
