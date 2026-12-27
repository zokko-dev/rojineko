import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import type { Relief } from '../render/assets'
import type { N, Shading } from '../render/shading'
import { ROOM, type Hole } from './dig'

const {
  Break,
  Fn,
  If,
  Loop,
  attribute,
  cameraPosition,
  clamp,
  cos,
  cross,
  dot,
  exp,
  float,
  length,
  max,
  min,
  mix,
  normalize,
  positionGeometry,
  positionWorld,
  sin,
  smoothstep,
  texture,
  varying,
  vec2,
  vec3,
  vec4,
} = TSL as unknown as Record<string, N>

const SLOT = 9
/** 描く四角の半分の大きさと、穴の半径、いちばん深い所、盛り土の高さ（m）。 */
const HALF = 0.2,
  WIDE = 0.085,
  DEEP = 0.058,
  HEAP = 0.027

/** 掘った穴と、手前の盛り土。土の上に四角を重ね、その中で視線がくぼみのどこに当たるかを求めて、深さを出す。 */
export class Holes {
  readonly mesh: THREE.Mesh
  private readonly geo = new THREE.InstancedBufferGeometry()
  private readonly data = new THREE.InstancedInterleavedBuffer(new Float32Array((ROOM + 1) * SLOT), SLOT).setUsage(THREE.DynamicDrawUsage)

  constructor(S: Shading, soil: THREE.Texture, relief: Relief) {
    const { geo } = this
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3))
    geo.setIndex([0, 1, 2, 0, 2, 3])
    geo.setAttribute('ha', new THREE.InterleavedBufferAttribute(this.data, 4, 0))
    geo.setAttribute('hb', new THREE.InterleavedBufferAttribute(this.data, 4, 4))
    geo.setAttribute('hc', new THREE.InterleavedBufferAttribute(this.data, 1, 8))
    geo.instanceCount = 0
    const a = attribute('ha', 'vec4'),
      b = attribute('hb', 'vec4'),
      n = b.xyz,
      f0 = vec3(sin(a.w).negate(), 0, cos(a.w).negate()),
      f = normalize(f0.sub(n.mul(dot(f0, n)))),
      world = a.xyz
        .add(cross(f, n).mul(positionGeometry.x.mul(HALF)))
        .add(f.mul(positionGeometry.y.mul(HALF)))
        .add(n.mul(0.002)),
      F1 = varying(f),
      N1 = varying(n),
      at = varying(positionGeometry.xy.mul(HALF)),
      deep = varying(b.w),
      seed = varying(attribute('hc', 'float')),
      m = new THREE.MeshBasicNodeMaterial({
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -8,
      })
    m.name = 'holes'
    m.positionNode = S.place(world, world)
    m.colorNode = Fn(() => {
      const N0 = normalize(N1).toVar(),
        F = normalize(F1).toVar(),
        R = cross(F, N0).toVar(),
        lump = (q: N) => S.noise(q.mul(3.7).add(seed)).x.sub(0.5),
        /** 掘ったくぼみ（0〜1）と、手前に多い盛り土（0〜1）。土くれで、形がゆがむ。 */
        parts = (q: N): [bowl: N, heap: N] => {
          const e = max(length(q.mul(vec2(1.12, 0.9))).add(lump(q).mul(0.045)), 0.002),
            near = q.y.negate().div(e).mul(0.42).add(0.58),
            off = e.sub(WIDE * 1.5).div(0.036)
          return [exp(e.div(WIDE).pow(2.6).negate()), exp(off.mul(off).negate()).mul(clamp(near, 0, 1))]
        },
        /** 高さ（m）。 */
        high = (q: N) => {
          const [bowl, heap] = parts(q)
          return heap.mul(HEAP).sub(bowl.mul(DEEP)).mul(deep)
        },
        eye = cameraPosition.sub(positionWorld).toVar(),
        away = length(eye).toVar(),
        flat = (v: N) => vec2(dot(v, R), dot(v, F)).div(max(dot(v, N0), 0.12)),
        go = flat(eye.div(away)).toVar(),
        h = float(HEAP).toVar(),
        spot = at.add(go.mul(HEAP)).toVar(),
        span = HEAP + DEEP
      Loop(9, () => {
        If(high(spot).greaterThanEqual(h), () => {
          Break()
        })
        h.subAssign(span / 9)
        spot.subAssign(go.mul(span / 9))
      })
      const back = float(span / 18).toVar()
      for (let i = 0; i < 3; i++) {
        const by = back.mul(high(spot).greaterThan(h).select(1, -1)).toVar()
        h.addAssign(by)
        spot.addAssign(go.mul(by))
        back.mulAssign(0.5)
      }
      const e = 0.004,
        sx = high(spot.add(vec2(e, 0)))
          .sub(high(spot.sub(vec2(e, 0))))
          .div(2 * e),
        sy = high(spot.add(vec2(0, e)))
          .sub(high(spot.sub(vec2(0, e))))
          .div(2 * e),
        // 掘り返した土は、粒があらい
        uv1 = spot.div(0.62).add(seed),
        t = texture(soil, uv1).toVar(),
        g = S.relief(relief, uv1, 0).toVar(),
        grit = g.xy.mul(2).sub(1).mul(1.1),
        n2 = normalize(
          R.mul(sx.negate().add(grit.x))
            .add(F.mul(sy.negate().sub(grit.y)))
            .add(N0),
        ).toVar(),
        [bowl, heap] = parts(spot),
        cover = smoothstep(0.02, 0.14, bowl.add(heap))
          .mul(smoothstep(HALF, HALF * 0.86, length(at)))
          .mul(smoothstep(0, 0.12, deep))
          .mul(smoothstep(18, 12, away))
          .toVar(),
        out = vec4(0).toVar()
      // 四角のすみなど、何も描かない所では、光を計算しない
      If(cover.greaterThan(0.004), () => {
        const low = clamp(h.negate().div(DEEP), 0, 1),
          // 中の土は、湿って黒い。盛り土は、外の空気で少し乾いている
          tone = mix(vec3(0.4, 0.335, 0.28), vec3(0.24, 0.195, 0.16), smoothstep(0, 0.55, low)),
          ao = g.z
            .mul(0.6)
            .add(0.4)
            .mul(float(1).sub(low.mul(0.55))),
          // 掘りたての土は、つやがない。shading.ts の shade のうち、映り込みを除いた分だけを足す
          light = S.probe(positionWorld, n2).mul(S.catOcclusion(positionWorld, N0)).mul(ao).toVar(),
          facing = max(dot(n2, S.sunDir), 0).toVar()
        If(facing.greaterThan(0), () => {
          // 日の来る方へたどり、穴の縁や盛り土に当たれば影
          const sun = flat(S.sunDir).toVar(),
            lit = float(1).toVar(),
            top = float(HEAP).sub(h).toVar(),
            skip = S.ign(9).toVar()
          Loop(5, ({ i }: N) => {
            const up = top.mul(float(i).add(skip).div(5))
            lit.assign(min(lit, smoothstep(0.004, -0.001, high(spot.add(sun.mul(up))).sub(h.add(up)))))
          })
          If(lit.greaterThan(0), () => {
            light.addAssign(S.sunE.mul(S.sunVisible(positionWorld, N0).mul(lit).mul(facing).div(Math.PI)))
          })
        })
        out.assign(
          vec4(
            t.rgb
              .mul(tone)
              .add(vec3(0.011, 0.0105, 0.009))
              .mul(light),
            cover,
          ),
        )
      })
      return out
    })()
    this.mesh = new THREE.Mesh(geo, m)
    this.mesh.frustumCulled = false
    // 前に付いた足あとも、掘れば消える
    this.mesh.renderOrder = 2.5
    this.mesh.visible = false
  }

  /** 穴の一覧を、描く並びに移す。変わったときだけ呼ぶ。 */
  show(list: Hole[]): void {
    const A = this.data.array as Float32Array
    list.forEach(({ at, normal, yaw, depth, seed }, i) =>
      A.set([at.x, at.y, at.z, yaw, normal.x, normal.y, normal.z, depth, seed], i * SLOT),
    )
    this.data.needsUpdate = true
    this.geo.instanceCount = list.length
    this.mesh.visible = list.length > 0
  }
}
