/**
 * 小物と木の形（world/props.bin）を読む。中身は、独立に読める塊がいくつか並んだ物で、塊ごとに別の Worker で読める。
 * 形: 塊の数、塊ごとのバイト数、塊。塊は、中身を確かめる値と、coder.ts の符号で書いた形の一覧（数はどれも 4 バイトの整数）。
 */
import { blend, Coder, stamp } from './coder.ts'
import { readFar, readNet, type FarTeller, type Net, type Teller } from './mesh.ts'
import { solid, type Shape } from './shape.ts'
import { readSprigs, spread, type Sprigs } from './sprigs.ts'
import { readTubes, weave, type Paint, type Tube } from './tubes.ts'

/** 同じ形を使う小物。names は、近く・遠く・もっと遠くの形の名前。mats は、部品ごとの材質。 */
export interface Look {
  names: string[]
  mats: string[]
}
/** 読み終えた形。parts は、部品ごと・段ごと。 */
export interface Made {
  looks: Look[]
  parts: Shape[][]
}

/** 部品の作り方。三角形の網（遠くの形は、近くの形の点を選んだ物）、葉と小枝、枝の管。 */
type Source =
  | { kind: 0; near: Teller; far: ((net: Net) => FarTeller)[] }
  | { kind: 1; sprigs: Sprigs<Teller> }
  | { kind: 2; paint: number; tubes: Tube[] }
/** 書く側が渡す、形の中身。部品 1 つを、いくつかの作り方を合わせて作ることがある。 */
export interface Plan {
  looks: Look[]
  parts: Source[][]
}

/** 管への絵の貼り方。ジャカランダは、まわりと同じ細かさで長さの向きにくり返す。けやきは、元の素材の指定どおり、1 本を 3 回で覆う。 */
const PAINTS: Paint[] = [(a, s) => [a, 1 - s * 0.9], (a, _, f) => [f * 3, 0.4 + a * 0.6]]

function readWord(c: Coder, want = ''): string {
  c.seen(120)
  const n = c.value(want.length, 700)
  let a = 0,
    b = 0,
    word = ''
  for (let i = 0; i < n; i++) {
    c.seen(121, a, blend(a, b), i)
    const v = c.value(want.charCodeAt(i) || 0, 713)
    b = a
    a = v
    word += String.fromCharCode(v)
  }
  return word
}

/** 配られた塊を 1 つ読む。壊れたまま読み進めると終わらないことがあるので、先に確かめる。 */
export function openShapes(chunk: Uint8Array): Made[] {
  const bytes = chunk.subarray(4)
  if (new DataView(chunk.buffer, chunk.byteOffset).getUint32(0, true) !== stamp(bytes)) throw new Error('小物の形が壊れている')
  return readShapes(new Coder(bytes))
}
/** 形の一覧を読む。T を渡すと書く。 */
export function readShapes(c: Coder, T?: Plan[]): Made[] {
  const num = (want = 0) => (c.seen(122), c.value(want, 726)),
    list = <R, W>(want: W[] | undefined, one: (w: W | undefined) => R): R[] =>
      Array.from({ length: num(want?.length) }, (_, i) => one(want?.[i]))
  return list(T, (plan) => {
    const looks = list(plan?.looks, (look) => ({
        names: list(look?.names, (w) => readWord(c, w)),
        mats: list(look?.mats, (w) => readWord(c, w)),
      })),
      depth = looks[0].names.length
    return { looks, parts: list(plan?.parts, (part) => together(list(part, (source) => readSource(c, depth, source)))) }
  })
}

/** 部品の作り方を 1 つ読み、段ごとの形にする。 */
function readSource(c: Coder, depth: number, T?: Source): Shape[] {
  c.seen(123)
  const kind = c.value(T?.kind ?? 0, 739),
    levels = Array.from({ length: depth }, (_, k) => k)
  if (kind === 1) {
    const sprigs = readSprigs(c, T?.kind === 1 ? T.sprigs : undefined)
    return levels.map((k) => spread(sprigs, k))
  }
  if (kind === 2) {
    c.seen(124)
    const tubed = T?.kind === 2 ? T : undefined,
      paint = c.value(tubed?.paint ?? 0, 752),
      tubes = readTubes(c, tubed?.tubes)
    return levels.map((k) => weave(tubes, k, PAINTS[paint]))
  }
  const plain = T?.kind === 0 ? T : undefined,
    net = readNet(c, plain?.near),
    near = solid(net)
  return levels.map((k) => (k ? { ...near, index: readFar(c, net, plain?.far[k - 1](net)) } : near))
}

/** 作り方ごとの形を、段ごとに 1 つにまとめる。まとめて 1 回で描ける。 */
function together(sources: Shape[][]): Shape[] {
  if (sources.length === 1) return sources[0]
  return sources[0].map((_, k) => {
    const all = sources.map((s) => s[k]),
      count = (key: 'pos' | 'index') => all.reduce((n, s) => n + s[key].length, 0),
      points = count('pos') / 3,
      out: Shape = {
        pos: new Float32Array(points * 3),
        nor: new Float32Array(points * 3),
        uv: new Float32Array(points * 2),
        index: new Uint32Array(count('index')),
      }
    let p = 0,
      f = 0
    for (const { pos, nor, uv, index } of all) {
      out.pos.set(pos, p * 3)
      out.nor.set(nor, p * 3)
      const one = uv instanceof Uint16Array ? 65535 : 1
      for (let i = 0; i < uv.length; i++) out.uv[p * 2 + i] = uv[i] / one
      for (let i = 0; i < index.length; i++) out.index[f + i] = index[i] + p
      p += pos.length / 3
      f += index.length
    }
    return out
  })
}
