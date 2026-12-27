import { readFileSync } from 'node:fs'
import type { Step } from './thin.ts'
import type { Fine, Mesh } from './teller.ts'

const B = new URL('../../build/', import.meta.url)
export const json = (name: string) => JSON.parse(readFileSync(new URL(name, B), 'utf8'))

/** 1 つの材質の形。 */
export interface Piece extends Mesh {
  mat: string
  pos: Float32Array
  nor: Float32Array
  uv: Float32Array
  index: Uint32Array
}
/** Blender が書き出した形。名前 -> 部品の一覧。 */
export function glb(path: string): Map<string, Piece[]> {
  const b = readFileSync(new URL(path, B)),
    n = b.readUInt32LE(12),
    j = JSON.parse(b.subarray(20, 20 + n).toString()),
    column = (i: number) => {
      const a = j.accessors[i],
        v = j.bufferViews[a.bufferView],
        Kind = { 5126: Float32Array, 5125: Uint32Array, 5123: Uint16Array }[a.componentType as 5126]!,
        at = b.byteOffset + 28 + n + (v.byteOffset ?? 0) + (a.byteOffset ?? 0)
      return new Kind(
        b.buffer.slice(at, at + a.count * { SCALAR: 1, VEC2: 2, VEC3: 3 }[a.type as 'VEC2'] * Kind.BYTES_PER_ELEMENT) as ArrayBuffer,
      )
    }
  return new Map(
    j.nodes
      .filter((d: { mesh?: number }) => d.mesh !== undefined)
      .map((d: { name: string; mesh: number }) => [
        d.name,
        j.meshes[d.mesh].primitives.map(
          ({ attributes: a, indices, material }: { attributes: Record<string, number>; indices: number; material: number }) => ({
            mat: j.materials[material].name.replace(/\.\d+$/, ''),
            pos: column(a.POSITION),
            nor: column(a.NORMAL),
            uv: column(a.TEXCOORD_0),
            index: Uint32Array.from(column(indices)),
          }),
        ),
      ]),
  )
}

/** ざらついた物と葉。向きの細かさを半分にしても、見分けがつかない。葉は 5 cm より近づくと透けて消えるので、位置も少し粗くてよい。 */
export const SOFT = /fern|shrub|dandelion|weed|periwinkle|nettle|calathea|leaves|tree|rock/
/** 丸めの細かさ。絵の座標は、面の上でのずれが、位置と同じくらいに収まる桁にする。 */
export function fine(m: Piece): Fine {
  const step = SOFT.test(m.mat) ? 2e-4 : 1e-4,
    ratio: [number, number][] = []
  for (let t = 0; t < m.index.length; t += 3) {
    const [a, b, c] = m.index.subarray(t, t + 3),
      side = (from: number, to: number) => [
        ...[0, 1, 2].map((z) => m.pos[to * 3 + z] - m.pos[from * 3 + z]),
        ...[0, 1].map((z) => m.uv[to * 2 + z] - m.uv[from * 2 + z]),
      ],
      [x, y, z, u, v] = side(a, b),
      [p, q, r, s, w] = side(a, c),
      area = Math.hypot(y * r - z * q, z * p - x * r, x * q - y * p),
      flat = Math.abs(u * w - v * s)
    if (area > 0 && flat > 1e-12) ratio.push([Math.sqrt(area / flat), area])
  }
  ratio.sort((a, b) => a[0] - b[0])
  let half = ratio.reduce((n, q) => n + q[1], 0) / 2
  const middle = ratio.find((q) => (half -= q[1]) <= 0)?.[0] ?? 1
  return { step, bits: Math.max(8, Math.min(13, Math.ceil(Math.log2(middle / 1e-4)))), oct: SOFT.test(m.mat) ? 63 : 127 }
}

/** 元の素材の形が同じで、材質だけが違う物。形を 1 つだけ送る。 */
export const SAME: Record<string, string> = { ac2: 'ac1' }

/** 三角形の網で送る部品。steps は、遠くの形の決め方。 */
export interface Woven {
  piece: Piece
  plant: boolean
  steps: Step[]
}
/** 遠くの形に替わる距離から見て、1 m が何画素になるか（画角 74 度・縦 1800 画素の画面）。距離は world.ts の swap と同じ。 */
export const seen = (plant: boolean, size: number): number => 1200 / (plant ? 2 + 5 * size : 2.5 + 6.5 * size)

/** 三角形の網で送る部品のすべて。「名前 材質」で引く。木は 14 m と 27 m で、遠くの形に替わる（world.ts の swap と gone）。 */
export function woven(): Map<string, Woven> {
  const out = new Map<string, Woven>(),
    trees = glb('props_tree.glb'),
    // 木は、段ごとの三角形の数を決めてある
    tree = (name: string, mat: string, faces: number[], only?: number[]) => {
      const m = trees.get(name)!.find((q) => q.mat === mat)!,
        index = only ? Uint32Array.from(only.flatMap((t) => [...m.index.subarray(t * 3, t * 3 + 3)])) : m.index
      out.set(`${name} ${mat}`, {
        piece: { ...m, index },
        plant: true,
        steps: faces.map((n, k) => ({ faces: n, scale: 1200 / (k ? 27 : 14) })),
      })
    }
  tree('tree', 'jacaranda_tree_trunk', [750, 250])
  tree('tree', 'jacaranda_tree_branches', [1100, 350], json('shapes/tubes.json').tree.faces)
  tree('kusu', 'island_tree_01', [2199, 750])
  tree('zelk', 'tree_small_02_trunk', [1500, 500])
  const info = json('props_small.json')
  for (const [name, parts] of glb('props_small.glb')) {
    if (SAME[name]) continue
    const { plant, lo, hi } = info[name],
      size = Math.max(hi[2], Math.hypot(...[0, 1].map((k) => Math.max(Math.abs(lo[k]), hi[k])))),
      far = info[`${name}_l`],
      whole = parts.reduce((n, m) => n + m.index.length / 3, 0)
    for (const piece of parts) {
      const faces = far && Math.max(12, Math.round((far.tris * piece.index.length) / 3 / whole))
      out.set(`${name} ${piece.mat}`, {
        piece,
        plant,
        steps: far ? [{ faces, scale: seen(plant, size) }] : [],
      })
    }
  }
  return out
}
