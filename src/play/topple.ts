import * as THREE from 'three/webgpu'
import type { WorldInfo } from '../render/assets'
import type { Shape, Stuff } from './body'
import type { Part, PropLook, ShadowPart } from './potted'

/** 倒せる小物の 1 種類。 */
export interface Toppler {
  stuff: Stuff
  /** 小さくて、猫がよけずに蹴散らせる。false なら、猫は中へ入れない。 */
  small: boolean
  /** 立てかけてある傾き（ラジアン）。前後の向きに倒した分。 */
  lean?: number
  /** 桶やごみ箱のような、丸い物。影の形だけに使う。 */
  round?: boolean
  /** 柄や脚ばかりで、すき間の多い物。足もとの暗がりを薄くする。 */
  sparse?: boolean
  /** 細い取っ手など、これより上（高さの割合）は面に触れない。省くと、全部が触れる。 */
  below?: number
  /** 入っている水。spread は、倒したときに広がる半径（m）。level と wide は、水面の、体の中心からの高さと半径（m）。 */
  water?: { spread: number; level: number; wide: number }
  /** 胴の太さの倍率。脚や取っ手が張り出した物で、前足が触れる胴を細くする。 */
  slim?: [x: number, y: number, z: number]
}

/**
 * 町に置いてある小物のうち、はたく・ぶつかると倒れる物。名前は町の小物（world.json の props）と同じ。
 * ビールケースや、はしごなど、屋根への足場になる物は入れない。
 */
export const TOPPLERS: Record<string, Toppler> = {
  broom: {
    small: true,
    sparse: true,
    lean: -0.42,
    slim: [0.5, 1, 0.8],
    stuff: { mass: 0.7, friction: 0.45, bounce: 0.18, roll: 1.2, tag: 'broom' },
  },
  stool: {
    small: false,
    sparse: true,
    slim: [0.8, 1, 0.8],
    stuff: { mass: 2.4, friction: 0.8, bounce: 0.14, roll: 1.6, tag: 'stool', kick: 3.8 },
  },
  chair: {
    small: false,
    sparse: true,
    slim: [0.8, 1, 0.8],
    stuff: { mass: 2.2, friction: 0.42, bounce: 0.2, roll: 1.8, tag: 'chair', kick: 3.1 },
  },
  bucket: {
    small: false,
    round: true,
    below: 0.72,
    water: { spread: 0.36, level: 0.03, wide: 0.158 },
    slim: [0.9, 1, 0.9],
    stuff: { mass: 1.6, friction: 0.5, bounce: 0.14, roll: 0.9, tag: 'bucket', kick: 1.7 },
  },
  tub: {
    small: false,
    round: true,
    water: { spread: 0.46, level: 0.06, wide: 0.28 },
    slim: [0.9, 1, 0.9],
    stuff: { mass: 3.4, friction: 0.5, bounce: 0.12, roll: 1, tag: 'tub', kick: 2.6 },
  },
  trashcan: {
    small: false,
    round: true,
    slim: [0.8, 1, 0.9],
    stuff: { mass: 3.2, friction: 0.42, bounce: 0.18, roll: 0.9, tag: 'bin', kick: 3.7 },
  },
  aboard: { small: false, slim: [0.95, 1, 0.5], stuff: { mass: 3.4, friction: 0.5, bounce: 0.1, roll: 2, tag: 'sign', kick: 5 } },
  can: { small: true, slim: [0.9, 0.9, 0.6], stuff: { mass: 0.8, friction: 0.45, bounce: 0.2, roll: 1.6, tag: 'jouro' } },
  basket2: { small: true, stuff: { mass: 0.35, friction: 0.6, bounce: 0.2, roll: 1, tag: 'basket' } },
}

type Prop = WorldInfo['props'][number]
/** 桶に入っている水。mouth は、体の中心から桶の口までの高さ（m）。ほかは Toppler と同じ。 */
export interface Water {
  spread: number
  level: number
  wide: number
  mouth: number
}

export interface Toppling {
  shape: Shape
  parts: Part[]
  shadow: ShadowPart[]
  water?: Water
  /** 体の中心の、置き場所（素材の原点）からのずれ。 */
  offset: THREE.Vector3
  /** 高さと、いちばん太い所の半径（m）。 */
  tall: number
  wide: number
}

/** 形の出っ張りの点（top より下だけ）。向きを変えながら、いちばん遠い頂点を拾う。脚の先も、丸い縁も、これで面に触れる。 */
export function corners(geos: THREE.BufferGeometry[], m: THREE.Matrix4, top = Infinity): THREE.Vector3[] {
  const all = geos.flatMap((g) => {
      const p = g.getAttribute('position')
      return Array.from({ length: p.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(p, i).applyMatrix4(m))
    }),
    touch = all.filter((p) => p.y < top),
    out: THREE.Vector3[] = [],
    dir = new THREE.Vector3()
  for (const e of [-1.45, -0.7, 0, 0.7, 1.45])
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + 0.1
      dir.set(Math.cos(a) * Math.cos(e), Math.sin(e), Math.sin(a) * Math.cos(e))
      const far = touch.reduce((b, p) => (p.dot(dir) > b.dot(dir) ? p : b))
      if (!out.some((p) => p.distanceTo(far) < 0.025)) out.push(far)
    }
  return out
}

const made = new Map<string, Promise<Toppling>>()
/** 小物 1 つの、倒せる作り。同じ種類で同じ大きさなら使い回す。 */
export function toppling(look: PropLook, t: Toppler, { n, s }: Pick<Prop, 'n' | 's'>): Promise<Toppling> {
  const key = `${n} ${s}`
  let m = made.get(key)
  if (!m) made.set(key, (m = build(look, t, { n, s })))
  return m
}

/** 体の座標は、傾きを起こした箱のまん中を原点にする。 */
async function build(look: PropLook, t: Toppler, prop: Pick<Prop, 'n' | 's'>): Promise<Toppling> {
  const shapes = look.shape(prop.n),
    m = new THREE.Matrix4().makeRotationX(-(t.lean ?? 0)).scale(new THREE.Vector3(prop.s, prop.s, prop.s)),
    box = new THREE.Box3(),
    v = new THREE.Vector3()
  for (const { geometry } of shapes) {
    const p = geometry.getAttribute('position')
    for (let i = 0; i < p.count; i++) box.expandByPoint(v.fromBufferAttribute(p, i).applyMatrix4(m))
  }
  const mid = box.getCenter(new THREE.Vector3()),
    half = box.getSize(new THREE.Vector3()).multiplyScalar(0.5),
    [sx, sy, sz] = t.slim ?? [1, 1, 1],
    local = new THREE.Matrix4().makeTranslation(-mid.x, -mid.y, -mid.z).multiply(m),
    core = { kind: 'box' as const, x: half.x * sx, y: half.y * sy, z: half.z * sz }
  return {
    shape: {
      ...core,
      pts: corners(
        shapes.map((s) => s.geometry),
        local,
        half.y * (2 * (t.below ?? 1) - 1) + 0.001,
      ),
    },
    parts: await Promise.all(shapes.map(async ({ geometry, skin }) => ({ geometry, material: await look.skin(skin, false), local }))),
    shadow: [
      {
        shape: t.round ? { kind: 'cone', r0: core.z * 0.85, r1: core.z, h: core.y } : core,
        at: new THREE.Vector3(),
        reach: Math.hypot(core.x, core.y, core.z),
        dark: t.sparse ? 0.35 : 0.9,
      },
    ],
    water: t.water && {
      spread: t.water.spread,
      level: t.water.level * prop.s,
      wide: t.water.wide * prop.s,
      mouth: half.y * (2 * (t.below ?? 1) - 1),
    },
    offset: mid.applyAxisAngle(new THREE.Vector3(1, 0, 0), t.lean ?? 0),
    tall: 2 * half.y,
    wide: Math.max(half.x, half.z),
  }
}
