import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import type { N, Shading } from '../render/shading'
import type { Shape, Stuff } from './body'
import type { Part, ShadowPart } from './potted'
import { Build } from './shapes'
import { solid } from './solid'

const {
  abs,
  atan,
  attribute,
  float,
  mix,
  normalWorldGeometry,
  normalize,
  positionGeometry,
  smoothstep,
  step,
  texture,
  varying,
  vec2,
  vec3,
} = TSL as unknown as Record<string, N>

/** 三角コーン。底に重しが入っていて、重心は低い。長さは m。 */
const TALL = 0.7,
  LOW = 0.22,
  FLANGE = 0.035,
  FOOT = 0.14,
  TOP = 0.027,
  /** 高さ 1 m あたりの、半径の減り方。 */
  TAPER = (FOOT - TOP) / TALL
export const CONE_STUFF: Stuff = { mass: 1.6, friction: 0.7, bounce: 0.22, roll: 2.4, tag: 'cone', lift: 0.25 }
/** 斜めの面は重心の上下に同じだけ延ばした円すい台で、床に触れる所は四角い台の輪で表す。 */
const SHAPE: Shape = {
  kind: 'cone',
  r0: TOP + 2 * (TALL - LOW) * TAPER,
  r1: TOP,
  h: TALL - LOW,
  rings: [
    [0.19, -LOW],
    [0.19, FLANGE - LOW],
    [TOP, TALL - LOW],
  ],
}

/** 印 0 は本体、1 は貼り紙。 */
function geometry(paper: boolean): THREE.BufferGeometry {
  const b = new Build(),
    r = (y: number) => FOOT - TAPER * y,
    wall: [number, number, number, number][] = []
  for (let y = FLANGE; y < TALL - 0.004; y += 0.0332) wall.push([r(y), y - LOW, y / TALL, 0])
  b.lathe(
    [
      ...wall,
      [TOP, TALL - 0.004 - LOW, 1, 0],
      [TOP - 0.003, TALL - LOW, 1, 0],
      [TOP - 0.008, TALL - LOW, 1, 0],
      [TOP - 0.009, TALL - 0.03 - LOW, 1, 0],
    ],
    40,
  )
  // 台。角を落とした四角の板
  const w = 0.183,
    cut = 0.03,
    ring = (y: number, k: number): THREE.Vector3[] =>
      [
        [w - cut, -w],
        [w, -w + cut],
        [w, w - cut],
        [w - cut, w],
        [-w + cut, w],
        [-w, w - cut],
        [-w, -w + cut],
        [-w + cut, -w],
      ].map(([x, z]) => new THREE.Vector3(x * k, y - LOW, z * k)),
    no: [number, number][] = [
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0],
    ],
    [a, c, d] = [ring(0, 1), ring(FLANGE - 0.006, 1), ring(FLANGE, 0.965)],
    up = [0, 1, 0],
    mid = b.vert([0, FLANGE - LOW, 0], up, 0, 0),
    top = d.map((p) => b.vert(p.toArray(), up, 0, 0))
  for (let i = 0; i < 8; i++) {
    const j = (i + 1) % 8
    b.flat([a[i], c[i], c[j], a[j]], no)
    b.flat([c[i], d[i], d[j], c[j]], no)
    b.idx.push(top[i], mid, top[j])
  }
  if (paper) {
    // 雨よけの袋に入れて、巻くように貼った紙。+z を向く
    const N = 12,
      [y0, y1] = [0.235, 0.425],
      spot = (i: number, y: number) => {
        const a1 = ((i / N - 0.5) * 0.146) / r((y0 + y1) / 2),
          R = r(y) + 0.0016 + 0.0012 * Math.sin(i * 1.3 + y * 40)
        return new THREE.Vector3(Math.sin(a1) * R, y - LOW, Math.cos(a1) * R)
      }
    for (let i = 0; i < N; i++)
      b.flat(
        [spot(i, y0), spot(i + 1, y0), spot(i + 1, y1), spot(i, y1)],
        [
          [i / N, 1],
          [(i + 1) / N, 1],
          [(i + 1) / N, 0],
          [i / N, 0],
        ],
        1,
      )
  }
  return b.done()
}

/** 貼り紙。太い油性ペンで書いた文字。 */
function notice(): THREE.CanvasTexture {
  const c = document.createElement('canvas'),
    W = (c.width = 480),
    H = (c.height = 624),
    g = c.getContext('2d')!
  g.fillStyle = '#e9e8e2'
  g.fillRect(0, 0, W, H)
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  // コーンは丸いので、左右の端は横を向いてしまう。字は、まん中の 7 割に収める
  const write = (s: string, y: number, size: number, color: string) => {
    g.font = `800 ${size}px "Klee One","Hiragino Maru Gothic ProN","Hiragino Sans","Yu Gothic","Noto Sans JP",sans-serif`
    g.fillStyle = color
    ;[...s].forEach((ch, i) => {
      g.save()
      g.translate(W / 2 + (i - (s.length - 1) / 2) * size * 1.02, y + Math.sin(i * 2.7) * 3)
      g.rotate(Math.sin(i * 1.9) * 0.025)
      g.fillText(ch, 0, 0)
      g.restore()
    })
  }
  write('コンクリート', 84, 54, '#23262b')
  write('養生中', 222, 112, '#b3201c')
  write('入らないで', 396, 64, '#23262b')
  write('ください', 500, 64, '#23262b')
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  t.flipY = false
  return t
}

/** 道端の三角コーン。paper は貼り紙の付いた物。 */
export function trafficCone(S: Shading, paper: boolean): { shape: Shape; parts: Part[]; shadow: ShadowPart[] } {
  const n0 = normalize(normalWorldGeometry),
    local = varying(positionGeometry),
    mark = varying(attribute('mark', 'float')),
    y = local.y.add(LOW),
    turn = atan(local.z, local.x),
    cloud = S.noise(vec2(turn.mul(0.12), y.mul(0.8))),
    scuff = S.noise(vec2(turn.mul(0.7), y.mul(3.7))),
    band = (lo: number, hi: number) => smoothstep(lo, lo + 0.002, y).mul(smoothstep(hi, hi - 0.002, y)),
    white = band(0.285, 0.4).add(band(0.5, 0.575)),
    // 日に焼けて色があせ、裾ほど土ぼこりが付く
    red = mix(vec3(0.62, 0.062, 0.022), vec3(0.66, 0.15, 0.085), cloud.x.mul(0.7)),
    dust = smoothstep(0.22, 0.0, y)
      .mul(0.5)
      .add(smoothstep(0.62, 0.85, scuff.x).mul(0.35))
      .mul(cloud.y.mul(0.7).add(0.5)),
    body = mix(mix(red, vec3(0.7, 0.7, 0.68), white), vec3(0.24, 0.215, 0.18), dust),
    sheet = paper ? step(0.5, mark) : float(0),
    albedo = paper ? mix(body, texture(notice(), S.uv0).rgb.mul(0.86), sheet) : body
  return {
    shape: SHAPE,
    parts: [
      {
        geometry: geometry(paper),
        material: solid(
          'cone',
          S.shade({
            albedo,
            rough: mix(mix(float(0.42), float(0.3), white).add(dust.mul(0.5)), float(0.22), sheet),
            normal: normalize(n0.add(scuff.xyz.sub(0.5).mul(0.05))),
            geo: n0,
            ao: smoothstep(0, 0.05, abs(y.sub(FLANGE)))
              .mul(0.25)
              .add(0.75),
          }),
        ),
        local: new THREE.Matrix4(),
      },
    ],
    shadow: [
      {
        shape: { kind: 'cone', r0: FOOT, r1: TOP, h: (TALL - FLANGE) / 2 },
        at: new THREE.Vector3(0, (TALL + FLANGE) / 2 - LOW, 0),
        reach: 0.36,
        dark: 1,
      },
      { shape: { kind: 'box', x: 0.178, y: FLANGE / 2, z: 0.178 }, at: new THREE.Vector3(0, FLANGE / 2 - LOW, 0), reach: 0.255, dark: 1 },
    ],
  }
}
