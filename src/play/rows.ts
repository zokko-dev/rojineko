import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import type { N, Shading } from '../render/shading'
import { depthMaterial } from '../render/shadowmap'
import type { Town } from '../render/world'
import type { Leek } from './leeks'

const { Fn, abs, attribute, clamp, cos, float, length, max, mix, normalize, positionGeometry, sin, smoothstep, step, varying, vec2, vec3 } =
  TSL as unknown as Record<string, N>

/** 葉 1 本の、長さの向きと、まわりの分け方。 */
const LONG = 11,
  ROUND = 5
/** 1 本につき、株元と長さ、広がりと乱数、しなりとちぎれ。 */
const SLOT = 12
const END = 45

/** 管の升目。x が根もとから先（0〜1）、y がまわりの角度。 */
function tube(): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry(),
    p: number[] = [],
    idx: number[] = []
  for (let i = 0; i <= LONG; i++) for (let j = 0; j <= ROUND; j++) p.push(i / LONG, (j / ROUND) * Math.PI * 2, 0)
  for (let i = 0; i < LONG; i++)
    for (let j = 0; j < ROUND; j++) {
      const a = i * (ROUND + 1) + j
      idx.push(a, a + ROUND + 1, a + ROUND + 2, a, a + ROUND + 2, a + 1)
    }
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3))
  g.setIndex(idx)
  return g
}

/** ねぎを描く。しなり方・倒れ方・ちぎれ方は、頂点の計算だけで変わる。 */
export class Rows {
  readonly mesh: THREE.Mesh
  private readonly cast: THREE.Mesh
  private readonly data: THREE.InstancedInterleavedBuffer
  private readonly moving = new Set<Leek>()
  private readonly box = new THREE.Box3()

  constructor(
    private readonly town: Town,
    private readonly list: Leek[],
  ) {
    const g = tube(),
      count = list.reduce((n, l) => n + l.leaves.length, 0),
      S = town.shading
    this.data = new THREE.InstancedInterleavedBuffer(new Float32Array(count * SLOT), SLOT).setUsage(THREE.DynamicDrawUsage)
    ;['iRoot', 'iLean', 'iBend'].forEach((k, i) => g.setAttribute(k, new THREE.InterleavedBufferAttribute(this.data, 4, i * 4)))
    g.instanceCount = count
    const { world, normal, along } = this.shape(),
      m = new THREE.MeshBasicNodeMaterial()
    m.name = 'leek'
    m.positionNode = S.place(world)
    m.colorNode = this.colour(S, normalize(varying(normal)), varying(along), varying(attribute('iLean', 'vec4').z))
    const make = (q: THREE.Material) => {
      const o = new THREE.Mesh(g, q)
      o.frustumCulled = o.matrixAutoUpdate = false
      return o
    }
    this.mesh = make(m)
    // 畑は、はじめの場所からは見えない
    this.mesh.userData.later = true
    this.cast = make(depthMaterial(null, world))
    town.shadow.scene.add(this.cast)
    for (const l of list) this.box.expandByPoint(l.pos)
    this.box.expandByScalar(0.6)
    const mid = this.box.getCenter(new THREE.Vector3()),
      r = this.box.getSize(new THREE.Vector3()).length() / 2
    town.shadow.addSet({ select: (test) => void (this.cast.visible = test(mid.x, mid.y, mid.z, r)) })
    this.write()
  }

  private shape(): { world: N; normal: N; along: N } {
    const root = attribute('iRoot', 'vec4'),
      lean = attribute('iLean', 'vec4'),
      bend = attribute('iBend', 'vec4'),
      t = positionGeometry.x,
      f = positionGeometry.y,
      seed = lean.z,
      long = root.w,
      // 半分の葉は、先が自然に折れて垂れている
      droop = smoothstep(0.6, 0.72, t).mul(step(0.5, seed)).mul(seed.mul(1.3)),
      /** 株元からの、葉の芯の線。 */
      line = (q: N) => {
        const over = max(q.sub(0.66), 0).mul(droop)
        return vec3(
          lean.x.mul(q.mul(q).mul(1.7).add(q.mul(0.4)).add(0.35)).add(lean.x.mul(over).mul(9)),
          q.mul(long).sub(over.mul(over).mul(long).mul(3.4)).sub(over.mul(long).mul(0.7)),
          lean.y.mul(q.mul(q).mul(1.7).add(q.mul(0.4)).add(0.35)).add(lean.y.mul(over).mul(9)),
        )
      },
      angle = length(bend.xy),
      dir = bend.xy.div(max(angle, 1e-4)),
      // ちぎれる高さ
      snap = seed.mul(0.3).add(0.34),
      off = step(snap, t).mul(step(1e-3, bend.z)),
      cut = smoothstep(0, 1, bend.z).mul(off),
      /** 折れ曲がりと、ちぎれて落ちるまでを含めた芯の線。 */
      core = (q: N) => {
        const p = line(q),
          a = angle.mul(smoothstep(0.02, 0.24, q)).mul(seed.mul(0.25).add(0.8)),
          along = p.x.mul(dir.x).add(p.z.mul(dir.y)),
          up = p.y.mul(cos(a)).sub(along.mul(sin(a))),
          out = p.y
            .mul(sin(a))
            .add(along.mul(cos(a)))
            .sub(along),
          w = vec3(p.x.add(dir.x.mul(out)), up, p.z.add(dir.y.mul(out))),
          // 落ちた葉先は、少し離れた所に、でたらめな向きで寝る
          turn = seed.mul(37),
          lie = vec3(
            dir.x.mul(seed.mul(0.22).add(0.1)).add(cos(turn).mul(q.sub(snap)).mul(long)),
            0.004,
            dir.y.mul(seed.mul(0.22).add(0.1)).add(sin(turn).mul(q.sub(snap)).mul(long)),
          ),
          at = mix(w, lie.add(vec3(0, bend.z.mul(float(1).sub(bend.z)).mul(0.5), 0)), cut)
        // 畝の形（まん中の 32 cm が平らで、両側へ下がる）より下へは潜らない
        const drop = clamp(abs(at.z).sub(0.16).div(0.2), 0, 1).mul(-0.17)
        return vec3(at.x, max(at.y, drop.add(0.012)), at.z)
      }
    const here = core(t),
      ahead = normalize(core(t.add(0.02)).sub(core(t.sub(0.02)))),
      side = normalize(ahead.cross(vec3(0.31, 0.02, 0.95))),
      other = side.cross(ahead),
      n = side.mul(cos(f)).add(other.mul(sin(f))),
      // 白い茎から、少し太い葉へ、先は細く。ちぎれた所は細くすぼめる
      thick = mix(float(0.0085), float(0.0105), smoothstep(0.1, 0.4, t))
        .mul(smoothstep(1.02, 0.55, t).mul(0.86).add(0.14))
        .mul(float(1).sub(step(1e-3, bend.z).mul(smoothstep(0.075, 0.035, abs(t.sub(snap)))))),
      world = Fn(() => here.add(n.mul(thick)).add(root.xyz))()
    return { world, normal: n, along: t }
  }

  private colour(S: Shading, n: N, t: N, seed: N): N {
    const streak = S.noise(vec2(seed.mul(7.3), t.mul(0.9))),
      green = mix(vec3(0.075, 0.165, 0.045), vec3(0.13, 0.235, 0.085), streak.x).mul(seed.mul(0.4).add(0.8)),
      // 葉先は枯れて黄色い
      dry = mix(green, vec3(0.36, 0.3, 0.12), smoothstep(0.9, 1, t.add(streak.y.sub(0.5).mul(0.12)))),
      albedo = mix(vec3(0.62, 0.64, 0.46), dry, smoothstep(0.08, 0.24, t)).toVar()
    return S.shade({
      albedo,
      rough: float(0.5),
      normal: n,
      geo: n,
      ao: smoothstep(-0.05, 0.16, t).mul(0.6).add(0.4),
      translucency: albedo.mul(vec3(1, 1.2, 0.5)).mul(0.35),
      bias: 1.6,
    })
  }

  private write(): void {
    const A = this.data.array as Float32Array
    let i = 0
    for (const [k, l] of this.list.entries())
      for (const [j, [x, z, top]] of l.leaves.entries()) {
        A.set([l.pos.x, l.pos.y, l.pos.z, top, x, z, (k * 0.618 + j * 0.37) % 1, 0, l.bend.x, l.bend.y, l.cut, 0], i * SLOT)
        i++
      }
    this.data.needsUpdate = true
  }

  update(frustum: THREE.Frustum, eye: THREE.Vector3): void {
    this.mesh.visible = this.box.distanceToPoint(eye) < END && frustum.intersectsBox(this.box) && this.town.sees(this.box.getCenter(MID))
    let changed = false
    for (const l of this.list) {
      if (!l.still) {
        this.moving.add(l)
        changed = true
      } else if (this.moving.delete(l)) {
        this.town.shadow.refresh(l.pos, 0.5)
        changed = true
      }
    }
    if (changed) this.write()
  }
}
const MID = new THREE.Vector3()
