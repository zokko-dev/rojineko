import { readFileSync } from 'node:fs'
import { Collider } from '../src/core/collider'
import { unpack } from '../src/core/parcel'
import { openFolds } from '../src/play/folds'
import { build } from '../src/town/build'

const open = (name: string) => unpack(new Uint8Array(readFileSync(new URL(`../public/world/${name}.gz`, import.meta.url))).buffer)
export const world = JSON.parse(new TextDecoder().decode(await open('world.json')))
/** 手順から組み立てた町。 */
export const built = build(await open('town.bin'))
export const town = new Collider(built.collider.positions, built.collider.tags, world.tags)
/** 落ちて丸まった布の形。 */
export const folds = openFolds(await open('folds.bin'))
