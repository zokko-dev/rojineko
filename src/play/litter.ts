import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import type { N, Shading } from '../render/shading'
import { depthMaterial } from '../render/shadowmap'
import type { Town } from '../render/world'
import { Scraps } from './scraps'

const { attribute, clamp, cross, faceDirection, float, fract, mix, normalize, positionGeometry, sin, texture, varying, vec2, vec3, vec4 } =
  TSL as unknown as Record<string, N>

/** 1 枚につき、行列の 3 行、色と葉脈の濃さ、1 コマで動いた量と形の乱数。 */
const SLOT = 20
const SECTORS = 11

/** 丸い薄片。x が中心からの割合、y が角度。形は頂点の計算で、乱数ごとにちぎれた輪郭へ変える。 */
function disc(): { place: number[]; index: number[] } {
  const place = [0, 0, 0],
    index: number[] = []
  for (const r of [0.55, 1]) for (let i = 0; i < SECTORS; i++) place.push(r, (i / SECTORS) * Math.PI * 2, 0)
  for (let i = 0; i < SECTORS; i++) {
    const j = (i + 1) % SECTORS,
      a = 1 + i,
      b = 1 + j
    index.push(0, b, a, a, b, b + SECTORS, a, b + SECTORS, a + SECTORS)
  }
  return { place, index }
}

/** 散ったかけらを、まとめて 1 回で描く。 */
export class Litter {
  readonly group = new THREE.Group()
  private readonly geo = new THREE.InstancedBufferGeometry()
  private readonly data: THREE.InstancedInterleavedBuffer
  private settled = true

  constructor(
    private readonly town: Town,
    private readonly scraps: Scraps,
    room: number,
    map: THREE.Texture,
  ) {
    const { place, index } = disc()
    this.geo.setAttribute('position', new THREE.Float32BufferAttribute(place, 3))
    this.geo.setIndex(index)
    this.data = new THREE.InstancedInterleavedBuffer(new Float32Array(room * SLOT), SLOT).setUsage(THREE.DynamicDrawUsage)
    for (const [k, o] of [
      ['iX', 0],
      ['iY', 4],
      ['iZ', 8],
      ['iLook', 12],
      ['iMove', 16],
    ] as const)
      this.geo.setAttribute(k, new THREE.InterleavedBufferAttribute(this.data, 4, o))
    this.geo.instanceCount = 0
    const { color, world } = this.look(town.shading, map),
      m = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide })
    m.name = 'litter'
    m.positionNode = town.shading.place(world, world.sub(attribute('iMove', 'vec4').xyz))
    m.colorNode = color
    const mesh = this.mesh(m),
      cast = this.mesh(depthMaterial(null, world))
    mesh.userData.later = true
    this.group.add(mesh)
    town.shadow.scene.add(cast)
    town.shadow.addSet({ select: () => void (cast.visible = this.geo.instanceCount > 0) })
  }

  private mesh(m: THREE.Material): THREE.Mesh {
    const o = new THREE.Mesh(this.geo, m)
    o.frustumCulled = false
    o.matrixAutoUpdate = false
    o.visible = false
    return o
  }

  private look(S: Shading, map: THREE.Texture): { color: N; world: N } {
    const rows = ['iX', 'iY', 'iZ'].map((k) => attribute(k, 'vec4')),
      seed = attribute('iMove', 'vec4').w,
      look = varying(attribute('iLook', 'vec4')),
      f = positionGeometry.y,
      // ちぎれた輪郭と、反り
      r = positionGeometry.x.mul(
        sin(f.mul(2).add(seed.mul(41)))
          .mul(0.24)
          .add(sin(f.mul(5).add(seed.mul(97))).mul(0.17))
          .add(0.72),
      ),
      p = vec2(TSL.cos(f as never) as N, sin(f))
        .mul(r)
        .mul(vec2(1, 0.72))
        .toVar(),
      bend = seed.mul(1.4).sub(0.35),
      local = vec3(p.x, p.x.mul(p.x).mul(bend).add(p.x.mul(p.y).mul(0.5)).sub(0.05), p.y),
      // 曲面の傾きから求めた向き
      dx = vec3(1, p.x.mul(bend).mul(2).add(p.y.mul(0.5)), 0),
      dz = vec3(0, p.x.mul(0.5), 1),
      turn = (v: N, w: number) => vec3(...rows.map((q) => TSL.dot(q as never, vec4(v, w) as never) as N)),
      world = turn(local, 1),
      n0 = normalize(varying(turn(cross(dz, dx), 0))).mul(faceDirection),
      uv = varying(p.mul(0.16).add(vec2(fract(seed.mul(13.7)), fract(seed.mul(5.3)).mul(0.6).add(0.2)))),
      v = texture(map, uv).toVar(),
      vein = look.w,
      albedo = mix(look.xyz.mul(v.y.mul(0.34).mul(vein).add(1).sub(vein.mul(0.2))), vec3(0.62, 0.68, 0.42), v.x.mul(vein).mul(0.7)).toVar()
    return {
      world,
      color: S.shade({
        albedo,
        // 葉脈のない物（土くれ・小石・花びら）は、つやがない
        rough: mix(float(0.95), float(0.55), clamp(vein.mul(3), 0, 1)),
        reflect: mix(float(0.25), float(1), clamp(vein.mul(3), 0, 1)),
        normal: S.bump(n0, uv, vec2(v.z, v.w), vein.mul(0.9)),
        geo: n0,
        translucency: albedo.mul(vec3(1, 1.15, clamp(float(1).sub(vein), 0.45, 1))).mul(0.6),
        bias: 1.2,
      }),
    }
  }

  update(dt: number): void {
    const { scraps, data, geo } = this
    if (!scraps.dirty) return
    scraps.dirty = false
    const A = data.array as Float32Array
    scraps.list.forEach((s, i) => {
      const e = Scraps.matrix(s).elements,
        o = i * SLOT
      for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) A[o + r * 4 + c] = e[c * 4 + r]
      A.set(s.look.color, o + 12)
      A[o + 15] = s.look.vein
      A[o + 16] = s.rest ? 0 : s.vel.x * dt
      A[o + 17] = s.rest ? 0 : s.vel.y * dt
      A[o + 18] = s.rest ? 0 : s.vel.z * dt
      A[o + 19] = s.seed
    })
    data.needsUpdate = true
    geo.instanceCount = scraps.list.length
    this.group.children[0].visible = scraps.list.length > 0
    // 影は、すべて落ち着いてからまとめて描き直す
    const still = scraps.still
    if (still && !this.settled) for (const s of scraps.list) this.town.shadow.refresh(s.pos, s.size * 2)
    this.settled = still
  }
}
