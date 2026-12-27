import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Assets } from '../render/assets'
import type { N, Shading } from '../render/shading'
import type { Town } from '../render/world'
import type { Shape, Stuff } from './body'
import { faceAt } from './floor'
import type { Ink } from './marks'
import type { Part, ShadowPart } from './potted'
import { Build } from './shapes'
import { solid } from './solid'

const {
  Fn,
  abs,
  atan,
  attribute,
  clamp,
  float,
  floor,
  fract,
  length,
  max,
  min,
  mix,
  normalWorldGeometry,
  normalize,
  positionGeometry,
  positionWorld,
  sin,
  smoothstep,
  step,
  texture,
  varying,
  vec2,
  vec3,
  vec4,
} = TSL as unknown as Record<string, N>

/** 塀を塗っている、水色のペンキ。 */
export const PAINT: Ink = { color: [0.17, 0.35, 0.34], spread: 11 }
const HUE = PAINT.color

// ---------------------------------------------------------------- 缶とはけ
/** 缶の半径と、高さの半分（m）。 */
const R = 0.082,
  H = 0.092
export const PAINT_H = H
export const PAINT_STUFF: Stuff = { mass: 1.4, friction: 0.5, bounce: 0.1, roll: 1.1, tag: 'paint', lift: 0, kick: 1.45 }
export const BRUSH_STUFF: Stuff = { mass: 0.09, friction: 0.5, bounce: 0.15, roll: 3, tag: 'brush', lift: 0.5 }

/** 印は、0 が鉄、1 が紙のラベル、2 が内側、3 が中のペンキ、4 が針金の持ち手。 */
function tin(): THREE.BufferGeometry {
  const b = new Build(),
    top = H - 0.036
  b.lathe(
    [
      [0, -H + 0.003, 0, 0],
      [R - 0.004, -H + 0.003, 0, 0],
      [R, -H, 0, 0],
      [R + 0.0012, -H + 0.003, 0, 0],
      [R, -H + 0.006, 0, 0],
      [R, -H + 0.02, 0, 0],
    ],
    44,
  )
  b.lathe(
    [
      [R + 0.0002, -H + 0.02, 1, 1],
      [R + 0.0002, H - 0.022, 0, 1],
    ],
    44,
  )
  b.lathe(
    [
      [R, H - 0.022, 0, 0],
      [R, H - 0.006, 0, 0],
      [R + 0.0022, H - 0.004, 0, 0],
      [R + 0.0018, H, 0, 0],
      [R - 0.002, H + 0.0006, 0, 0],
      // ふたのはまる、内側の溝
      [R - 0.006, H - 0.003, 0, 2],
      [R - 0.01, H - 0.0035, 0, 2],
      [R - 0.011, H - 0.006, 0, 2],
      [R - 0.0022, H - 0.011, 0, 2],
      [R - 0.0022, top, 0, 2],
    ],
    44,
  )
  b.lathe(
    [
      [R - 0.0022, top, 0, 2],
      [R - 0.0022, -H + 0.005, 0, 2],
      [0, -H + 0.005, 0, 2],
    ],
    44,
  )
  const own = b.done(),
    // 倒した持ち手。両側の耳から、缶の前へ垂れる
    wire = new THREE.TubeGeometry(
      new THREE.CatmullRomCurve3(
        Array.from({ length: 13 }, (_, i) => {
          const a = (i / 12) * Math.PI
          return new THREE.Vector3(
            Math.cos(a) * (R + 0.004),
            H - 0.026 - Math.sin(a) * 0.078,
            Math.sin(a) * 0.024 + Math.sqrt(1 - Math.cos(a) ** 2) * (R - 0.016),
          )
        }),
      ),
      40,
      0.0016,
      6,
    )
  wire.setAttribute('mark', new THREE.Float32BufferAttribute(new Float32Array(wire.getAttribute('position').count).fill(4), 1))
  return mergeGeometries([own, wire])
}

/** 缶の中のペンキの面。壁ぎわだけ、少しせり上がる。 */
function surface(): THREE.BufferGeometry {
  const b = new Build(),
    top = H - 0.036
  b.lathe(
    [
      [R - 0.0024, top + 0.0012, 0, 3],
      [R - 0.006, top, 0, 3],
      [0, top, 0, 3],
    ],
    44,
  )
  return b.done()
}

/** ラベルの絵。実在しない銘柄。 */
function label(): THREE.CanvasTexture {
  const c = document.createElement('canvas'),
    W = (c.width = 1024),
    Hh = (c.height = 300),
    g = c.getContext('2d')!,
    sans = '"Hiragino Sans","Yu Gothic","Noto Sans JP",sans-serif'
  g.fillStyle = '#ece9df'
  g.fillRect(0, 0, W, Hh)
  g.fillStyle = '#24557a'
  g.fillRect(0, 0, W, 58)
  g.fillRect(0, Hh - 26, W, 26)
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  for (const x of [256, 768]) {
    g.fillStyle = '#ece9df'
    g.font = `700 34px ${sans}`
    g.fillText('水性・屋外用', x, 30)
    g.fillStyle = '#1d2a33'
    g.font = `800 84px ${sans}`
    g.fillText('へいペンキ', x, 122)
    g.font = `600 32px ${sans}`
    g.fillText('ブロック・モルタル　1.6 L', x, 190)
    g.fillStyle = '#7ab5ae'
    g.fillRect(x - 170, 218, 90, 40)
    g.fillStyle = '#1d2a33'
    g.fillText('みずいろ', x + 30, 240)
  }
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.wrapS = THREE.RepeatWrapping
  t.anisotropy = 8
  t.flipY = false
  return t
}

type Made = { shape: Shape; parts: Part[]; shadow: ShadowPart[] }

/** ふたの開いた、使いかけのペンキの缶。 */
export function paintTin(S: Shading): Made {
  const n0 = normalize(normalWorldGeometry),
    p = varying(positionGeometry),
    mark = varying(attribute('mark', 'float')),
    is = (k: number) => smoothstep(0.5, 0.4, abs(mark.sub(k))),
    turn = atan(p.z, p.x),
    a = S.noise(vec2(turn.mul(0.16), p.y.mul(0.6))),
    b = S.noise(vec2(turn.mul(1.3), p.y.mul(9))),
    // 口からたれた筋。筋ごとに長さが違う
    lane = floor(turn.mul(5)),
    len = S.noise(vec2(lane.mul(0.137), 0.31)),
    mid = abs(fract(turn.mul(5)).sub(0.5).add(len.y.sub(0.5).mul(0.4))),
    low = float(H).sub(max(len.x.sub(0.55), 0).mul(0.6)),
    drip = smoothstep(0.2, 0.12, mid)
      .mul(smoothstep(low, low.add(0.004), p.y))
      .mul(step(0.55, len.x)),
    rim = smoothstep(H - 0.007, H - 0.003, p.y),
    wet = max(max(is(3), is(2).mul(smoothstep(0.35, 0.5, a.y.add(0.12)))), max(drip, rim.mul(smoothstep(0.3, 0.45, b.x)))).toVar(),
    steel = vec3(0.52, 0.52, 0.5).mul(b.y.mul(0.2).add(0.85)),
    base = mix(steel, texture(label(), S.uv0).rgb.mul(0.85), is(1)),
    material = solid(
      'paint-tin',
      S.shade({
        albedo: mix(base, vec3(...HUE).mul(a.x.mul(0.1).add(0.95)), wet),
        rough: mix(mix(float(0.32), float(0.6), is(1)), float(0.16), wet),
        metal: float(1)
          .sub(wet)
          .mul(float(1).sub(is(1)))
          .mul(0.85),
        normal: normalize(n0.add(b.xyz.sub(0.5).mul(0.03))),
        geo: n0,
        // 中は、缶の壁で空がふさがれる
        ao: mix(
          float(1),
          smoothstep(H - 0.09, H, p.y)
            .mul(0.6)
            .add(0.3),
          max(is(2), is(3)),
        ),
      }),
    )
  return {
    shape: { kind: 'cone', r0: R, r1: R, h: H },
    parts: [
      { geometry: tin(), material, local: new THREE.Matrix4() },
      { geometry: surface(), material, local: new THREE.Matrix4(), liquid: true },
    ],
    shadow: [{ shape: { kind: 'cone', r0: R, r1: R, h: H }, at: new THREE.Vector3(), reach: Math.hypot(R, H), dark: 1 }],
  }
}

/** 柄の平たい、はけ。長い方が x で、毛が + の側。 */
export function brush(S: Shading): Made {
  const X = 0.105,
    Y = 0.008,
    Z = 0.026,
    part = (g: THREE.BufferGeometry, mark: number) => {
      const f = g.index ? g.toNonIndexed() : g
      f.setAttribute('mark', new THREE.Float32BufferAttribute(new Float32Array(f.getAttribute('position').count).fill(mark), 1))
      f.deleteAttribute('uv')
      f.computeVertexNormals()
      return f
    },
    grip = new THREE.Shape()
  grip.moveTo(0.018, -0.02)
  grip.bezierCurveTo(-0.02, -0.018, -0.03, -0.008, -0.06, -0.009)
  grip.bezierCurveTo(-0.085, -0.012, -X, -0.012, -X, 0)
  grip.bezierCurveTo(-X, 0.012, -0.085, 0.012, -0.06, 0.009)
  grip.bezierCurveTo(-0.03, 0.008, -0.02, 0.018, 0.018, 0.02)
  grip.closePath()
  // 毛は先ほど薄く、少しばらける
  const hair = new THREE.BoxGeometry(0.056, 2 * Y - 0.003, 0.046, 6, 1, 18),
    pos = hair.getAttribute('position')
  for (let i = 0; i < pos.count; i++) {
    const t = (pos.getX(i) + 0.028) / 0.056
    pos.setXYZ(
      i,
      pos.getX(i) + 0.05 + t * 0.004 * Math.sin(pos.getZ(i) * 900),
      pos.getY(i) * (1 - 0.62 * t) - 0.003 * t * t,
      pos.getZ(i) * (1 + 0.1 * t),
    )
  }
  const geometry = mergeGeometries([
      part(
        new THREE.ExtrudeGeometry(grip, {
          depth: 0.009,
          bevelEnabled: true,
          bevelSize: 0.0015,
          bevelThickness: 0.0015,
          bevelSegments: 2,
          curveSegments: 8,
        })
          .rotateX(-Math.PI / 2)
          .translate(0, -0.0045, 0),
        0,
      ),
      part(new THREE.BoxGeometry(0.022, 2 * Y - 0.001, 0.047).translate(0.017, 0, 0), 1),
      part(hair, 2),
    ]),
    n0 = normalize(normalWorldGeometry),
    p = varying(positionGeometry),
    mark = varying(attribute('mark', 'float')),
    is = (k: number) => smoothstep(0.5, 0.4, abs(mark.sub(k))),
    a = S.noise(p.xz.mul(7.7)),
    strand = S.noise(vec2(p.x.mul(1.3), p.z.mul(26))),
    // 毛はたっぷり、金具と柄には点々と付いている
    wet = max(
      is(2).mul(smoothstep(0.024, 0.04, p.x.add(a.x.sub(0.5).mul(0.02)))),
      smoothstep(0.62, 0.7, a.y.add(smoothstep(-0.02, 0.03, p.x).mul(0.12))),
    ),
    wood = mix(vec3(0.52, 0.33, 0.15), vec3(0.36, 0.2, 0.085), S.noise(vec2(p.x.mul(1.2), p.z.mul(11))).x)
  return {
    shape: { kind: 'box', x: X, y: Y, z: Z },
    parts: [
      {
        geometry,
        material: solid(
          'brush',
          S.shade({
            albedo: mix(
              mix(mix(wood, vec3(0.5, 0.49, 0.46), is(1)), vec3(0.2, 0.15, 0.1), is(2)).mul(strand.x.mul(is(2)).mul(0.5).add(0.8)),
              vec3(...HUE).mul(strand.y.mul(0.3).add(0.8)),
              wet,
            ),
            rough: mix(float(0.55), float(0.2), wet),
            metal: is(1).mul(0.85).mul(float(1).sub(wet)),
            normal: normalize(n0.add(vec3(0, 0, strand.x.sub(0.5)).mul(is(2).mul(0.5)))),
            geo: n0,
          }),
        ),
        local: new THREE.Matrix4(),
      },
    ],
    shadow: [
      { shape: { kind: 'box', x: 0.05, y: 0.006, z: 0.01 }, at: new THREE.Vector3(-0.055, 0, 0), reach: 0.052, dark: 1 },
      { shape: { kind: 'box', x: 0.04, y: 0.007, z: 0.022 }, at: new THREE.Vector3(0.04, 0, 0), reach: 0.047, dark: 1 },
    ],
  }
}

// ---------------------------------------------------------------- 塀
/**
 * 塗りかけの塀。wall は塀の南の端の、路地に向いた面の足もと。ここから北（-z）へ long（m）だけ塗ってある。
 * sheet は、缶を置くために敷いた段ボールのまん中と、向き。
 */
export interface FenceDef {
  wall: [number, number, number]
  long: number
  sheet: [number, number, number, number]
}
/** 塀の高さ（笠木の下まで、m）と、ローラーの幅。 */
const TALL = 1.6,
  ROLL = 0.18

/** 塗りかけの塀と、足もとの段ボール。どちらも、町の面に薄く重ねて描く。 */
export async function fence(assets: Assets, town: Town, def: FenceDef): Promise<THREE.Group> {
  const S = town.shading,
    [x, y, z] = def.wall,
    group = new THREE.Group(),
    joints = await assets.relief('cblock'),
    face = faceAt(town, 'cblock', new THREE.Vector3(x, y + 0.5, z - 0.5), new THREE.Vector3(1, 0, 0)),
    long = def.long + 0.5
  if (!face) console.warn('塗りかけの塀の面が見つかりません')
  const g = new THREE.PlaneGeometry(long, TALL).rotateY(Math.PI / 2).translate(x + 0.003, y + TALL / 2, z - long / 2),
    m = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -4,
    }),
    W = varying(positionGeometry)
  m.name = 'paint-wall'
  m.colorNode = Fn(() => {
    const u = float(z).sub(W.z).toVar(),
      v = W.y.sub(y).toVar(),
      wide = S.noise(vec2(u, v).mul(0.7)).toVar(),
      nap = S.noise(vec2(u, v).mul(5.3)).toVar(),
      // 模様のます目が、かすれの点の並びに出ないよう、斜めに引く
      speck = S.noise(vec2(u.add(v.mul(0.62)), v.sub(u.mul(0.62))).mul(23)).toVar(),
      // ローラーで、上から下へ、少し斜めに塗る。帯ごとに、始まりと終わりの高さが違う
      across = u.add(v.sub(0.8).mul(0.035)).add(nap.w.sub(0.5).mul(0.025)).add(wide.z.sub(0.5).mul(0.05)).div(ROLL).toVar(),
      lane = floor(across),
      r = S.noise(vec2(lane.mul(0.271).add(0.07), 0.43)).toVar(),
      late = smoothstep(0.2, 1, lane.add(1).mul(ROLL / def.long)),
      // まだ 1 度目の途中。笠木のすぐ下と、足もとは塗っていない。端に近い帯ほど、短い
      bottom = mix(float(0.24), float(0.72), late).add(r.x.sub(0.5).mul(0.7)).max(0.12),
      top = float(TALL - 0.05).sub(r.y.mul(mix(float(0.05), float(0.22), late))),
      side = fract(across).sub(0.5).abs(),
      band = smoothstep(bottom.sub(0.02), bottom.add(0.05), v.add(nap.x.sub(0.5).mul(0.06)))
        .mul(smoothstep(top, top.sub(0.03), v.add(nap.y.sub(0.5).mul(0.03))))
        .mul(smoothstep(0.02, 0.035, u))
        .mul(step(lane, float(Math.round(def.long / ROLL) - 1)))
        .toVar(),
      b = S.relief(joints, face ? face.uv(W).div(1.6) : vec2(u, v).div(1.6), -0.4).toVar(),
      // かすれ。帯の終わりと両脇ほど薄く、くぼんだ目地には、ローラーが届いていない
      thin = mix(float(0.14), float(0.42), late.mul(smoothstep(0.3, 0.8, r.z)))
        .add(smoothstep(0.3, 0, v.sub(bottom)).mul(0.42))
        .add(smoothstep(0.38, 0.5, side).mul(mix(float(0.16), float(0.34), late)))
        .add(smoothstep(0.8, 0.45, b.z).mul(0.5)),
      cover = band
        .mul(smoothstep(thin.sub(0.16), thin.add(0.06), speck.x.mul(0.45).add(nap.y.mul(0.55)).add(b.z.sub(0.5).mul(0.25))))
        .toVar(),
      // 透かしの入ったブロックの穴
      hole = min(abs(fract(u.sub(1.2).div(1.6).add(0.5)).sub(0.5).mul(1.6).sub(0.2)).sub(0.2), float(1)),
      open = step(max(hole, abs(v.sub(1.3)).sub(0.1)), 0),
      n0 = vec3(1, 0, 0),
      dent = b.xy.mul(2).sub(1),
      n = normalize(n0.add(vec3(0, dent.y.negate(), dent.x.negate()).mul(0.75)).add(vec3(0, nap.z.sub(0.5), nap.w.sub(0.5)).mul(0.05)))
    return vec4(
      S.shade({
        // 二度塗りの途中なので、むらがある
        albedo: vec3(...HUE)
          .mul(wide.x.mul(0.14).add(0.93))
          .mul(side.mul(0.08).add(0.98)),
        rough: clamp(float(0.4).add(wide.y.sub(0.5).mul(0.2)), 0.25, 0.6),
        normal: n,
        geo: n0,
        ao: b.z.mul(0.6).add(0.4),
        uv1: face?.baked(W),
      }),
      cover.mul(float(1).sub(open)),
    )
  })()
  const wall = new THREE.Mesh(g, m)
  wall.renderOrder = 1

  // 段ボール
  const [sx, sy, sz, turn] = def.sheet,
    card = new THREE.BoxGeometry(0.56, 0.005, 0.42).rotateY(turn).translate(sx, sy + 0.0025, sz),
    cm = new THREE.MeshBasicNodeMaterial(),
    q = positionWorld.xz.sub(vec2(sx, sz)),
    c = Math.cos(turn),
    s = Math.sin(turn),
    l = vec2(q.x.mul(c).sub(q.y.mul(s)), q.x.mul(s).add(q.y.mul(c))),
    k = S.noise(l.mul(1.9).add(0.2)),
    drops = S.noise(l.mul(11.7)),
    crease = smoothstep(0.004, 0, abs(l.x.sub(0.07).add(k.w.sub(0.5).mul(0.01)))),
    ring = abs(length(l.sub(vec2(0.05, -0.02))).sub(R)),
    spill = max(
      smoothstep(0.83, 0.845, drops.x.add(k.y.sub(0.5).mul(0.22))),
      smoothstep(0.004, 0.001, ring).mul(smoothstep(0.45, 0.6, k.z)),
    ),
    flute = sin(l.y.mul(900))
      .mul(0.035)
      .sub(crease.mul(0.25))
      .sub(smoothstep(0.55, 0.8, k.x).mul(0.18)),
    n1 = normalize(normalWorldGeometry)
  cm.name = 'cardboard'
  cm.colorNode = S.shade({
    albedo: mix(vec3(0.245, 0.168, 0.1).mul(k.x.mul(0.25).add(0.85)).mul(flute.add(1)), vec3(...HUE), spill),
    rough: mix(float(0.9), float(0.3), spill),
    normal: n1,
    geo: n1,
  })
  const sheet = new THREE.Mesh(card, cm)
  sheet.userData.d = 0
  group.add(wall, sheet)
  for (const o of [wall, sheet]) o.matrixAutoUpdate = false
  return group
}
