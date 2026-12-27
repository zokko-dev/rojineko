import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import { rounded } from '../render/rounded'
import type { N, Shading } from '../render/shading'
import type { Town } from '../render/world'
import type { Physics } from './body'
import { crushed, withSoil } from './pottery'
import type { PropLook } from './potted'
import { FLAT, WIDE, type Item, type Pile, type Produce } from './produce'
import type { Caster } from './shadow'
import { solid } from './solid'
import { Swarm, swarmBefore, swarmNormal, swarmNow } from './swarm'
import { Ware, type Paint, type Wreck } from './wreck'

const { abs, atan, float, length, mix, normalize, positionGeometry, sin, smoothstep, step, varying, vec2, vec3 } = TSL as unknown as Record<
  string,
  N
>

/** 割れたりんごの、皮と、つぶれた果肉。 */
const apple =
  (S: Shading): Paint =>
  (seat, n, { broken, soil }) => {
    const turn = atan(seat.z, seat.x),
      streak = S.noise(vec2(turn.mul(1.6), seat.y.mul(3))),
      wet = S.noise(vec2(seat.x.add(seat.y.mul(0.6)), seat.z.sub(seat.y.mul(0.5))).mul(9)),
      fine = S.noise(vec2(seat.x.sub(seat.y.mul(0.7)), seat.z.add(seat.y.mul(0.8))).mul(38)),
      high = seat.y.div(0.041),
      // 皮は、へたのまわりだけ黄色い
      skin = mix(vec3(0.115, 0.012, 0.004), vec3(0.24, 0.13, 0.025), smoothstep(0.7, 1.05, abs(high)).mul(streak.x.mul(0.7).add(0.3))).mul(
        streak.y.mul(0.5).add(0.75),
      ),
      r = length(seat.xz).div(0.047),
      out = length(vec2(r, high.mul(0.92))),
      // 果肉。皮のすぐ下は薄い緑と赤みを帯び、つぶれた所は水気を含んで半透明に沈む
      flesh = mix(vec3(0.68, 0.59, 0.31), vec3(0.8, 0.74, 0.49), fine.x),
      rim = mix(flesh, mix(vec3(0.5, 0.56, 0.24), vec3(0.56, 0.24, 0.14), streak.x), smoothstep(0.78, 1, out).mul(0.65)),
      mash = mix(rim, vec3(0.46, 0.37, 0.16), smoothstep(0.42, 0.72, wet.x).mul(0.55)),
      // 芯は、淡い黄緑の輪郭で囲まれた、少し水気の多い部屋
      heart = length(vec2(r, high.mul(0.62))).add(streak.y.sub(0.5).mul(0.07)),
      hollow = smoothstep(0.31, 0.27, heart),
      outline = smoothstep(0.022, 0.006, abs(heart.sub(0.3))),
      core = mix(mix(mash, vec3(0.74, 0.69, 0.4), hollow.mul(0.8)), vec3(0.5, 0.56, 0.2), outline.mul(0.7)),
      // 茶色い種は、芯のまわりに 5 つ。切り口に当たった物だけが見える
      seed = smoothstep(0.075, 0.055, length(vec2(r.sub(0.14), high.sub(0.06).mul(0.5)))).mul(
        smoothstep(0.55, 0.75, sin(turn.mul(5).add(0.6))),
      ),
      inside = mix(core, mix(vec3(0.17, 0.066, 0.022), vec3(0.26, 0.11, 0.04), fine.y), seed)
    return {
      albedo: mix(mix(skin, inside, broken), mix(vec3(0.5, 0.41, 0.17), vec3(0.74, 0.66, 0.38), fine.x.mul(0.6).add(wet.y.mul(0.4))), soil),
      // つぶれた実は、汁でぬれて光る
      rough: mix(
        mix(float(0.28), mix(float(0.5), float(0.2), smoothstep(0.4, 0.7, wet.x)), broken),
        float(0.13).add(fine.z.mul(0.12)),
        soil,
      ),
      normal: normalize(n.add(fine.xyz.sub(0.5).mul(mix(mix(float(0.03), float(0.62), broken), float(0.34), soil)))),
      ao: float(1).sub(outline.mul(broken).mul(0.15)),
    }
  }

/** 大根。+y が先で、原点はまん中。葉は、付け根から 6 枚。uv.x は葉なら 1、uv.y は長さの向き。 */
function daikon(): THREE.BufferGeometry {
  const pos: number[] = [],
    uv: number[] = [],
    idx: number[] = [],
    joints: [number, number][] = [],
    L = 0.34
  const tube = (at: (t: number) => THREE.Vector3, r: (t: number) => number, along: number, round: number, leaf: number, wide = 1) => {
    const base = pos.length / 3
    for (let j = 0; j <= along; j++) joints.push([base + j * (round + 1), base + j * (round + 1) + round])
    for (let j = 0; j <= along; j++)
      for (let i = 0; i <= round; i++) {
        const t = j / along,
          f = (i / round) * Math.PI * 2,
          c = at(t),
          ahead = at(Math.min(1, t + 0.02))
            .sub(at(Math.max(0, t - 0.02)))
            .normalize(),
          a = new THREE.Vector3(ahead.z, 0.01, -ahead.x + 0.02).normalize(),
          b = new THREE.Vector3().crossVectors(ahead, a)
        c.addScaledVector(a, Math.cos(f) * r(t) * wide).addScaledVector(b, Math.sin(f) * r(t))
        pos.push(c.x, c.y, c.z)
        uv.push(leaf, t)
      }
    for (let j = 0; j < along; j++)
      for (let i = 0; i < round; i++) {
        const q = base + j * (round + 1) + i
        idx.push(q, q + round + 2, q + round + 1, q, q + 1, q + round + 2)
      }
  }
  tube(
    (t) => new THREE.Vector3(0.004 * Math.sin(t * 5), (t - 0.5) * L, 0.003 * Math.sin(t * 7 + 1)),
    (t) => 0.035 * Math.sqrt(Math.max(0, Math.min(1, t * 14 + 0.25))) * Math.sqrt(Math.max(0.002, 1.01 - t ** 3.4)),
    22,
    20,
    0,
  )
  for (let k = 0; k < 6; k++) {
    const f = (k / 6) * Math.PI * 2 + 0.3
    tube(
      (t) =>
        new THREE.Vector3(
          Math.cos(f) * (0.006 + 0.075 * t * t + 0.02 * t),
          -L / 2 - 0.21 * t,
          Math.sin(f) * (0.006 + 0.075 * t * t + 0.02 * t),
        ),
      (t) => (t < 0.35 ? 0.0042 : 0.0042 + 0.016 * Math.sin(((t - 0.35) / 0.65) * Math.PI) * (0.8 + 0.2 * Math.sin(t * 60))),
      10,
      4,
      1,
      0.25,
    )
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  g.setIndex(idx)
  g.computeVertexNormals()
  // 管の合わせ目は、同じ所に 2 つの頂点がある。向きをそろえて、筋が出ないようにする
  const n = g.getAttribute('normal'),
    v = new THREE.Vector3()
  for (const [a, b] of joints) {
    v.fromBufferAttribute(n, a).add(new THREE.Vector3().fromBufferAttribute(n, b)).normalize()
    n.setXYZ(a, v.x, v.y, v.z)
    n.setXYZ(b, v.x, v.y, v.z)
  }
  return g
}

/** 大根の質感。白い肌に、横に走る細い筋と、葉の付け根の緑。 */
function radish(S: Shading): THREE.Material {
  const q = S.uv0,
    p = varying(positionGeometry),
    n = normalize(swarmNormal),
    leaf = step(0.5, q.x),
    line = S.noise(vec2(atan(p.z, p.x).mul(0.4), p.y.mul(13))),
    root = mix(vec3(0.76, 0.75, 0.67), vec3(0.42, 0.52, 0.2), smoothstep(0.2, 0.02, q.y).mul(0.8)).mul(
      smoothstep(0.62, 0.8, line.x).mul(-0.14).add(1),
    ),
    green = mix(vec3(0.34, 0.45, 0.17), vec3(0.09, 0.19, 0.045), smoothstep(0.2, 0.5, q.y)),
    m = solid(
      'daikon',
      S.shade({
        albedo: mix(root, green, leaf),
        rough: mix(float(0.42), float(0.6), leaf),
        normal: normalize(n.add(line.xyz.sub(0.5).mul(0.12))),
        geo: n,
        bias: 1.4,
      }),
    )
  m.positionNode = S.place(swarmNow, swarmBefore)
  return m
}

/** 八百屋の品物を描く。動く物に替わったときだけ描き、ふだんは何もしない。 */
export class Stall {
  readonly group = new THREE.Group()
  /** 割れ方の違うりんご。2・3・4 個の塊に分かれる。 */
  readonly apples: Ware[]
  private readonly halves = new Map<Item, { ware: Ware; wreck: Wreck }>()
  /** still は、止まっていて影の地図に描いてある物。 */
  private readonly swarms: { swarm: Swarm; items: Item[]; still: Set<Item>; stale: boolean }[] = []

  static async load(town: Town, look: PropLook, produce: Produce, world: Physics): Promise<Stall> {
    const s = new Stall(town, produce, world),
      all = produce.piles.flatMap((p) => p.items)
    for (const name of new Set(all.map((i) => i.prop.n))) {
      const root = name === 'daikon',
        [{ geometry, skin }] = root
          ? [{ geometry: daikon(), skin: '' }]
          : look.shape(name).map((q) => ({ ...q, geometry: rounded(q.geometry, 2) })),
        items = all.filter((i) => i.prop.n === name),
        swarm = new Swarm(town, geometry, root ? radish(town.shading) : await look.crowd(skin), items.length)
      s.swarms.push({ swarm, items, still: new Set(), stale: false })
      s.group.add(swarm.mesh)
    }
    s.recount()
    return s
  }

  private constructor(
    private readonly town: Town,
    private readonly produce: Produce,
    private readonly world: Physics,
  ) {
    this.apples = [2, 3, 4].map(
      (n) =>
        new Ware(
          `apple${n}`,
          town,
          withSoil(crushed(0.047, 0.041, 4 + n * 3, n), true),
          // つぶれた果肉はくっつくので、ほとんど弾まず、転がらない
          { mass: 0.24, friction: 0.95, bounce: 0, roll: 7, tag: 'apple' },
          apple(town.shading),
          10,
        ),
    )
    this.group.add(...this.apples.map((w) => w.group))
  }

  /** 割れたりんごを、破片に替える。floor は割れた所の床。つぶれた果肉が、そこに貼り付いて残る。 */
  split(i: Item, speed: number, floor: { point: THREE.Vector3; normal: THREE.Vector3 }): void {
    const ware = this.apples[Math.floor(Math.random() * this.apples.length)]
    i.body.vel.multiplyScalar(0.45)
    const wreck = ware.smash(this.world, i.body, i.prop.s, Math.min(0.32, speed * 0.05), floor.normal, Math.random)
    ware.pile(wreck, floor.point, floor.normal, 0.042 * i.prop.s)
    this.halves.set(i, { ware, wreck })
  }

  /** 片付いた山の、破片を消す。 */
  sweep(p: Pile): void {
    for (const i of p.items) {
      const h = this.halves.get(i)
      if (h) h.ware.clear(this.world, h.wreck)
      this.halves.delete(i)
    }
  }

  update(dt: number, eye: THREE.Vector3, frustum: THREE.Frustum): void {
    for (const w of this.apples) w.sync(dt)
    for (const { swarm } of this.swarms) swarm.cull(eye, frustum)
    for (const s of this.swarms) {
      const shown = s.items.filter((i) => this.shown.has(i) && i.state !== 'split'),
        still = shown.filter((i) => i.body.asleep)
      if (still.length === shown.length && still.length === s.still.size && !s.stale) continue
      s.swarm.show(shown.map(matrix), still.map(matrix))
      // 止まった・動き出した物のまわりだけ、影を描き直す
      const now = new Set(still)
      for (const i of [...now, ...s.still]) if (now.has(i) !== s.still.has(i)) this.town.shadow.refresh(i.body.pos, i.body.reach + 0.05)
      s.still = now
      s.stale = false
    }
  }

  /** 動く物に替わった山が増えた・減ったら、描く物を選び直す。 */
  recount(): void {
    this.shown.clear()
    this.loose.clear()
    for (const p of this.produce.piles)
      for (const i of p.items) {
        if (p.loose) this.loose.add(i)
        if (p.loose || i.prop.d) this.shown.add(i)
      }
    for (const s of this.swarms) s.stale = true
  }
  /** 崩れた山の品と、こちらで描く品。大根は、崩れる前からこちらで描く。 */
  private readonly loose = new Set<Item>()
  private readonly shown = new Set<Item>()

  casters(out: Caster[]): void {
    for (const w of this.apples) w.casters(out)
    for (const { body, sort, prop, state } of this.loose)
      if (state !== 'split')
        out.push({
          pos: body.pos,
          rot: body.rot,
          reach: body.reach,
          dark: body.asleep ? 1.45 : 1.2,
          resting: body.asleep,
          // 大根は細長いので、玉ではなく箱で落とす
          shape: prop.d
            ? { kind: 'box', x: sort.r * 0.75, y: sort.long! * 0.9, z: sort.r * 0.75 }
            : { kind: 'ball', r: sort.r * prop.s * (state === 'squash' ? FLAT : 1) },
        })
  }
}

const ONE = new THREE.Vector3(1, 1, 1),
  LIE = new THREE.Matrix4().makeRotationZ(Math.PI / 2)
/** 描く形を置く行列。素材は底が原点なので、中心まで下げる。つぶれた物は、横に寝かせて平たくする。 */
function matrix({ body, sort, prop, state }: Item): THREE.Matrix4 {
  const m = new THREE.Matrix4().compose(body.pos, body.rot, ONE),
    s = prop.s
  if (state === 'squash') m.scale(new THREE.Vector3(s * WIDE, s * FLAT, s * WIDE)).multiply(LIE)
  else m.scale(new THREE.Vector3(s, s, s))
  return m.multiply(new THREE.Matrix4().makeTranslation(0, -sort.middle, 0))
}
