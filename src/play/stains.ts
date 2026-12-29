import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import { step as ramp } from '../core/math'
import type { N, Shading } from '../render/shading'
import { pawShape } from './prints'

const {
  Fn,
  attribute,
  cameraPosition,
  cross,
  dot,
  float,
  length,
  max,
  mix,
  normalize,
  positionGeometry,
  smoothstep,
  sin,
  cos,
  step,
  texture,
  uniform,
  varying,
  vec3,
  vec4,
} = TSL as unknown as Record<string, N>

/** 朝露で湿った庭土の色。 */
export const MUD: [number, number, number] = [0.042, 0.028, 0.018]
/** 濡れた跡が、乾き始めるまでと、消えるまでの秒数。 */
const DAMP = 5,
  DRIED = 26
/** 付けておける跡の数と、1 つあたりの数値の数。 */
const ROOM = 240,
  SLOT = 12
/** 絵の、半分の大きさ（m）と画素数。 */
const HALF = 0.024,
  SIDE = 128

/** 足の裏で押した形。R は濃さ、G は縁にたまった厚み。 */
export function pawPicture(): THREE.DataTexture {
  const d = new Uint8Array(SIDE * SIDE * 4),
    mm = (HALF * 2000) / SIDE
  for (let j = 0; j < SIDE; j++)
    for (let i = 0; i < SIDE; i++) {
      const e = Math.min(...pawShape(((i + 0.5) * mm - HALF * 1000) * 0.9, ((j + 0.5) * mm - HALF * 1000) * 0.9)),
        k = (j * SIDE + i) * 4
      d[k] = 255 * ramp(1.16, 0.86, e)
      // 押すと縁へ逃げるので、縁が濃く、まん中は少しかすれる
      d[k + 1] = 255 * ramp(0.35, 0.95, e)
    }
  const t = new THREE.DataTexture(d, SIDE, SIDE)
  t.magFilter = THREE.LinearFilter
  t.minFilter = THREE.LinearMipmapLinearFilter
  t.generateMipmaps = true
  t.anisotropy = 8
  t.needsUpdate = true
  return t
}

/** 面に付ける跡 1 つ。 */
export interface Stamp {
  /** 面の上の位置と、面の向き。 */
  at: THREE.Vector3
  normal: THREE.Vector3
  /** つま先の向き。yaw と同じ決まり（0 が -z）。 */
  yaw: number
  /** 線形の色。water は、下の面を濡れ色に沈めるだけの、乾くと消える水の跡。 */
  color: [number, number, number] | 'water'
  /** 濃さ（0〜1）。薄いほど、まだらにかすれる。 */
  amount: number
}

/**
 * どの面にも付けられる、肉球の跡（ペンキ・泥・水）。小さな四角を 1 回の命令でまとめて描く。
 * 1 つもないときは描かない。いっぱいになったら、古い物から消える。
 */
export class Stains {
  readonly mesh: THREE.Mesh
  private readonly geo = new THREE.InstancedBufferGeometry()
  private readonly data = new THREE.InstancedInterleavedBuffer(new Float32Array(ROOM * SLOT), SLOT)
  private readonly count = uniform(0)
  private n = 0

  constructor(private readonly S: Shading) {
    const { geo } = this
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3))
    geo.setIndex([0, 1, 2, 0, 2, 3])
    ;['sa', 'sb', 'sc'].forEach((k, i) => geo.setAttribute(k, new THREE.InterleavedBufferAttribute(this.data, 4, i * 4)))
    geo.instanceCount = 0
    const map = pawPicture(),
      a = attribute('sa', 'vec4'),
      b = attribute('sb', 'vec4'),
      c = attribute('sc', 'vec4'),
      n = b.xyz,
      f0 = vec3(sin(a.w).negate(), 0, cos(a.w).negate()),
      f = normalize(f0.sub(n.mul(dot(f0, n)))),
      q = positionGeometry.xy,
      // 面からの浮きは、重なっても争わない程度に、少しずつ変える
      world = a.xyz
        .add(cross(f, n).mul(q.x.mul(HALF)))
        .add(f.mul(q.y.mul(HALF)))
        .add(n.mul(0.0012)),
      W = varying(world),
      N1 = varying(n),
      uv = varying(q.mul(0.5).add(0.5)),
      tone = varying(vec4(c.xyz, b.w)),
      // 古い順に薄れる
      age = varying(this.count.sub(c.w).div(ROOM)),
      m = new THREE.MeshBasicNodeMaterial({
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -8,
      })
    m.name = 'stains'
    m.positionNode = S.place(world, world)
    m.colorNode = Fn(() => {
      const t = texture(map, uv).toVar(),
        g = normalize(N1).toVar(),
        // 水の跡は、色の代わりに -1 と、付けた時刻を持つ。縁から少しずつ乾いて、まだらに消える
        water = step(tone.x, -0.5).toVar(),
        amount = mix(
          tone.w,
          tone.w
            .mul(0.5)
            .add(0.5)
            .mul(smoothstep(DRIED, DAMP, S.time.sub(tone.y))),
          water,
        ).toVar(),
        // 石や木の細かいでこぼこの、高い所にだけ色が乗る
        rag = S.noise(W.xz.add(W.yy).mul(9))
          .x.mul(0.55)
          .add(S.noise(W.xz.sub(W.yy).mul(41)).y.mul(0.45))
          .toVar(),
        dry = float(1).sub(amount),
        cover = t.x.mul(smoothstep(dry.mul(0.95).sub(0.2), dry.mul(0.95).add(0.12), rag.add(t.y.mul(0.14)))),
        lit = S.probe(W, g).add(
          S.sunE.mul(
            S.sunVisible(W, g)
              .mul(max(dot(g, S.sunDir), 0))
              .div(Math.PI),
          ),
        )
      return vec4(
        mix(tone.xyz.mul(lit).mul(mix(float(0.86), float(1.08), t.y)), vec3(0), water),
        cover
          .mul(mix(mix(float(0.55), float(0.96), amount), amount.mul(0.62), water))
          .mul(smoothstep(1, 0.75, age))
          .mul(smoothstep(16, 10, length(cameraPosition.sub(W)))),
      )
    })()
    this.mesh = new THREE.Mesh(geo, m)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 2
    this.mesh.visible = false
  }

  /** 跡を付ける。床・壁・落ちた布など、面の位置と向きが分かれば、どこにでも付く。 */
  press({ at, normal, yaw, color, amount }: Stamp): void {
    const i = this.n++ % ROOM
    ;(this.data.array as Float32Array).set(
      [
        at.x,
        at.y,
        at.z,
        yaw,
        normal.x,
        normal.y,
        normal.z,
        amount,
        ...(color === 'water' ? [-1, this.S.time.value as number, 0] : color),
        this.n,
      ],
      i * SLOT,
    )
    this.data.needsUpdate = true
    this.count.value = this.n
    this.geo.instanceCount = Math.min(this.n, ROOM)
    this.mesh.visible = true
  }
}
