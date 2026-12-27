import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { N, Shading } from '../render/shading'
import type { Shape, Stuff } from './body'
import type { Part, ShadowPart } from './potted'
import { solid } from './solid'

const { attribute, float, max, mix, normalWorldGeometry, normalize, positionGeometry, sin, smoothstep, varying, vec2, vec3 } =
  TSL as unknown as Record<string, N>

export const TROWEL_STUFF: Stuff = { mass: 0.32, friction: 0.45, bounce: 0.12, roll: 3, tag: 'trowel', lift: 0.4 }
/** 半分の大きさ（m）。長い方が x で、板が下、柄が上。 */
const X = 0.13,
  Y = 0.031,
  Z = 0.037
const SHAPE: Shape = { kind: 'box', x: X, y: Y, z: Z }

/** 左官の金ごて。のろの付いた鉄の板に、木の柄が付いている。印は 0 が鉄、1 が木。 */
function geometry(): THREE.BufferGeometry {
  const parts: [THREE.BufferGeometry, number][] = []
  // 板。先だけ、角を丸くする
  const s = new THREE.Shape()
  s.moveTo(-X, -Z)
  s.lineTo(X - 0.012, -Z)
  s.quadraticCurveTo(X, -Z, X, -Z + 0.012)
  s.lineTo(X, Z - 0.012)
  s.quadraticCurveTo(X, Z, X - 0.012, Z)
  s.lineTo(-X, Z)
  s.closePath()
  parts.push([
    new THREE.ExtrudeGeometry(s, { depth: 0.0014, bevelEnabled: false, curveSegments: 5 }).rotateX(-Math.PI / 2).translate(0, -Y, 0),
    0,
  ])
  // 首。板のまん中から立ち上がり、後ろへ曲がって柄に入る
  const neck = new THREE.CatmullRomCurve3(
    [
      [0.055, -Y + 0.004],
      [0.02, -Y + 0.006],
      [0.052, -Y + 0.024],
      [0.05, Y - 0.018],
      [0.03, Y - 0.013],
    ].map(([x, y]) => new THREE.Vector3(x, y, 0)),
  )
  parts.push([new THREE.TubeGeometry(neck, 22, 0.0042, 8), 0])
  // 柄。握りの所がふくらむ
  const grip = [
    [0, -0.062],
    [0.0095, -0.061],
    [0.0125, -0.05],
    [0.0138, -0.015],
    [0.0128, 0.025],
    [0.0108, 0.052],
    [0.0085, 0.056],
    [0, 0.057],
  ].map(([r, y]) => new THREE.Vector2(r, y))
  parts.push([new THREE.LatheGeometry(grip, 16).rotateZ(Math.PI / 2).translate(-0.018, Y - 0.014, 0), 1])
  return mergeGeometries(
    parts.map(([g, mark]) => {
      const f = g.index ? g.toNonIndexed() : g
      f.setAttribute('mark', new THREE.Float32BufferAttribute(new Float32Array(f.getAttribute('position').count).fill(mark), 1))
      f.deleteAttribute('uv')
      return f
    }),
  )
}

export function trowel(S: Shading): { shape: Shape; parts: Part[]; shadow: ShadowPart[] } {
  const n0 = normalize(normalWorldGeometry),
    p = varying(positionGeometry),
    wood = varying(attribute('mark', 'float')),
    a = S.noise(p.xz.mul(5.1).add(0.3)),
    b = S.noise(p.xz.mul(19)),
    grain = S.noise(vec2(p.x.mul(1.1), p.z.mul(9).add(p.y.mul(7)))),
    // 使い終わりのセメントが、板の縁と先にだけ、薄く残って乾きかけている
    rim = max(smoothstep(Z * 0.62, Z, p.z.abs()), smoothstep(X * 0.66, X * 0.98, p.x)),
    paste = smoothstep(0.62, 0.95, rim.mul(0.72).add(a.x.mul(0.34)).add(b.y.sub(0.5).mul(0.3)))
      .mul(float(1).sub(wood))
      .mul(0.82),
    // 鋼。長い向きに、みがいた細かい筋がある
    brushed = S.noise(vec2(p.x.mul(0.7), p.z.mul(31))),
    steel = vec3(0.36, 0.365, 0.37).mul(brushed.x.mul(0.22).add(0.84)),
    handle = mix(vec3(0.33, 0.19, 0.085), vec3(0.2, 0.105, 0.045), grain.x).mul(b.z.mul(0.2).add(0.85))
  return {
    shape: SHAPE,
    parts: [
      {
        geometry: geometry(),
        material: solid(
          'trowel',
          S.shade({
            albedo: mix(mix(steel, vec3(0.15, 0.15, 0.143), paste), handle, wood),
            rough: mix(mix(float(0.27).add(brushed.y.mul(0.14)), float(0.85), paste), float(0.5), wood),
            metal: float(1).sub(wood).mul(float(1).sub(paste)).mul(0.9),
            normal: normalize(n0.add(b.xyz.sub(0.5).mul(paste.mul(0.35).add(0.03))).add(vec3(0, sin(p.x.mul(900)).mul(0.01), 0))),
            geo: n0,
          }),
        ),
        local: new THREE.Matrix4(),
      },
    ],
    shadow: [
      { shape: { kind: 'box', x: X, y: 0.0025, z: Z }, at: new THREE.Vector3(0, -Y + 0.002, 0), reach: 0.137, dark: 1 },
      { shape: { kind: 'box', x: 0.056, y: 0.012, z: 0.012 }, at: new THREE.Vector3(-0.018, Y - 0.014, 0), reach: 0.062, dark: 1 },
    ],
  }
}
