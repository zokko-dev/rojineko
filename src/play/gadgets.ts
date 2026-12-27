import { Vector3 } from 'three'
import type { WorldInfo } from '../render/assets'

export type GadgetKind =
  | 'vend'
  | 'shutter'
  | 'postbox'
  | 'meter'
  | 'gasmeter'
  | 'chime'
  | 'shoji'
  | 'offering'
  | 'bellrope'
  | 'basin'
  | 'ema'
  | 'windbell'
  | 'books'

/** 仕掛けの応え方。 */
export interface Reply {
  /** noises.ts の音の名前と、大きさ。 */
  sound: string
  gain: number
  /** 雀が驚く距離（m）。 */
  loud: number
  /** 揺れる物なら、揺れの広がり（m）と強さ。 */
  sway?: [wide: number, power: number]
}
export const REPLIES: Record<GadgetKind, Reply> = {
  vend: { sound: 'vend', gain: 0.8, loud: 4 },
  shutter: { sound: 'shutter', gain: 0.9, loud: 6, sway: [0.8, 1] },
  postbox: { sound: 'postbox', gain: 0.75, loud: 4 },
  meter: { sound: 'case', gain: 0.5, loud: 2 },
  gasmeter: { sound: 'case', gain: 0.6, loud: 2.4 },
  chime: { sound: 'chime', gain: 0.5, loud: 2.5 },
  shoji: { sound: 'paper', gain: 0.6, loud: 1.8 },
  offering: { sound: 'coins', gain: 0.5, loud: 2.5 },
  bellrope: { sound: 'bigbell', gain: 0.9, loud: 7, sway: [0.95, 5] },
  basin: { sound: 'splash', gain: 0.55, loud: 1.8, sway: [0.4, 0.3] },
  ema: { sound: 'plaques', gain: 0.6, loud: 2 },
  windbell: { sound: 'windbell', gain: 0.4, loud: 1.2, sway: [0.25, 0.9] },
  books: { sound: 'case', gain: 0.25, loud: 1.4 },
}

/** 町の仕掛け 1 つ。 */
export interface Gadget {
  kind: GadgetKind
  /** 正面の下のまん中と、正面の向き、正面に向かって右の向き。 */
  at: Vector3
  out: Vector3
  right: Vector3
  size: [w: number, h: number, deep: number]
}
export interface Struck {
  gadget: Gadget
  point: Vector3
}

/** 前足の太さぶんの、おまけ（m）。 */
const SLACK = 0.05

/** はたくと応える、町の仕掛け。場所は町の書き出し（pipeline の Kit.gadget）が決める。描画には触れない。 */
export class Gadgets {
  readonly list: Gadget[]

  constructor(defs: WorldInfo['loose']['gadget']) {
    this.list = defs.map(({ kind, p, d, size }) => {
      const out = new Vector3(...d).normalize()
      return { kind: kind as GadgetKind, at: new Vector3(...p), out, right: new Vector3(out.z, 0, -out.x), size }
    })
  }

  /** at から dir へ reach だけ伸ばした前足が、最初に触れる仕掛け。 */
  find(at: Vector3, dir: Vector3, reach: number): Struck | null {
    const near = this.list.filter((g) => g.at.distanceTo(at) < reach + Math.hypot(...g.size)),
      p = new Vector3(),
      q = new Vector3()
    if (!near.length) return null
    for (let i = 1; i <= 12; i++) {
      p.copy(at).addScaledVector(dir, (reach * i) / 12)
      for (const gadget of near) {
        q.subVectors(p, gadget.at)
        const [w, h, deep] = gadget.size,
          z = -q.dot(gadget.out)
        if (Math.abs(q.dot(gadget.right)) < w / 2 + SLACK && q.y > -SLACK && q.y < h + SLACK && z > -SLACK && z < deep + SLACK) {
          // 正面の面に寄せる
          return { gadget, point: p.clone().addScaledVector(gadget.out, z > 0 ? Math.min(z, deep) : z) }
        }
      }
    }
    return null
  }
}
