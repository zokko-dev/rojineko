import { MeshoptSimplifier, type Flags } from 'meshoptimizer/simplifier'
import type { Shape } from '../../src/props/shape.ts'
import { compare, frame, paint, pictures, shown, tightness, VIEWS, type Gap } from './look.ts'

/** 遠くの形の決め方。faces は三角形の数、scale は、替わる距離で 1 m が何画素に見えるか。 */
export interface Step {
  faces: number
  scale: number
}
/** 部品が 1 画素より細い物（枝、編みかご、網目の箱、ほうきの毛、ホース、鉢の細い茎）。少ない三角形ではどうしても欠けるので、線を緩くする。 */
const WIRY = /^(tree|kusu|zelk|basket1|crate_r|broom|hose|potplant_a)/,
  LEAFY = /^(fern|dandelion|nettle|periwinkle|shrub|calathea)/
/** 合格の線に届いているか。 */
export function passed(name: string, { sore, area, hole, pull }: Gap): boolean {
  if (WIRY.test(name)) return sore < 0.35 && area > 0.55 && hole < 0.3 && pull < 0.08
  if (LEAFY.test(name)) return sore < 0.12 && area > 0.85 && pull < 0.007
  return sore < 0.065 && area > 0.94 && area < 1.06 && hole < 0.035 && pull < 0.007
}
const cost = ({ sore, area, hole, pull }: Gap): number =>
  sore + Math.max(0, 0.98 - area) / 2 + Math.max(0, area - 1.03) / 2 + Math.max(0, hole) / 2 + Math.max(0, pull)

/** 近くの形の点を選んで、三角形を減らす。やり方をひととおり試して描き、近くの形にいちばん似た物を選ぶ。 */
export function thin(shape: Shape, name: string, plant: boolean, { faces, scale }: Step): { index: Uint32Array; gap: Gap } {
  const { pos, nor, index } = shape,
    uv = shape.uv instanceof Uint16Array ? Float32Array.from(shape.uv, (v) => v / 65535) : shape.uv,
    look = { pos, nor, uv },
    whole = { look, index, paint: paint(name, plant), tight: tightness(look, index) },
    f = frame(look, scale),
    near = pictures(whole, f),
    gapOf = (t: Uint32Array, views: number[]) =>
      compare(
        views.map((v) => near[v]),
        pictures(
          { ...whole, index: t },
          f,
          views.map((v) => VIEWS[v]),
        ),
      ),
    every = VIEWS.map((_, v) => v),
    // 箱の内側のような、ほとんど見えない三角形を先に除くと、残りに多く使える
    clear = shown(whole, f),
    from = [index, ...[0.5, 1.5, 4, 8, 14].map((least) => index.filter((_, i) => clear[Math.floor(i / 3)] > least))],
    both = new Float32Array((pos.length / 3) * 5)
  for (let i = 0; i < pos.length / 3; i++) both.set([...nor.subarray(i * 3, i * 3 + 3), uv[i * 2], uv[i * 2 + 1]], i * 5)
  const tries: Uint32Array[] = []
  for (const some of from) {
    if (some.length <= faces * 3) {
      tries.push(some)
      continue
    }
    for (const flags of [['Prune'], ['Permissive', 'Prune']] as Flags[][]) {
      for (const turn of [0.02, 0.05, 0.15, 0.5])
        for (const paint of [0.1, 0.5, 1.5])
          tries.push(
            MeshoptSimplifier.simplifyWithAttributes(some, pos, 3, both, 5, [turn, turn, turn, paint, paint], null, faces * 3, 1, flags)[0],
          )
      tries.push(MeshoptSimplifier.simplify(some, pos, 3, faces * 3, 1, flags)[0])
    }
    // つながりを気にしない減らし方。細かい葉や毛の集まりに効く
    tries.push(MeshoptSimplifier.simplifySloppy(some, pos, 3, null, faces * 3, 1)[0])
  }
  // 4 つの向きだけで絞ってから、すべての向きで比べる
  return [...new Map(tries.filter((t) => t.length && t.length <= faces * 3.1).map((t) => [t.join(), t])).values()]
    .map((t) => ({ t, k: cost(gapOf(t, [0, 3, 6, 9])) }))
    .sort((a, b) => a.k - b.k)
    .slice(0, 6)
    .map(({ t }) => ({ index: t, gap: gapOf(t, every) }))
    .reduce((a, b) => (cost(b.gap) < cost(a.gap) ? b : a))
}
