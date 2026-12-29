/** 猫の形・動き・材質のうち、みんなで使い回す物。町の猫と、後ろから見た自分の猫が使う。 */
import type { AnimationClip, BufferGeometry, Material } from 'three/webgpu'
import type { Assets } from '../render/assets'
import type { Shading } from '../render/shading'
import type { Coat } from './looks'
import { read, type Model } from './model'
import { moves, type Take } from './moves'
import { body, eyes, whiskers } from './shape'
import { eye, fur, lookOf, whisker, type Look } from './skins'

/** 体・目・ひげの材質。 */
export type Skins = Record<'body' | 'eyes' | 'whiskers', Material>
export interface Kit {
  model: Model
  clips: Map<Take, AnimationClip>
  forms: Record<keyof Skins, BufferGeometry>
  /** 町の猫の材質と、自分の猫の材質。自分の猫は、自分の影の地図を読まない。 */
  town: Skins
  own: Skins
  /** 毛色の絵と目の色。絵は、初めて使うときに用意する。 */
  look(coat: Coat): Promise<Look>
}

export async function loadKit(assets: Assets, S: Shading): Promise<Kit> {
  const photo = (coat: Coat) => assets.color(`cat-${coat}`),
    [data, grain, blank] = await Promise.all([assets.bin('play/cat.bin.gz'), assets.shade('cat'), photo('kijishiro')]),
    model = read(data),
    skins = (own: boolean): Skins => ({ body: fur(S, grain, blank, own), eyes: eye(S, model.eye.limbus, own), whiskers: whisker(S, own) })
  return {
    model,
    clips: moves(model),
    forms: { body: body(model), eyes: eyes(model), whiskers: whiskers(model) },
    town: skins(false),
    own: skins(true),
    look: async (coat) => lookOf(coat, await photo(coat)),
  }
}
