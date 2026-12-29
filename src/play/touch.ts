import { Vector3 } from 'three'
import type { Collider } from '../core/collider'
import type { Tag } from '../core/ground'
import type { WorldInfo } from '../render/assets'
import type { ScrapLook } from './scraps'

/** 何かを叩いた手応え。 */
export interface Feel {
  /** noises.ts の音の名前。 */
  sound: string
  /** 舞うほこりの色（線形）と濃さ（0〜1）。 */
  dust?: { color: [number, number, number]; thick: number }
  /** こぼれる細かいかけら。 */
  chips?: { looks: ScrapLook[]; n: number; size: [number, number] }
  /** 雀が驚く距離（m）。音の大きさに合わせる。 */
  loud: number
}

const chip = (color: [number, number, number], heavy = true): ScrapLook => ({ color, vein: 0, heavy, life: 1.6 })
const GREY = [chip([0.36, 0.35, 0.32]), chip([0.26, 0.25, 0.23])],
  WOOD = [chip([0.3, 0.19, 0.1], false), chip([0.17, 0.1, 0.055], false)],
  MOSS = [chip([0.1, 0.14, 0.035]), chip([0.07, 0.075, 0.04]), chip([0.13, 0.13, 0.12])],
  EARTH = [chip([0.13, 0.085, 0.05]), chip([0.09, 0.06, 0.04])],
  RUST = [chip([0.22, 0.085, 0.03]), chip([0.3, 0.3, 0.29])],
  GREEN: ScrapLook[] = [
    { color: [0.12, 0.2, 0.045], vein: 0.5 },
    { color: [0.2, 0.26, 0.06], vein: 0.5 },
  ]

/** 面の種類ごとの手応え。どこを叩いても、必ず何かが返る。 */
export const FEEL: Record<Tag, Feel> = {
  concrete: {
    sound: 'wall',
    dust: { color: [0.5, 0.47, 0.42], thick: 0.78 },
    chips: { looks: GREY, n: 3, size: [0.0008, 0.002] },
    loud: 0.8,
  },
  asphalt: {
    sound: 'road',
    dust: { color: [0.34, 0.33, 0.31], thick: 0.42 },
    chips: { looks: GREY, n: 3, size: [0.001, 0.0025] },
    loud: 0.8,
  },
  wood: { sound: 'board', dust: { color: [0.42, 0.36, 0.28], thick: 0.46 }, chips: { looks: WOOD, n: 4, size: [0.001, 0.004] }, loud: 1.8 },
  bark: { sound: 'trunk', dust: { color: [0.32, 0.27, 0.2], thick: 0.46 }, chips: { looks: WOOD, n: 5, size: [0.0015, 0.004] }, loud: 1.2 },
  tile: { sound: 'roof', dust: { color: [0.3, 0.3, 0.28], thick: 0.39 }, chips: { looks: MOSS, n: 5, size: [0.0015, 0.004] }, loud: 1.8 },
  tin: { sound: 'sheet', dust: { color: [0.36, 0.32, 0.28], thick: 0.31 }, chips: { looks: RUST, n: 3, size: [0.0008, 0.002] }, loud: 3.8 },
  metal: { sound: 'steel', loud: 2.8 },
  glass: { sound: 'pane', loud: 1.6 },
  cloth: { sound: 'cloth', dust: { color: [0.55, 0.53, 0.48], thick: 0.39 }, loud: 1.4 },
  plant: { sound: 'leaves', chips: { looks: GREEN, n: 2, size: [0.008, 0.016] }, loud: 1.5 },
  grass: { sound: 'leaves', chips: { looks: GREEN, n: 2, size: [0.004, 0.01] }, loud: 1 },
  soil: {
    sound: 'dirt',
    dust: { color: [0.3, 0.22, 0.15], thick: 0.85 },
    chips: { looks: EARTH, n: 5, size: [0.0012, 0.0035] },
    loud: 0.8,
  },
}

/** 前足の届いた所。 */
export interface Contact {
  tag: Tag
  /** 町の当たり判定に直接触れたときの三角形。 */
  face?: number
  point: Vector3
  /** 面から外へ向かう向き。 */
  normal: Vector3
  /** 揺れる物なら、揺れの広がり（m）と、強さ（省くと 1）。 */
  sways?: number
  power?: number
  /** タンポポ。綿毛が飛ぶ。 */
  fluff?: boolean
  /** エノコログサ。穂から実がこぼれる。 */
  seeds?: boolean
}

/** 前足の太さ（m）。 */
const PAW = 0.05
const from = new Vector3()

/**
 * at から dir へ reach だけ伸ばした前足が、町の面に触れる所。触れなければ null。
 * まっすぐ先に何もなければ、前足の太さぶん、上下左右も調べる。
 */
export function contact(col: Collider, at: Vector3, dir: Vector3, reach: number): Contact | null {
  const side = new Vector3(-dir.z, 0, dir.x).normalize(),
    up = new Vector3().crossVectors(side, dir)
  let best: { d: number; c: Contact } | null = null
  for (const [x, y] of [
    [0, 0],
    [0, -1],
    [1, 0],
    [-1, 0],
    [0, 1],
  ]) {
    from
      .copy(at)
      .addScaledVector(side, x * PAW)
      .addScaledVector(up, y * PAW)
    const h = col.raycast(from, dir, reach + 0.02)
    if (h && (!best || h.distance < best.d)) best = { d: h.distance, c: h }
    if (best && !x && !y) return best.c
  }
  if (best) return best.c
  // 触れるほど近くを、かすめている
  const near = col.nearest(from.copy(at).addScaledVector(dir, reach * 0.8), PAW * 1.4)
  // nearest は、範囲の少し外の面を返すことがある
  if (!near || near.distance > PAW * 1.4) return null
  return { tag: near.tag, point: near.point, normal: from.sub(near.point).normalize().clone() }
}

/** 猫が顔を寄せられる高さの草や低い木の、背丈の上限（m）。これより高い木は、幹の面で受ける。 */
const LOW = 0.6

/** 当たり判定のない、草・低い木・のれん・のぼり。前足がすり抜けず、揺れて応える。 */
export class Hanging {
  private readonly plants: { at: Vector3; r: number; h: number; fluff: boolean }[]
  private readonly drapes: { top: Vector3; along: Vector3; side: Vector3; width: number; height: number }[]

  constructor(info: Pick<WorldInfo, 'props' | 'propInfo' | 'loose'>) {
    this.plants = info.props.flatMap((p) => {
      const i = info.propInfo[p.n]
      return i.plant && i.h <= LOW ? [{ at: new Vector3(...p.p), r: i.r * p.s, h: i.h * p.s, fluff: p.n.startsWith('dandelion') }] : []
    })
    this.drapes = info.loose.drape.map(({ p, d, size }) => {
      const along = new Vector3(...d).normalize()
      return {
        top: new Vector3(...p),
        along,
        side: new Vector3().crossVectors(along, new Vector3(0, 1, 0)),
        width: size[0],
        height: size[1],
      }
    })
  }

  /** at から dir へ reach だけ伸ばした前足が、最初に触れる草か布。 */
  find(at: Vector3, dir: Vector3, reach: number): Contact | null {
    const p = new Vector3(),
      q = new Vector3(),
      plants = this.plants.filter((s) => s.at.distanceTo(at) < reach + s.r + 0.3)
    for (let i = 2; i <= 10; i++) {
      p.copy(at).addScaledVector(dir, (reach * i) / 10)
      for (const { top, along, side, width, height } of this.drapes) {
        q.subVectors(p, top)
        const u = q.dot(along)
        if (u > -PAW && u < width + PAW && q.y < 0 && q.y > -height - PAW && Math.abs(q.dot(side)) < 0.06)
          return { tag: 'cloth', point: p.clone(), normal: dir.clone().negate(), sways: 0.55, power: height < 0.6 ? 2.5 : 1 }
      }
      for (const s of plants)
        // 葉は上ほど外へ広がるので、足もとの高さから背丈までの筒として見る
        if (Math.hypot(p.x - s.at.x, p.z - s.at.z) < s.r * 0.8 + PAW && p.y > s.at.y - 0.02 && p.y < s.at.y + s.h + PAW)
          return { tag: 'plant', point: p.clone(), normal: new Vector3(0, 1, 0), sways: 0.3, fluff: s.fluff }
    }
    return null
  }
}
