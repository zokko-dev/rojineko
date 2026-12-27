import type { MatDef } from './assets'

/** 近づいたときに重ねる細かい粒。砂の粒か（いいえなら石の結晶）と、強さ。 */
type Grain = [sandy: boolean, power: number]

/** 材質の組ごとの、質感のほかの扱い。 */
export interface Traits {
  /** 影を落とす。透ける物・光る物・開口の奥の暗がりは落とさない。 */
  casts: boolean
  /** 離れたら、平均の色だけの 1 つの塊にまとめてよい。動く物・透ける物・絵の付いた物はまとめない。 */
  merges: boolean
  /** まとめない物を、どこまで離れても描くか（m）。 */
  reach: number
  /** ガラスの奥にある。焼いた光のざらつきが目立つので、外の光の格子からなめらかに読む。 */
  behindGlass: boolean
  grain?: Grain
}

/** 粒を重ねる素材の画像。 */
const GRAIN: Record<string, Grain> = {
  asphalt: [false, 0.62],
  stone: [false, 0.5],
  ishigaki: [false, 0.5],
  gravel: [false, 0.36],
  soil: [false, 0.34],
  concrete: [true, 0.6],
  concrete_dirty: [true, 0.6],
  cblock: [true, 0.7],
  paver: [true, 0.6],
  mortar_white: [true, 0.55],
  mortar_beige: [true, 0.55],
  mortar_yellow: [true, 0.55],
  mortar_grey: [true, 0.5],
}

/** 組の名前と定義から扱いを決める。ほとんどは kind（glass・emit・cloth・curtain）で決まり、kind のない障子・看板・暗がりだけを名前で見分ける。 */
export function traits(name: string, { kind, tex }: MatDef): Traits {
  const shoji = name === 'shoji',
    signs = name === 'signs',
    dark = name === 'dark'
  return {
    casts: kind !== 'glass' && kind !== 'emit' && !dark,
    merges: !kind && !shoji && !signs && !dark,
    reach: kind === 'cloth' || signs ? 75 : Infinity,
    behindGlass: kind === 'curtain' || shoji,
    grain: tex ? GRAIN[tex] : undefined,
  }
}
