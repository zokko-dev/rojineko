import type { Built } from '../src/town/build'

/** 並びの番号から決まる、0.5〜1.5 のばらばらな重み。 */
const weight = (i: number): number => {
  let h = Math.imul(i + 1, 0x9e3779b1)
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b)
  return 0.5 + ((h ^ (h >>> 13)) >>> 0) / 2 ** 32
}
/**
 * 数の列の指紋。場所ごとに違う重みを掛けて、すべて足す。答えは、値の刻み（unit）の何個分か。
 * 平均ではなく合計なので、長い列の中の 1 点だけのずれも、薄まらずに残る。列の長さが 1 つ違えば、100 個分のずれになる。
 */
export const mark = (a: ArrayLike<number> | null, unit = 1): number => {
  if (!a) return 0
  let s = 0
  for (let i = 0; i < a.length; i++) s += a[i] * weight(i)
  return Math.round(s / unit) + a.length * 100
}
/**
 * 組み立てた町の指紋。描く単位ごとに [位置, 置き場所と大きさ, 向き, 色, 模様の座標, 光の座標, 面の番号]。
 * pipeline/replay.mjs が、手本と 1 点ずつ比べて合っていた町から作り、tests/town.json に書く。
 */
export function stamp({ patches, spare, tiles, collider }: Built): Record<string, number[]> {
  const out: Record<string, number[]> = {}
  for (const p of patches)
    out[p.name] = [
      mark(p.pos),
      mark([...p.at, p.scale], 1e-5),
      mark(p.nor),
      mark(p.col),
      mark(p.uv, 1e-4),
      mark(p.uv1),
      mark(p.index, 1e-3),
    ]
  out.自転車 = [mark(spare.pos, 1e-4), mark(spare.nor, 1e-2), mark(spare.col), mark(spare.uv, 1e-3), mark(spare.index, 1e-3)]
  out.瓦 = [mark(tiles, 1e-4)]
  out.当たり判定 = [mark(collider.positions, 1 / 65536), mark(collider.tags, 1e-3)]
  return out
}
