/** 裏の Worker。町や、配らずに手元で作る物を、画面を止めずに計算する。頼む側は src/core/aside.ts。 */
import { pelts, type Pelt } from './cat/fur.ts'
import { unpack } from './core/parcel.ts'
import { openFolds, type Fold } from './play/folds.ts'
import { Loft, paint, type Plumage } from './play/plumage.ts'
import { reflection } from './render/reflection.ts'
import { build, type Built } from './town/build.ts'

/** 頼める計算の、出来上がり。 */
export interface Crafts {
  /** 町の形と当たり判定。組み立ての手順（town.bin.gz）から作る。 */
  town: Built
  /** 猫の前足と胸の、形と毛。 */
  pelts: Pelt[]
  /** 雀の羽の絵。 */
  plumage: Plumage
  /** 映り込みに使う空。空の絵（sky.webp）から作る。 */
  reflection: Uint16Array<ArrayBuffer>
  /** 床に落ちて丸まった布の形。folds.bin.gz をほどく。 */
  folds: Fold[]
}
/** 頼み方。file は、計算に使うファイル。 */
export interface Order {
  job: keyof Crafts
  file?: Blob
}
/** 渡す物。失敗したときは error に理由が入る。 */
export type Reply<K extends keyof Crafts> = { made: Crafts[K] } | { error: string }

/** 荷造りしたファイルをほどく。 */
const open = async (file: Blob) => unpack(await file.arrayBuffer())
const JOBS: { [K in keyof Crafts]: (file: Blob) => Crafts[K] | Promise<Crafts[K]> } = {
  town: async (file) => build(await open(file)),
  pelts,
  plumage: () => paint(new Loft()),
  reflection,
  folds: async (file) => openFolds(await open(file)),
}

const buffers = (v: unknown): ArrayBufferLike[] =>
  ArrayBuffer.isView(v) ? [v.buffer] : v && typeof v === 'object' ? Object.values(v).flatMap(buffers) : []

addEventListener('message', async ({ data: { job, file } }: MessageEvent<Order>) => {
  try {
    const made = await JOBS[job](file!)
    postMessage({ made }, { transfer: [...new Set(buffers(made))] as ArrayBuffer[] }) // 出来上がりは、写さずに渡す
  } catch (e) {
    postMessage({ error: String(e) })
  }
})
