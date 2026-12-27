import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Assets, WorldInfo } from '../render/assets'
import type { PropShapes } from '../render/props'
import type { N, Shading } from '../render/shading'
import type { Shape } from './body'
import type { PotKind } from './pots'
import type { ShadowShape } from './shadow'
import { solid } from './solid'
import { swarmBefore, swarmNormal, swarmNow } from './swarm'

const {
  clamp,
  faceDirection,
  float,
  max,
  mix,
  normalWorldGeometry,
  normalize,
  positionGeometry,
  step,
  texture,
  uniform,
  varying,
  vec3,
  vec4,
} = TSL as unknown as Record<string, N>

/** 描く形の 1 つ。local は、体の座標（重心が原点）に置く行列。 */
export interface Part {
  geometry: THREE.BufferGeometry
  material: THREE.Material
  local: THREE.Matrix4
  /** 中身の液。こぼれたら消える。 */
  liquid?: boolean
}
/** 落とす影の 1 つ。at は体の座標での位置。 */
export interface ShadowPart {
  shape: ShadowShape
  at: THREE.Vector3
  reach: number
  dark: number
}
type Prop = WorldInfo['props'][number]

/** 動く物に替えた小物の質感と形。町の小物（world.ts の propMat）と同じ絵を、同じ色で貼る。 */
export class PropLook {
  private readonly skins = new Map<string, Promise<THREE.Material>>()
  private readonly shapes = new Map<string, { geometry: THREE.BufferGeometry; skin: string }[]>()

  constructor(
    private readonly S: Shading,
    private readonly assets: Assets,
    private readonly props: PropShapes,
  ) {}

  /** 小物の形。材質ごとに分かれている。 */
  shape(name: string): { geometry: THREE.BufferGeometry; skin: string }[] {
    let s = this.shapes.get(name)
    if (!s) {
      // 町の絵と共有している形なので、写しを渡す
      const list = (this.props.get(name) ?? []).map(({ mat, geometry }) => ({ geometry: geometry.clone(), skin: mat }))
      if (!list.length) throw new Error(`小物 ${name} がありません`)
      this.shapes.set(name, (s = list))
    }
    return s
  }

  /** leafy は葉や花。絵の透けた所を抜き、光を通す。 */
  skin(name: string, leafy: boolean): Promise<THREE.Material> {
    const key = `${name}|${leafy}`
    let m = this.skins.get(key)
    if (!m) this.skins.set(key, (m = this.paint(name, leafy)))
    return m
  }

  private async paint(name: string, leafy: boolean): Promise<THREE.Material> {
    const S = this.S,
      [c, nm] = await Promise.all([this.assets.color(`p_${name}`), this.assets.relief(`p_${name}`)]),
      q = S.uv0,
      t = texture(c, q).bias(-0.7).toVar(),
      b = S.relief(nm, q, -0.4).toVar(),
      n0 = normalize(normalWorldGeometry),
      n = leafy ? n0.mul(faceDirection) : n0,
      // 置き場所ごとの、わずかな色の違い
      seed = uniform(0).onObjectUpdate(({ object }: { object: THREE.Object3D }) => object.userData.seed ?? 0.5),
      albedo = t.rgb.mul(leafy ? mix(vec3(0.86, 0.92, 0.8), vec3(1.16, 1.1, 0.9), seed) : seed.mul(0.2).add(0.9)),
      lit = S.shade({
        albedo,
        rough: leafy ? max(b.z, 0.42) : clamp(b.z, 0.15, 1),
        metal: leafy ? float(0) : b.w,
        normal: S.bump(n, q, b, leafy ? 0.7 : 1),
        geo: n,
        translucency: leafy ? albedo.mul(vec3(1.25, 1.5, 0.5)) : undefined,
        bias: leafy ? 2.2 : 1.6,
      }),
      m = solid(`loose_${name}`, leafy ? vec4(lit, step(0.42, t.a)) : lit)
    if (leafy) m.alphaTest = 0.5
    return m
  }

  /** Swarm でまとめて描く小物の質感。 */
  async crowd(name: string): Promise<THREE.Material> {
    const S = this.S,
      [c, nm] = await Promise.all([this.assets.color(`p_${name}`), this.assets.relief(`p_${name}`)]),
      q = S.uv0,
      b = S.relief(nm, q, -0.4).toVar(),
      n = normalize(swarmNormal),
      m = solid(
        `crowd_${name}`,
        S.shade({
          albedo: texture(c, q).bias(-0.7).rgb,
          rough: clamp(b.z, 0.15, 1),
          normal: S.bump(n, q, b, 1),
          geo: n,
          bias: 1.6,
        }),
      )
    m.positionNode = S.place(swarmNow, swarmBefore)
    return m
  }

  /** 根に付いた土のかたまり。 */
  private dirt: Promise<THREE.Material> | null = null
  soil(): Promise<THREE.Material> {
    return (this.dirt ??= (async () => {
      const [c, nm] = await Promise.all([this.assets.color('soil'), this.assets.relief('soil')]),
        S = this.S,
        n = normalize(normalWorldGeometry),
        p = varying(positionGeometry),
        q = TSL.vec2(p.x.add(p.y.mul(0.7)) as never, p.z.sub(p.y.mul(0.6)) as never) as unknown as N,
        t = texture(c, q.mul(1.3)).bias(-0.4),
        b = S.relief(nm, q.mul(1.3), -0.3)
      return solid(
        'loose_soil',
        S.shade({
          albedo: t.rgb.mul(vec3(0.4, 0.34, 0.29)),
          rough: float(0.95),
          normal: S.bump(n, q.mul(1.3), b, 1.4),
          geo: n,
          ao: b.z.mul(0.6).add(0.4),
        }),
      )
    })())
  }
}

/** 小物の並びの番号から決まる、色の違いの乱数。町の小物（herd.ts）と同じ式。 */
export const seedOf = ({ p }: Prop): number => Math.abs((Math.sin(p[0] * 12.9 + p[2] * 78.2) * 43758.5) % 1)

/** 鉢の素材を、鉢（土の面まで）と植物に分ける。 */
function split(g: THREE.BufferGeometry, k: PotKind): [pot: THREE.BufferGeometry | null, plant: THREE.BufferGeometry | null] {
  const p = g.getAttribute('position'),
    idx = g.index ? Array.from(g.index.array) : Array.from({ length: p.count }, (_, i) => i),
    sets: [number[], number[]] = [[], []]
  for (let i = 0; i < idx.length; i += 3) {
    const v = [0, 1, 2].map((q) => idx[i + q]),
      low = Math.min(...v.map((q) => p.getY(q))),
      far = Math.max(...v.map((q) => Math.hypot(p.getX(q) - k.axis[0], p.getZ(q) - k.axis[1])))
    sets[low > k.plant.above || (low > k.soil - 0.004 && far < k.plant.near) ? 1 : 0].push(...v)
  }
  return sets.map((s) => {
    if (!s.length) return null
    const h = g.clone()
    h.setIndex(s)
    return h
  }) as [THREE.BufferGeometry | null, THREE.BufferGeometry | null]
}

/** でこぼこの丸いかたまり（半径 1）。 */
function clod(): THREE.BufferGeometry {
  const g = mergeVertices(new THREE.IcosahedronGeometry(1, 5).deleteAttribute('uv').deleteAttribute('normal')),
    p = g.getAttribute('position')
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i),
      k = 1 + 0.13 * Math.sin(x * 5 + 2) * Math.sin(y * 4.6 + 1) + 0.08 * Math.sin(z * 11 + 2) * Math.sin(x * 10 + y * 8)
    p.setXYZ(i, x * k, y * k, z * k)
  }
  g.computeVertexNormals()
  return g
}
let lump: THREE.BufferGeometry | null = null

export interface Potted {
  shape: Shape
  parts: Part[]
  shadow: ShadowPart[]
  /** 植物。鉢が割れると、根に土を付けたまま倒れる。 */
  plant: { shape: Shape; parts: Part[]; shadow: ShadowPart[]; at: THREE.Vector3; mass: number } | null
  /** 体の中心の、置き場所（素材の原点）からのずれ。 */
  offset: THREE.Vector3
}

/**
 * 鉢 1 つの作り。pot は鉢の小物、grown はそこに植えてある草の小物（鉢と植物が 1 つの素材なら空）、sunk は地面に埋まっている深さ（m）。
 * 体の座標は、鉢の軸の上で、高さのまん中を原点にする。
 */
export async function potted(
  look: PropLook,
  k: PotKind,
  pot: Pick<Prop, 'n' | 'p' | 'r' | 's'>,
  grown: Prop[],
  sunk: number,
): Promise<Potted> {
  const s = pot.s,
    top = k.line[k.line.length - 1][1] * s,
    // 地面より下の部分は、ないものとして扱う
    h = (top - sunk) / 2,
    offset = new THREE.Vector3(k.axis[0] * s, sunk + h, k.axis[1] * s),
    local = new THREE.Matrix4().makeTranslation(-offset.x, -offset.y, -offset.z).multiply(new THREE.Matrix4().makeScale(s, s, s)),
    parts: Part[] = [],
    green: Part[] = []
  for (const { geometry, skin } of look.shape(pot.n)) {
    const leafy = /leaves/.test(skin),
      material = await look.skin(skin, leafy),
      [a, b] = leafy ? [null, geometry] : split(geometry, k)
    if (a) parts.push({ geometry: a, material, local })
    if (b) green.push({ geometry: b, material, local })
  }
  for (const g of grown)
    for (const { geometry, skin } of look.shape(g.n)) {
      // 草の置き場所を、鉢の座標に直す
      const d = new THREE.Vector3(g.p[0] - pot.p[0], g.p[1] - pot.p[1], g.p[2] - pot.p[2]).applyAxisAngle(UP, -pot.r).sub(offset),
        m = new THREE.Matrix4().compose(d, new THREE.Quaternion().setFromAxisAngle(UP, g.r - pot.r), new THREE.Vector3(g.s, g.s, g.s))
      green.push({ geometry, material: await look.skin(skin, true), local: m })
    }
  const rim = k.line[k.line.length - 1][0] * s,
    base = k.line[0][0] * s,
    [belly, high] = k.line.reduce((a, b) => (b[0] > a[0] ? b : a)),
    rings: [number, number][] = [
      [base, -h],
      [belly * s, high * s - offset.y],
      [rim, h],
    ],
    shape: Shape = { kind: 'cone', r0: base, r1: Math.max(rim, belly * s * 0.96), h, rings },
    shadow: ShadowPart[] = [
      { shape: { kind: 'cone', r0: base, r1: rim, h }, at: new THREE.Vector3(), reach: Math.hypot(Math.max(rim, base), h), dark: 1 },
    ]
  if (!green.length) return { shape, parts, shadow, plant: null, offset }

  // ---- 植物。根の土から葉先までを 1 つの体にする
  const box = new THREE.Box3()
  for (const g of green)
    box.union(new THREE.Box3().setFromBufferAttribute(g.geometry.getAttribute('position') as THREE.BufferAttribute).applyMatrix4(g.local))
  const level = k.soil * s - offset.y,
    root = rim * 0.66,
    deep = Math.min(root * 1.1, k.soil * s * 0.6),
    foot = level - deep,
    half = (box.max.y - foot) / 2,
    mid = foot + half,
    spread = Math.max(box.max.x - box.min.x, box.max.z - box.min.z) / 2,
    crown = (box.max.y - level) / 2,
    leaves: ShadowPart = {
      shape: { kind: 'ball', r: Math.min(spread, crown) * 0.8 },
      at: new THREE.Vector3(0, level + crown, 0),
      reach: Math.min(spread, crown) * 0.85,
      dark: 0.5,
    },
    lower = new THREE.Matrix4().makeTranslation(0, -mid, 0)
  lump ??= clod()
  shadow.push(leaves)
  return {
    // 茎と太い枝も、壁や地面に当たる。葉はしなるので、当たりに含めない
    shape: { ...shape, rings: [...rings, [spread * 0.1, level + crown * 1.4]] },
    parts: [...parts, ...green],
    shadow,
    offset,
    plant: {
      shape: {
        kind: 'cone',
        r0: root,
        r1: spread * 0.4,
        h: half,
        rings: [
          [root * 0.8, -half],
          [root, -half + deep],
          [spread * 0.4, half * 0.8],
        ],
      },
      parts: [
        ...green.map((g) => ({ ...g, local: lower.clone().multiply(g.local) })),
        {
          geometry: lump,
          material: await look.soil(),
          local: new THREE.Matrix4()
            .makeTranslation(0, -half + deep / 2, 0)
            .multiply(new THREE.Matrix4().makeScale(root, deep * 0.62, root)),
        },
      ],
      shadow: [
        { ...leaves, at: leaves.at.clone().setY(leaves.at.y - mid) },
        { shape: { kind: 'ball', r: deep * 0.6 }, at: new THREE.Vector3(0, -half + deep / 2, 0), reach: deep * 0.7, dark: 1 },
      ],
      at: new THREE.Vector3(0, mid, 0),
      mass: k.mass * 0.3,
    },
  }
}
const UP = new THREE.Vector3(0, 1, 0)
