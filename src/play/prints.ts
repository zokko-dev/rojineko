import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import { step } from '../core/math'
import type { N, Shading } from '../render/shading'
import { drawLater } from './later'

const {
  Fn,
  attribute,
  cameraPosition,
  clamp,
  cos,
  cross,
  dot,
  float,
  length,
  max,
  mix,
  normalize,
  positionGeometry,
  sin,
  smoothstep,
  sqrt,
  texture,
  uniform,
  varying,
  vec3,
  vec4,
} = TSL as unknown as Record<string, N>

/** 足あとが付く土の範囲。x0, x1, z0, z1（m）。 */
export type Soil = [number, number, number, number]
const ROOM = 320,
  HALF = 0.024,
  SIDE = 128

/** 肉球の跡の形。x は右、y は前（mm）。戻り値は、大きい肉球と指の、それぞれの縁までの近さ（1 が縁で、小さいほど内側）。 */
export function pawShape(x: number, y: number): [pad: number, toes: number] {
  const oval = (cx: number, cy: number, rx: number, ry: number, turn: number) => {
    const c = Math.cos(turn),
      s = Math.sin(turn),
      u = (x - cx) * c + (y - cy) * s,
      v = (y - cy) * c - (x - cx) * s
    return Math.hypot(u / rx, v / ry)
  }
  // 大きい肉球は三つの丸みがつながった形。指は 4 つで、外の 2 つが後ろへ下がる。猫は爪をしまって歩くので、爪の跡は付かない
  return [
    Math.min(oval(0, -5.2, 7.6, 5.4, 0), oval(-4.6, -7.6, 4.4, 4.2, 0.2), oval(4.6, -7.6, 4.4, 4.2, -0.2), oval(0, -2.4, 4.6, 4.0, 0)),
    Math.min(
      oval(-3.9, 8.6, 3.1, 4.3, 0.1),
      oval(3.9, 8.6, 3.1, 4.3, -0.1),
      oval(-10.0, 3.4, 2.9, 4.1, 0.38),
      oval(10.0, 3.4, 2.9, 4.1, -0.38),
    ),
  ]
}

/** 土に付く跡のくぼみ（mm、上が正）。 */
function dent(x: number, y: number): number {
  const [pad, toes] = pawShape(x, y)
  const press = (e: number, deep: number) => -deep * step(1.12, 0.62, e) + 0.42 * step(0.98, 1.16, e) * step(1.62, 1.2, e)
  const crumb =
    Math.sin(x * 2.9 + Math.sin(y * 1.7) * 2) * Math.sin(y * 3.3 + Math.sin(x * 2.1) * 2) * 0.09 +
    Math.sin(x * 7.1 + y * 5.3) * Math.sin(y * 8.3 - x * 3.7) * 0.05
  return press(pad, 2.8) + press(toes, 2.6) + crumb * step(1.7, 1.0, Math.min(pad, toes))
}

function picture(): Uint8Array {
  const d = new Uint8Array(SIDE * SIDE * 4),
    mm = (HALF * 2000) / SIDE
  for (let j = 0; j < SIDE; j++)
    for (let i = 0; i < SIDE; i++) {
      const x = ((i + 0.5) * mm - HALF * 1000) * 0.92,
        y = ((j + 0.5) * mm - HALF * 1000) * 0.92,
        e = 0.2,
        h = dent(x, y),
        sx = (dent(x + e, y) - dent(x - e, y)) / (2 * e),
        sy = (dent(x, y + e) - dent(x, y - e)) / (2 * e),
        l = Math.hypot(sx, sy, 1),
        k = (j * SIDE + i) * 4
      d[k] = (-sx / l) * 127 + 128
      d[k + 1] = (-sy / l) * 127 + 128
      d[k + 2] = Math.min(255, Math.max(0, 255 * (1 + Math.min(h, 0) * 0.17)))
      d[k + 3] = Math.min(255, Math.max(0, -h / 2.7) * 255)
    }
  return d
}

function pictureTexture(): THREE.DataTexture {
  const t = drawLater(new THREE.DataTexture(new Uint8Array(SIDE * SIDE * 4), SIDE, SIDE), picture)
  t.magFilter = THREE.LinearFilter
  t.minFilter = THREE.LinearMipmapLinearFilter
  t.generateMipmaps = true
  t.anisotropy = 8
  t.needsUpdate = true
  return t
}

/**
 * 土に残る足あと。足が上がった所に、くぼみの陰影だけを重ねる（下の土の色に、明るさの比を掛ける）。
 * 形は小さな四角 1 枚ずつで、全部を 1 回の命令で描く。古い順に消える。
 */
export class Prints {
  readonly mesh: THREE.Mesh
  private readonly geo = new THREE.InstancedBufferGeometry()
  private readonly place = new THREE.InstancedBufferAttribute(new Float32Array(ROOM * 4), 4)
  private readonly look = new THREE.InstancedBufferAttribute(new Float32Array(ROOM * 4), 4)
  private readonly born = uniform(0)
  private n = 0

  constructor(
    S: Shading,
    private readonly soils: Soil[],
    ground: THREE.Texture,
  ) {
    this.geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3))
    this.geo.setIndex([0, 1, 2, 0, 2, 3])
    this.geo.setAttribute('pa', this.place)
    this.geo.setAttribute('pb', this.look)
    this.geo.instanceCount = 0
    const map = pictureTexture(),
      L = S.sunDir,
      Es = S.sunE,
      a = attribute('pa', 'vec4'),
      b = attribute('pb', 'vec4')
    const n = normalize(vec3(b.x, sqrt(max(float(1).sub(b.x.mul(b.x)).sub(b.y.mul(b.y)), 0.1)), b.y)),
      f0 = vec3(sin(a.w).negate(), 0, cos(a.w).negate()),
      f = normalize(f0.sub(n.mul(dot(f0, n)))),
      r = cross(f, n)
    const N1 = varying(n),
      F1 = varying(f),
      R1 = varying(r),
      uv = varying(positionGeometry.xy.mul(0.5).add(0.5)),
      order = varying(b.w),
      deep = varying(b.z)
    const world = a.xyz
        .add(r.mul(positionGeometry.x.mul(HALF)))
        .add(f.mul(positionGeometry.y.mul(HALF)))
        .add(n.mul(0.0016)),
      W = varying(world)
    const m = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -8,
    })
    m.name = 'prints'
    // 下の土の色に明るさの比を掛け、踏まれてならされた細かい土を薄くかぶせる
    m.blending = THREE.CustomBlending
    m.blendSrc = THREE.OneFactor
    m.blendDst = THREE.OneMinusSrcAlphaFactor
    m.blendSrcAlpha = THREE.ZeroFactor
    m.blendDstAlpha = THREE.OneFactor
    m.premultipliedAlpha = true
    m.positionNode = S.place(world, world)
    m.colorNode = Fn(() => {
      const t = texture(map, uv).toVar(),
        g = normalize(N1),
        s = t.xy.mul(2).sub(1.004),
        q = normalize(
          normalize(R1)
            .mul(s.x)
            .add(normalize(F1).mul(s.y))
            .add(g.mul(sqrt(max(float(1).sub(dot(s, s)), 0.05)))),
        )
      const amb = S.probe(W, g).toVar(),
        sky = Es.mul(S.sunVisible(W, g)).div(Math.PI).toVar()
      const flat = amb.add(sky.mul(max(dot(g, L), 0))).toVar(),
        lit = amb
          .mul(t.z)
          .add(sky.mul(max(dot(q, L), 0)))
          .toVar(),
        ratio = lit
          .div(flat)
          .mul(mix(1, 0.64, t.w))
          .toVar()
      // 古い順に薄れる。遠くでも薄れる
      const age = clamp(this.born.sub(order).div(ROOM), 0, 1),
        k = deep
          .mul(smoothstep(1, 0.72, age))
          .mul(smoothstep(9, 5, length(cameraPosition.sub(W))))
          .toVar()
      const soil = texture(ground, W.xz.div(1.8))
          .level(5)
          .rgb.mul(vec3(0.5, 0.46, 0.41))
          .toVar(),
        cover = t.w.mul(0.8).mul(k),
        r1 = mix(vec3(1), ratio, k).toVar()
      return vec4(
        soil
          .mul(lit)
          .mul(cover)
          .add(max(r1.sub(1), 0).mul(soil).mul(flat).mul(1.4)),
        float(1).sub(clamp(dot(r1, vec3(1 / 3)), 0, 1).mul(float(1).sub(cover))),
      )
    })()
    this.mesh = new THREE.Mesh(this.geo, m)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 2
    this.mesh.visible = false
  }

  on(x: number, z: number): boolean {
    return this.soils.some(([x0, x1, z0, z1]) => x > x0 && x < x1 && z > z0 && z < z1)
  }

  /** 足が上がった所に跡を残す。猫は前足の跡に後ろ足を重ねて歩くので、1 歩につき 1 つでよい。 */
  stamp(at: THREE.Vector3, yaw: number, normal: THREE.Vector3, deep: number): void {
    const i = this.n++ % ROOM
    this.place.setXYZW(i, at.x, at.y, at.z, yaw)
    this.look.setXYZW(i, normal.x, normal.z, deep, this.n)
    this.place.needsUpdate = this.look.needsUpdate = true
    this.born.value = this.n
    this.geo.instanceCount = Math.min(this.n, ROOM)
    this.mesh.visible = true
  }
}
