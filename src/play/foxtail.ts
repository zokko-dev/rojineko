import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import { Rng } from '../core/rng'
import type { Cat } from '../core/cat'
import type { N, Shading } from '../render/shading'
import { depthMaterial } from '../render/shadowmap'
import { still } from '../render/still'
import type { Town } from '../render/world'
import { TALL, type Tuft } from './cover'

const {
  abs,
  attribute,
  cameraPosition,
  clamp,
  cross,
  dot,
  faceDirection,
  float,
  length,
  max,
  mix,
  normalize,
  positionGeometry,
  renderGroup,
  sin,
  smoothstep,
  uniform,
  varying,
  vec3,
  vec4,
} = TSL as unknown as Record<string, N>

/** 株の形の種類。 */
const KINDS = 3
/** 葉が目の前に来うる距離、穂の毛まで描く距離、描くのをやめる距離（m）。 */
const CLOSE = 0.75,
  NEAR = 3.4,
  END = 34
/** 頂点の印: 葉、茎、穂の芯、穂の毛。 */
const LEAF = 0,
  STEM = 1,
  CORE = 2,
  BRISTLE = 3
const UP = new THREE.Vector3(0, 1, 0)

/** 1 株の形を作る。同じ種なら、細かい形と軽い形で、茎と葉の並びがそろう。 */
class Clump {
  private readonly pos: number[] = []
  private readonly nor: number[] = []
  private readonly stem: number[] = []
  private readonly leaf: number[] = []
  private readonly idx: number[] = []
  /** いま作っている茎の、根もとの位置と乱数。風や猫で動くとき、同じ茎の物は一緒に動く。 */
  private foot: [number, number, number] = [0, 0, 0]

  constructor(
    seed: number,
    private readonly fine: boolean,
  ) {
    const R = new Rng(seed * 6007 + 11),
      // 毛の乱数は分けておく。軽い形で毛を省いても、茎と葉の並びが変わらない
      F = new Rng(seed * 733 + 5)
    for (let i = 0; i < 5; i++) {
      const a = (i + R.next()) * 1.2566,
        r = 0.012 + 0.05 * R.next(),
        lean = a + R.span(-0.8, 0.8)
      this.foot = [Math.cos(a) * r, Math.sin(a) * r, R.next()]
      this.stalk(R, F, new THREE.Vector3(Math.cos(lean), 0, Math.sin(lean)), R.span(0.3, 0.46), R.span(0.06, 0.34), i < 4)
    }
    // 根もとから出る葉
    for (let i = 0; i < 12; i++) {
      const a = (i + R.next()) * 0.5236,
        r = 0.055 * R.next()
      this.foot = [Math.cos(a) * r, Math.sin(a) * r, R.next()]
      this.blade(
        new THREE.Vector3(this.foot[0], 0, this.foot[1]),
        a + R.span(-0.6, 0.6),
        R.span(0.16, 0.36),
        R.span(0.0026, 0.0046),
        R.span(1.05, 1.42),
        R.span(0.25, 0.95),
      )
    }
  }

  private vert(p: THREE.Vector3, n: THREE.Vector3, across: number, along: number, kind: number): number {
    this.pos.push(p.x, p.y, p.z)
    this.nor.push(n.x, n.y, n.z)
    this.stem.push(...this.foot, kind)
    this.leaf.push(across, along)
    return this.pos.length / 3 - 1
  }

  /** 茎 1 本と、その葉と穂。 */
  private stalk(R: Rng, F: Rng, lean: THREE.Vector3, high: number, bow: number, ear: boolean): void {
    const root = new THREE.Vector3(this.foot[0], 0, this.foot[1]),
      at = (t: number) =>
        root
          .clone()
          .addScaledVector(lean, bow * high * t * t)
          .addScaledVector(UP, high * t * (1 - 0.22 * bow * t))
    this.rod(at, this.fine ? 5 : 3, 0.0011, 0.0006)
    let a = R.next() * 6.283
    for (const t of [0.14, 0.4, 0.66]) {
      a += 2.6 + R.span(-0.5, 0.5)
      this.blade(at(t), a, R.span(0.13, 0.23) * (1.1 - 0.35 * t), R.span(0.0032, 0.0056), R.span(0.75, 1.15), R.span(0.5, 1.25))
    }
    if (!ear) return
    // 穂。茎の先から、重みで首を垂れる
    const top = at(1),
      dir = at(1).sub(at(0.9)).normalize(),
      L = R.span(0.042, 0.07),
      nod = R.span(0.35, 1.1),
      spine = (t: number) =>
        top
          .clone()
          .addScaledVector(dir, L * t * (1 - 0.18 * nod * t))
          .addScaledVector(lean, L * nod * 0.62 * t * t)
          .addScaledVector(UP, -L * nod * 0.2 * t * t)
    this.ear(spine, F)
  }

  private rod(at: (t: number) => THREE.Vector3, seg: number, r0: number, r1: number): void {
    // 三角の柱。細いので、これで丸く見える
    for (let i = 0; i <= seg; i++) {
      const t = i / seg,
        r = r0 + (r1 - r0) * t,
        p = at(t)
      for (let k = 0; k < 3; k++) {
        const a = k * 2.0944,
          n = new THREE.Vector3(Math.cos(a), 0, Math.sin(a)),
          v = this.vert(p.clone().addScaledVector(n, r), n, 0, t, STEM)
        if (!i) continue
        const w = v - 3,
          next = k === 2 ? -2 : 1
        this.idx.push(w, v, w + next, v, v + next, w + next)
      }
    }
  }

  /** 葉。途中で折れ曲がるように垂れ、断面は浅い谷になる。rise は出る角度、droop は垂れ具合。 */
  private blade(from: THREE.Vector3, turn: number, long: number, wide: number, rise: number, droop: number): void {
    const seg = this.fine ? 7 : 3,
      out = new THREE.Vector3(Math.cos(turn), 0, Math.sin(turn)),
      side = new THREE.Vector3(-out.z, 0, out.x),
      at = (t: number) =>
        from
          .clone()
          .addScaledVector(out, long * (Math.cos(rise) * t + 0.42 * droop * t * t))
          .addScaledVector(UP, long * (Math.sin(rise) * t - 0.62 * droop * t * t * t))
    let last: number[] = []
    for (let i = 0; i <= seg; i++) {
      const t = i / seg,
        p = at(t),
        along = at(Math.min(1, t + 0.02))
          .sub(at(Math.max(0, t - 0.02)))
          .normalize(),
        n = new THREE.Vector3().crossVectors(side, along).normalize()
      if (n.y < 0) n.negate()
      const w = wide * Math.min(1, 0.45 + t * 4) * (1 - t ** 1.7),
        fold = this.fine ? 0.42 : 0,
        row =
          i === seg
            ? [this.vert(p, n, 0, 1, LEAF)]
            : (this.fine ? [-1, 0, 1] : [-1, 1]).map((e) =>
                this.vert(
                  p
                    .clone()
                    .addScaledVector(side, w * e)
                    .addScaledVector(n, w * fold * Math.abs(e)),
                  n
                    .clone()
                    .addScaledVector(side, -fold * e)
                    .normalize(),
                  e,
                  t,
                  LEAF,
                ),
              )
      for (let k = 0; k + 1 < last.length; k++) {
        const [a, b] = [last[k], last[k + 1]]
        if (row.length === 1) this.idx.push(a, b, row[0])
        else this.idx.push(a, b, row[k + 1], a, row[k + 1], row[k])
      }
      last = row
    }
  }

  private ear(spine: (t: number) => THREE.Vector3, F: Rng): void {
    const rings = this.fine ? 6 : 4,
      sides = this.fine ? 6 : 5,
      // 毛を省く形では、毛の先までをひとまわり太い芯で表す
      fat = this.fine ? 0.0027 : 0.0052,
      frame = (t: number) => {
        const along = spine(Math.min(1, t + 0.03))
            .sub(spine(Math.max(0, t - 0.03)))
            .normalize(),
          x = new THREE.Vector3(1, 0, 0).addScaledVector(along, -along.x).normalize()
        return { along, x, y: new THREE.Vector3().crossVectors(along, x) }
      }
    let last = -1
    for (let i = 0; i <= rings; i++) {
      const t = i / rings,
        { x, y } = frame(t),
        r = fat * Math.max(0.12, Math.sin(Math.PI * (0.1 + 0.86 * t)) ** 0.55),
        base = this.pos.length / 3
      for (let k = 0; k < sides; k++) {
        const a = (k / sides) * 6.2832,
          n = x.clone().multiplyScalar(Math.cos(a)).addScaledVector(y, Math.sin(a))
        this.vert(spine(t).addScaledVector(n, r), n, k / sides, t, CORE)
      }
      if (last >= 0)
        for (let k = 0; k < sides; k++) {
          const q = (k + 1) % sides
          this.idx.push(last + k, last + q, base + q, last + k, base + q, base + k)
        }
      last = base
    }
    if (!this.fine) return
    for (let i = 0; i < 74; i++) {
      const t = (i + F.next()) / 74,
        { along, x, y } = frame(t),
        a = i * 2.39996 + F.span(-0.4, 0.4),
        n = x.clone().multiplyScalar(Math.cos(a)).addScaledVector(y, Math.sin(a)),
        way = n.clone().addScaledVector(along, F.span(0.7, 1.5)).normalize(),
        p = spine(t).addScaledVector(n, 0.0021),
        L = F.span(0.0065, 0.0115)
      this.idx.push(
        this.vert(p, way, -1, 0, BRISTLE),
        this.vert(p, way, 1, 0, BRISTLE),
        this.vert(p.clone().addScaledVector(way, L), way, 0, 1, BRISTLE),
      )
    }
  }

  done(): Record<'position' | 'normal' | 'stem' | 'leaf', THREE.BufferAttribute> & { index: number[] } {
    return {
      position: new THREE.Float32BufferAttribute(this.pos, 3),
      normal: new THREE.Float32BufferAttribute(this.nor, 3),
      stem: new THREE.Float32BufferAttribute(this.stem, 4),
      leaf: new THREE.Float32BufferAttribute(this.leaf, 2),
      index: this.idx,
    }
  }
}

/** 同じ形の株を、選んだ分だけまとめて描く入れ物。 */
class Batch {
  readonly mesh: THREE.Mesh
  private readonly geo = new THREE.InstancedBufferGeometry()
  /** still の材質は、iAt が変わったときだけ、並びを送り直す。 */
  private readonly put: Record<'iAt' | 'iTurn', THREE.InstancedBufferAttribute>
  private n = -1
  private sum = 0

  constructor(shape: ReturnType<Clump['done']>, material: THREE.Material, room: number) {
    const slot = () => new THREE.InstancedBufferAttribute(new Float32Array(room * 4), 4).setUsage(THREE.DynamicDrawUsage)
    this.put = { iAt: slot(), iTurn: slot() }
    const { index, ...rest } = shape
    for (const [k, a] of Object.entries(rest)) this.geo.setAttribute(k, a)
    this.geo.setIndex(index)
    for (const [k, a] of Object.entries(this.put)) this.geo.setAttribute(k, a)
    this.geo.instanceCount = 0
    this.mesh = new THREE.Mesh(this.geo, material)
    this.mesh.frustumCulled = false
    this.mesh.matrixAutoUpdate = false
    this.mesh.visible = false
  }

  show(list: Tuft[]): void {
    // 選んだ株が前のコマと同じなら、送り直さない
    const sum = list.reduce((s, t) => (s * 31 + t.seed * 1e6) % 1e9, 7)
    this.mesh.visible = list.length > 0
    if (list.length === this.n && sum === this.sum) return
    this.n = list.length
    this.sum = sum
    const { iAt, iTurn } = this.put
    list.forEach(({ at, turn, size, seed }, i) => {
      iAt.setXYZW(i, at.x, at.y, at.z, size)
      iTurn.setXYZW(i, Math.cos(turn), Math.sin(turn), seed, 0)
    })
    iAt.needsUpdate = iTurn.needsUpdate = true
    this.geo.instanceCount = list.length
  }
}

/** 草むらの草（エノコログサ）。猫の体に押し分けられ、通り過ぎると戻る。 */
export class Foxtails {
  readonly group = new THREE.Group()
  private readonly kinds: { list: Tuft[]; close: Batch; near: Batch; far: Batch }[]
  /** 猫の体の、前の端と後ろの端。この線のまわりの草が、左右へ分かれる。 */
  private readonly nose: N = uniform(new THREE.Vector3(0, -100, 0)).setGroup(renderGroup)
  private readonly rump: N = uniform(new THREE.Vector3(0, -100, 1)).setGroup(renderGroup)
  private readonly ball = new THREE.Sphere(new THREE.Vector3(), 0.45)

  constructor(
    private readonly town: Pick<Town, 'shading' | 'shadow' | 'sees'>,
    list: Tuft[],
  ) {
    const S = town.shading,
      skin = this.skin(S, false),
      airy = this.skin(S, true),
      bare = depthMaterial(null, this.rest().world)
    this.kinds = Array.from({ length: KINDS }, (_, k) => {
      const mine = list.filter((t) => Math.floor(t.seed * KINDS) === k),
        fine = new Clump(k, true).done(),
        rough = new Clump(k, false).done(),
        close = new Batch(fine, airy, mine.length),
        near = new Batch(fine, skin, mine.length),
        far = new Batch(rough, skin, mine.length)
      // 目の前の草は町より先に描き、隠れる所の計算を省く（町は、近い順に 0 から並ぶ）
      close.mesh.userData.d = -2
      near.mesh.userData.d = -1
      this.group.add(close.mesh, near.mesh, far.mesh)
      // 影は、茂みごとに分けて落とす。まとめると、町のどこの影を描き直すときも、全部の草を描くことになる
      for (const of of new Set(mine.map((t) => t.of))) {
        const here = mine.filter((t) => t.of === of),
          shade = new Batch(rough, bare, here.length)
        shade.show(here)
        town.shadow.add(shade.mesh, new THREE.Box3().setFromPoints(here.map((t) => t.at)).expandByScalar(0.6))
      }
      return { list: mine, close, near, far }
    })
  }

  /** 風も猫もないときの位置と、茎の根もと、背丈に対する高さの割合。 */
  private rest(): { world: N; foot: N; h: N; turn: (v: N) => N } {
    const at = attribute('iAt', 'vec4'),
      t = attribute('iTurn', 'vec4'),
      stem = attribute('stem', 'vec4'),
      turn = (v: N) => vec3(v.x.mul(t.x).sub(v.z.mul(t.y)), v.y, v.x.mul(t.y).add(v.z.mul(t.x)))
    return {
      world: at.xyz.add(turn(positionGeometry).mul(at.w)),
      foot: at.xyz.add(turn(vec3(stem.x, 0, stem.y)).mul(at.w)),
      h: positionGeometry.y.mul(at.w).div(TALL),
      turn,
    }
  }

  /** 根もとが foot の茎の、高さ h（背丈を 1 とする）の所が、風と猫で動く量。てんとう虫も、同じ式で葉と一緒に動く。 */
  bend(S: Shading, foot: N, h: N): N {
    const soft = clamp(h, 0, 1.3).mul(clamp(h, 0, 1.3)),
      wind = S.sway(foot, soft.mul(0.05), 1.15, soft.mul(0.2)),
      // 体の線から、茎の根もとまでの、いちばん近い所
      way = this.rump.sub(this.nose),
      to = foot.sub(this.nose),
      t = clamp(dot(to.xz, way.xz).div(max(dot(way.xz, way.xz), 1e-4)), 0, 1),
      off = to.sub(way.mul(t)),
      d = max(length(off.xz), 0.001),
      push = smoothstep(0.3, 0.06, d).mul(smoothstep(0.55, 0.15, abs(off.y)))
    return wind.add(vec3(off.x.div(d), -0.5, off.z.div(d)).mul(push.mul(soft.add(h.mul(0.35))).mul(0.24)))
  }

  /**
   * airy は、目のすぐ前に来た葉を、点々と抜いて視界をふさがないようにするか。
   * 抜くと、手前の葉に隠れた所の計算を GPU が省けなくなるので、近くの株だけに使う。
   */
  private skin(S: Shading, airy: boolean): THREE.MeshBasicNodeMaterial {
    const m = still(new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide })),
      { world, foot, h, turn } = this.rest(),
      stem = attribute('stem', 'vec4'),
      kind = varying(stem.w),
      leaf = varying(attribute('leaf', 'vec2')),
      rnd = varying(stem.z.mul(0.62).add(attribute('iTurn', 'vec4').z.mul(0.38))),
      hv = varying(h),
      is = (k: number) => smoothstep(0.5, 0.4, abs(kind.sub(k)))
    m.name = airy ? 'foxtailclose' : 'foxtail'
    if (airy) m.alphaTest = 0.5
    // 穂の毛は、カメラへ向けた細い三角。離れるほど太くして、消えたりちらついたりするのを防ぐ
    const now = world.add(this.bend(S, foot, h)),
      to = cameraPosition.sub(now),
      thick = max(length(to).mul(0.0007), 0.00014).mul(attribute('leaf', 'vec2').x),
      hairy = smoothstep(BRISTLE - 0.5, BRISTLE - 0.4, stem.w)
    m.positionNode = S.place(
      now.add(
        normalize(cross(turn(attribute('normal', 'vec3')), to))
          .mul(thick)
          .mul(hairy),
      ),
    )
    const n = normalize(varying(turn(attribute('normal', 'vec3')))),
      facing = n.mul(faceDirection),
      hair = is(BRISTLE),
      core = is(CORE),
      stalk = is(STEM),
      green = is(LEAF),
      // 葉は、まん中の筋が明るく、平行な細い筋が通る
      rib = smoothstep(0.17, 0.03, abs(leaf.x)),
      veins = sin(leaf.x.mul(26)).mul(0.07).add(1),
      young = mix(vec3(0.04, 0.078, 0.013), vec3(0.105, 0.178, 0.033), clamp(hv.mul(0.9).add(leaf.y.mul(0.35)), 0, 1)),
      // 枯れた葉と、先だけ黄ばんだ葉が混じる
      old = max(smoothstep(0.86, 0.93, rnd), smoothstep(0.62, 1.02, leaf.y.mul(0.72).add(rnd.mul(0.4))).mul(0.6)).mul(green)
    let alb: N = young.mul(rnd.mul(0.5).add(0.78)).mul(veins).mul(rib.mul(0.45).add(1))
    alb = mix(alb, vec3(0.36, 0.28, 0.125), old.mul(0.9))
    alb = mix(alb, vec3(0.16, 0.2, 0.06), stalk)
    // 穂は、芯が緑で、毛は先ほど白茶ける
    alb = mix(alb, mix(vec3(0.15, 0.19, 0.055), vec3(0.3, 0.27, 0.1), smoothstep(0.35, 0.9, rnd)), core)
    alb = mix(alb, mix(vec3(0.3, 0.3, 0.11), vec3(0.62, 0.52, 0.27), leaf.y), hair)
    const lit = S.shade({
      albedo: alb,
      rough: mix(float(0.6), float(0.75), max(core, hair)),
      normal: normalize(mix(facing, vec3(0, 1, 0), 0.28)),
      geo: vec3(0, 1, 0),
      // 茂みの底ほど暗い
      ao: smoothstep(-0.05, 0.75, hv).mul(0.86).add(0.14),
      translucency: alb.mul(mix(vec3(1.25, 1.45, 0.5), vec3(1.7, 1.6, 1.2), hair)),
      bias: 2,
      sunAt: varying(world),
    })
    m.colorNode = airy ? vec4(lit, S.fadeNear(float(1), 0.045, 0.13)) : lit
    return m
  }

  /** 描く株を選び、猫の体の場所を伝える。 */
  update(cat: Cat, eye: THREE.Vector3, frustum: THREE.Frustum): void {
    const s = Math.sin(cat.yaw),
      c = Math.cos(cat.yaw)
    this.nose.value.set(cat.pos.x - s * 0.13, cat.pos.y, cat.pos.z - c * 0.13)
    this.rump.value.set(cat.pos.x + s * 0.34, cat.pos.y, cat.pos.z + c * 0.34)
    for (const { list, close, near, far } of this.kinds) {
      const touching: Tuft[] = [],
        hairy: Tuft[] = [],
        plain: Tuft[] = []
      for (const t of list) {
        this.ball.center.copy(t.at).y += 0.25
        const d = t.at.distanceTo(eye)
        // 遠いほど間引く
        if (d > END || (d > 14 && (t.seed * 97) % 1 < (d - 14) / 32)) continue
        if (!frustum.intersectsSphere(this.ball) || !this.town.sees(t.at)) continue
        ;(d < CLOSE ? touching : d < NEAR ? hairy : plain).push(t)
      }
      close.show(touching)
      near.show(hairy)
      far.show(plain)
    }
  }
}
