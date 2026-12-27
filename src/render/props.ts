import * as THREE from 'three/webgpu'
import { Trouble } from '../i18n'
import type { Made } from '../props/build'
import type { Shape } from '../props/shape'
import type { Reply } from '../props/worker'

/** 小物の部品 1 つ。mat は材質の名前。 */
export interface PropPart {
  mat: string
  geometry: THREE.BufferGeometry
}
/** 小物と木の形。名前（遠くの軽い形は *_l など）で引く。形は共有しているので、書き換えるときは写しを作る。 */
export type PropShapes = Map<string, PropPart[]>

/** 配られた形（props.bin）を、裏の Worker で読む。塊ごとに 1 つずつ動かす。 */
export async function openProps(file: Promise<Blob>): Promise<PropShapes> {
  const data = await (await file).arrayBuffer(),
    [count] = new Uint32Array(data, 0, 1),
    sizes = [...new Uint32Array(data, 4, count)]
  let from = 4 + count * 4
  const chunks = sizes.map((n) => data.slice(from, (from += n))),
    shapes: PropShapes = new Map()
  if (from !== data.byteLength) throw new Trouble('data', `world/props.bin ${data.byteLength}/${from}`)
  for (const { looks, parts } of (await Promise.all(chunks.map(open))).flat()) {
    // 遠くの形は、近くの形と同じ点を使い回す。GPU にも 1 つだけ置く
    const attributes = new Map<Shape['uv'], THREE.BufferAttribute>(),
      shared = (a: Shape['uv'] | Shape['pos'], size: number) => {
        let b = attributes.get(a)
        if (!b) attributes.set(a, (b = new THREE.BufferAttribute(a, size, a instanceof Uint16Array)))
        return b
      },
      made = parts.map((levels) =>
        levels.map(({ pos, nor, uv, index }) => {
          const g = new THREE.BufferGeometry()
          g.setAttribute('position', shared(pos, 3))
          g.setAttribute('normal', shared(nor, 3))
          g.setAttribute('uv', shared(uv, 2))
          return g.setIndex(new THREE.BufferAttribute(pos.length / 3 > 65535 ? index : Uint16Array.from(index), 1))
        }),
      )
    for (const { names, mats } of looks)
      names.forEach((name, k) => {
        const used = made.map((levels, i) => ({ mat: mats[i], geometry: levels[k] })).filter((p) => p.geometry.index!.count)
        shapes.set(name, used)
      })
  }
  return shapes
}

async function open(chunk: ArrayBuffer): Promise<Made[]> {
  const worker = new Worker(new URL('../props/worker.ts', import.meta.url), { type: 'module' })
  try {
    return await new Promise((done, fail) => {
      worker.onmessage = ({ data }: MessageEvent<Reply>) => ('made' in data ? done(data.made) : fail(new Trouble('data', data.error)))
      worker.onerror = (e) => fail(new Trouble('data', e.message || 'props/worker')) // プログラムが読めなかったときは、理由が付かない
      worker.postMessage(chunk, [chunk])
    })
  } finally {
    worker.terminate()
  }
}
