import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import { approach, ease } from '../core/math'
import { Rng } from '../core/rng'
import type { N, Shading } from '../render/shading'
import { TALL } from './cover'
import type { Foxtails } from './foxtail'
import { Build } from './shapes'
import { solid } from './solid'

const {
  abs,
  attribute,
  clamp,
  cross,
  faceDirection,
  float,
  length,
  max,
  mix,
  normalize,
  positionGeometry,
  smoothstep,
  varying,
  vec2,
  vec3,
} = TSL as unknown as Record<string, N>

/** てんとう虫の登る葉。lean は反る向き、high は高さ、bow は反りの強さ。 */
export interface Stalk {
  foot: THREE.Vector3
  lean: THREE.Vector3
  high: number
  bow: number
}
/** 登る速さと、飛ぶ速さ（m/s）。 */
const CLIMB = 0.011,
  FLY = 0.75
/** 1 匹あたりの数値の数。 */
const SLOT = 20
/** 体の長さの半分（m）。 */
const HALF = 0.0041

/** 葉の、根もと 0 から先 1 までの、t の所。風で揺れる前の位置。 */
export function alongStalk({ foot, lean, high, bow }: Stalk, t: number, out = new THREE.Vector3()): THREE.Vector3 {
  return out
    .copy(foot)
    .addScaledVector(lean, bow * high * t * t)
    .setY(foot.y + high * t * (1 - 0.22 * bow * t))
}

/** てんとう虫 1 匹。葉を登り、先でひと休みして、次の葉へ飛ぶ。描画には触れない。 */
export class Ladybird {
  /** 葉の上の位置（0〜1）と、翅の開き具合（0〜1）。 */
  k: number
  open = 0
  /** 飛んでいる度合い（0〜1）。1 なら pos が、0 なら葉の上の k が、体の場所になる。 */
  air = 0
  readonly pos = new THREE.Vector3()
  yaw = 0
  private mode: 'climb' | 'rest' | 'fly' = 'climb'
  /** 飛んで行く先の葉。着くまでは、on は飛び立った葉のまま。 */
  private next: number
  private clock = 0
  private readonly to = new THREE.Vector3()
  private readonly vel = new THREE.Vector3()

  constructor(
    readonly stalks: Stalk[],
    public on: number,
    private readonly rnd: () => number,
  ) {
    this.next = on
    this.k = 0.3 + 0.5 * rnd()
    alongStalk(stalks[on], this.k, this.pos)
  }

  get flying(): boolean {
    return this.mode === 'fly'
  }

  update(dt: number, cat: THREE.Vector3, speed: number): void {
    const here = this.stalks[this.on]
    if (this.mode !== 'fly') {
      // 着いた直後は、葉の上の位置へなめらかに寄せる
      this.pos.lerp(alongStalk(here, this.k, this.to), this.air > 0.01 ? 1 - Math.exp(-dt * 14) : 1)
      // 立ち止まりながら登る
      this.clock -= dt
      if (this.mode === 'climb') {
        if (this.clock > -1.6) this.k += (CLIMB / here.high) * dt * (this.clock < 0 ? 1 : 0)
        else this.clock = 0.4 + 1.2 * this.rnd()
        if (this.k >= 0.95) {
          this.mode = 'rest'
          this.clock = 2 + 4 * this.rnd()
        }
      }
      this.open = approach(this.open, this.mode === 'rest' && this.clock < 0.35 ? 1 : 0, 14, dt)
      this.air = approach(this.air, 0, 12, dt)
      const near = Math.hypot(this.pos.x - cat.x, this.pos.z - cat.z)
      if ((this.mode === 'rest' && this.clock <= 0) || near < 0.13 || (near < 0.6 && speed > 2.2)) this.launch()
      return
    }
    this.clock += dt
    this.open = approach(this.open, 1, 20, dt)
    this.air = approach(this.air, 1, 9, dt)
    // 重たげに、ふらつきながら飛ぶ
    const way = this.to.clone().sub(this.pos),
      far = way.length()
    way.y += Math.min(0.3, far * 0.35)
    way.normalize().multiplyScalar(FLY * Math.min(1, 0.25 + far * 1.4))
    way.x += Math.sin(this.clock * 5.3) * 0.22
    way.z += Math.cos(this.clock * 4.1) * 0.22
    this.vel.lerp(way, 1 - Math.exp(-dt * 4))
    this.pos.addScaledVector(this.vel, dt)
    this.yaw = Math.atan2(this.vel.x, this.vel.z)
    if (far < 0.05 || this.clock > 20) {
      this.mode = 'climb'
      this.on = this.next
      this.clock = 0.8
      this.k = 0.3
    }
  }

  /** at から reach（m）より近くにいれば、驚いて飛び立つ。 */
  startle(at: THREE.Vector3, reach: number): void {
    if (this.mode !== 'fly' && this.pos.distanceTo(at) < reach) this.launch()
  }

  private launch(): void {
    this.mode = 'fly'
    this.clock = 0
    this.vel.set(0, 0.35, 0)
    this.next = (this.on + 1 + Math.floor(this.rnd() * (this.stalks.length - 1))) % this.stalks.length
    alongStalk(this.stalks[this.next], 0.3, this.to)
  }
}

/** 印: 翅（左 -1、右 1）、体 0、薄い翅（左 -2、右 2）。 */
function beetle(): THREE.BufferGeometry {
  const b = new Build(),
    N = 12,
    M = 7
  // 固い翅。まん中で分かれた、丸い半球
  for (const s of [-1, 1]) {
    const base = b.mark.length
    for (let j = 0; j <= M; j++)
      for (let i = 0; i <= N; i++) {
        const a = (i / N) * Math.PI,
          e = (j / M) * (Math.PI / 2),
          // 体の前後に沿って a、背中の中心から外へ e
          z = Math.cos(a),
          r = Math.sin(a),
          x = r * Math.sin(e) * s,
          y = r * Math.cos(e)
        b.vert([x * HALF * 0.82, y * HALF * 0.86, z * HALF - 0.0004], [x / 0.82, y / 0.86, z], 0, 0, s)
      }
    for (let j = 0; j < M; j++)
      for (let i = 0; i < N; i++) {
        const a = base + j * (N + 1) + i
        b.quad(a, a + 1, a + N + 2, a + N + 1)
      }
    // 下にたたんでいる、薄い翅
    b.flat(
      [
        [0.1, 0.5],
        [0.75, 0.2],
        [0.8, -1.9],
        [0.2, -1.7],
      ].map(([x, z]) => new THREE.Vector3(s * x * HALF, HALF * 0.62, z * HALF)),
      [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ],
      s * 2,
    )
  }
  const dome = (z: number, w: number, h: number, l: number) => {
    const base = b.mark.length
    for (let j = 0; j <= 5; j++)
      for (let i = 0; i <= 12; i++) {
        const a = (i / 12) * Math.PI * 2,
          e = (j / 5) * (Math.PI / 2),
          n = [Math.cos(a) * Math.sin(e), Math.cos(e), Math.sin(a) * Math.sin(e)]
        b.vert([n[0] * w, n[1] * h, z + n[2] * l], n, 0, 0, 0)
      }
    for (let j = 0; j < 5; j++)
      for (let i = 0; i < 12; i++) {
        const a = base + j * 13 + i
        b.quad(a, a + 1, a + 14, a + 13)
      }
  }
  // 腹、胸、頭
  dome(-0.0003, HALF * 0.72, HALF * 0.5, HALF * 0.86)
  dome(HALF * 0.86, HALF * 0.55, HALF * 0.52, HALF * 0.36)
  dome(HALF * 1.16, HALF * 0.3, HALF * 0.34, HALF * 0.22)
  const stick = (p: number[], q: number[], w: number) =>
    b.flat(
      [
        [p, 0],
        [p, w],
        [q, w * 0.7],
        [q, 0],
      ].map(([v, d]) => new THREE.Vector3(...(v as number[]).map((x) => x * HALF)).add(new THREE.Vector3(0, 0, d as number))),
      [
        [0, 0],
        [0, 0],
        [0, 0],
        [0, 0],
      ],
      0,
    )
  for (const s of [-1, 1]) {
    for (const [z, out] of [
      [0.62, 0.35],
      [0.05, 0],
      [-0.5, -0.35],
    ]) {
      stick([s * 0.45, 0.18, z], [s * 1.05, 0.2, z + out * 0.6], 0.00032)
      stick([s * 1.05, 0.2, z + out * 0.6], [s * 1.25, -0.06, z + out], 0.00026)
    }
    stick([s * 0.14, 0.24, 1.3], [s * 0.42, 0.3, 1.66], 0.0002)
  }
  return b.done()
}

/** 登る葉と、てんとう虫を描く。葉は草むらと同じ式で揺れ、虫はその葉に付いて動く。 */
export class Ladybirds {
  readonly group = new THREE.Group()
  readonly list: Ladybird[]
  private readonly data: THREE.InstancedInterleavedBuffer
  /** 1 コマ前の位置。動きのぼけと、輪郭のならしに使う。 */
  private readonly was: THREE.Vector3[]
  private readonly stalks: Stalk[]
  private readonly bugs: THREE.Mesh

  constructor(
    S: Shading,
    grass: Pick<Foxtails, 'bend'>,
    /** 茂みごとの葉。虫は、同じ茂みの葉だけを渡り歩く。 */
    groups: Stalk[][],
    each: number,
  ) {
    const rng = new Rng(61),
      stalks = (this.stalks = groups.flat())
    this.list = groups.flatMap((g) =>
      g.length > 1 ? Array.from({ length: each }, (_, i) => new Ladybird(g, (i * 2) % g.length, () => rng.next())) : [],
    )
    const foot = attribute('foot', 'vec4'),
      lean = attribute('lean', 'vec4'),
      curve = (t: N): N => {
        const y = foot.w.mul(t).mul(float(1).sub(lean.w.mul(0.22).mul(t))),
          p = foot.xyz.add(vec3(lean.x, 0, lean.z).mul(lean.w.mul(foot.w).mul(t).mul(t))).add(vec3(0, y, 0))
        return p.add(grass.bend(S, foot.xyz, y.div(TALL)))
      },
      side = vec3(lean.z.negate(), 0, lean.x)
    const tie = (g: THREE.InstancedBufferGeometry, list: Stalk[]) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(list.flatMap((s) => [...s.foot.toArray(), s.high])), 4),
        b = new THREE.InstancedBufferAttribute(new Float32Array(list.flatMap((s) => [...s.lean.toArray(), s.bow])), 4)
      g.setAttribute('foot', a)
      g.setAttribute('lean', b)
      g.instanceCount = list.length
      return [a, b]
    }

    // ---- 葉
    const blade = new THREE.InstancedBufferGeometry(),
      SEG = 14,
      pos: number[] = [],
      idx: number[] = []
    for (let i = 0; i <= SEG; i++) for (const e of [-1, 0, 1]) pos.push(e, i / SEG, 0)
    for (let i = 0; i < SEG; i++)
      for (const k of [0, 1]) idx.push(i * 3 + k, i * 3 + k + 1, i * 3 + k + 4, i * 3 + k, i * 3 + k + 4, i * 3 + k + 3)
    blade.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    blade.setIndex(idx)
    tie(blade, stalks)
    const t = positionGeometry.y,
      wide = smoothstep(-0.25, 0.2, t)
        .mul(float(1).sub(t.pow(2.4)))
        .mul(0.0041),
      here = curve(t),
      grow = normalize(curve(t.add(0.02)).sub(here)),
      out = normalize(cross(side, grow)),
      leaf = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide }),
      u = varying(positionGeometry.x),
      v = varying(t),
      n = normalize(varying(out.sub(side.mul(positionGeometry.x.mul(0.4))))).mul(faceDirection),
      green = mix(vec3(0.05, 0.1, 0.016), vec3(0.115, 0.2, 0.036), v)
        .mul(smoothstep(0.17, 0.03, abs(u)).mul(0.45).add(1))
        .mul(u.mul(26).sin().mul(0.07).add(1))
    leaf.name = 'stalk'
    leaf.positionNode = S.place(here.add(side.mul(positionGeometry.x.mul(wide))).add(out.mul(abs(positionGeometry.x).mul(wide).mul(0.4))))
    leaf.colorNode = S.shade({
      albedo: green,
      rough: float(0.55),
      normal: n,
      geo: vec3(0, 1, 0),
      ao: smoothstep(-0.1, 0.5, v).mul(0.7).add(0.3),
      translucency: green.mul(vec3(1.25, 1.45, 0.5)),
      bias: 2,
    })
    const blades = new THREE.Mesh(blade, leaf)
    blades.frustumCulled = false

    // ---- 虫
    const g = new THREE.InstancedBufferGeometry(),
      shape = beetle(),
      room = this.list.length
    for (const k of ['position', 'normal', 'mark']) g.setAttribute(k, shape.getAttribute(k))
    g.setIndex(shape.getIndex())
    // foot と lean は、いる葉の値。free は飛んでいる位置と度合い、way は葉の上の位置・向き・翅の開き、drift は 1 コマで動いた量
    this.data = new THREE.InstancedInterleavedBuffer(new Float32Array(Math.max(1, room) * SLOT), SLOT).setUsage(THREE.DynamicDrawUsage)
    ;['foot', 'lean', 'free', 'way', 'drift'].forEach((k, i) =>
      g.setAttribute(k, new THREE.InterleavedBufferAttribute(this.data, 4, i * 4)),
    )
    this.was = this.list.map((b) => b.pos.clone())
    g.instanceCount = room
    const free = attribute('free', 'vec4'),
      way = attribute('way', 'vec4'),
      mark = attribute('mark', 'float'),
      open = way.z,
      half = mark.sign(),
      shell = smoothstep(0.5, 0.6, abs(mark)).mul(smoothstep(1.6, 1.5, abs(mark))),
      wing = smoothstep(1.5, 1.6, abs(mark)),
      // 固い翅は、前の付け根を軸に、外へ開いて持ち上がる
      swing = open.mul(half).mul(mix(float(0.95), float(0.75), wing)),
      hinge = vec3(0, HALF * 0.4, HALF * 0.75),
      spin = (q: N) => {
        const c = swing.cos(),
          s = swing.sin()
        return mix(q, vec3(q.x.mul(c).sub(q.z.mul(s)), q.y, q.x.mul(s).add(q.z.mul(c))), max(shell, wing))
      },
      // 薄い翅は、たたんでいる間は固い翅の下に縮める
      local = spin(positionGeometry.sub(hinge).mul(mix(float(1), max(open, 0.001), wing)))
        .add(hinge)
        .add(vec3(0, open.mul(shell).mul(HALF * 0.35), 0)),
      k = way.x,
      base = curve(k),
      up1 = normalize(curve(k.add(0.02)).sub(base)),
      n1 = normalize(cross(side, up1)),
      f2 = vec3(way.y.sin(), 0.25, way.y.cos()),
      f = normalize(mix(up1, f2, free.w)),
      top0 = mix(n1, vec3(0, 1, 0), free.w),
      top = normalize(top0.sub(f.mul(top0.dot(f)))),
      right = cross(top, f),
      frame = (q: N) => right.mul(q.x).add(top.mul(q.y)).add(f.mul(q.z)),
      centre = mix(base.add(n1.mul(0.0006)), free.xyz, free.w),
      // 向きは形が持っている。左右の翅で面の裏表が逆なので、表裏では決めない
      nrm = normalize(varying(frame(spin(attribute('normal', 'vec3'))))),
      L = varying(positionGeometry.div(HALF)),
      hard = varying(shell),
      thin = varying(wing),
      dot7 = (x: number, z: number, r: number) => smoothstep(r, r - 0.07, length(vec2(abs(L.x).sub(x), L.z.sub(z)))),
      // ナナホシ: 前のまん中に 1 つ、左右に 3 つずつ
      spots = clamp(
        dot7(0, 0.62, 0.22)
          .add(dot7(0.42, 0.12, 0.17))
          .add(dot7(0.3, -0.52, 0.18))
          .add(dot7(0.68, -0.3, 0.13)),
        0,
        1,
      ),
      pale = smoothstep(0.32, 0.4, abs(L.x))
        .mul(smoothstep(0.78, 0.9, L.z))
        .mul(smoothstep(0.14, 0.24, L.y)),
      red = mix(vec3(0.5, 0.035, 0.008), vec3(0.008), spots),
      black = mix(vec3(0.01), vec3(0.62, 0.58, 0.46), pale),
      skin = solid(
        'ladybird',
        S.shade({
          albedo: mix(mix(black, red, hard), vec3(0.22, 0.16, 0.09), thin),
          rough: mix(float(0.5), float(0.24), hard),
          normal: nrm,
          geo: nrm,
          bias: 0.3,
        }),
      )
    const now = centre.add(frame(local))
    skin.positionNode = S.place(now, now.sub(attribute('drift', 'vec4').xyz.mul(free.w)))
    this.bugs = new THREE.Mesh(g, skin)
    this.bugs.frustumCulled = false
    this.bugs.renderOrder = 6
    this.group.add(blades, this.bugs)
    this.group.traverse((o) => (o.userData.later = true))
  }

  startle(at: THREE.Vector3, reach: number): void {
    for (const b of this.list) b.startle(at, reach)
  }

  /** dt は遊びの時間、eye はカメラの位置。 */
  update(dt: number, cat: THREE.Vector3, speed: number, eye: THREE.Vector3): void {
    const near = this.stalks.some((s) => s.foot.distanceToSquared(eye) < 18 * 18)
    this.group.visible = near && this.list.length > 0
    if (!this.group.visible) return
    const A = this.data.array as Float32Array
    this.list.forEach((b, i) => {
      const was = this.was[i].copy(b.pos)
      if (dt > 0) b.update(dt, cat, speed)
      const s = b.stalks[b.on],
        { x, y, z } = b.pos
      A.set(
        [
          ...[s.foot.x, s.foot.y, s.foot.z, s.high],
          ...[s.lean.x, s.lean.y, s.lean.z, s.bow],
          ...[x, y, z, ease(b.air)],
          ...[b.k, b.yaw, b.open, 0],
          ...[x - was.x, y - was.y, z - was.z, 0],
        ],
        i * SLOT,
      )
    })
    this.data.needsUpdate = true
  }
}

/** 茂みの縁の株のそばに、てんとう虫の登る葉を立てる。互いに apart（m）より離す。 */
export function stalksBy(
  tufts: { at: THREE.Vector3; turn: number; size: number }[],
  edge: (x: number, z: number) => number,
  n: number,
  apart = 1,
): Stalk[] {
  const out: Stalk[] = []
  for (const { at, turn, size } of tufts) {
    const thick = edge(at.x, at.z)
    if (thick < 0.12 || thick > 0.6 || out.some((s) => s.foot.distanceTo(at) < apart)) continue
    const lean = new THREE.Vector3(Math.cos(turn), 0, Math.sin(turn))
    out.push({ foot: at.clone().addScaledVector(lean, 0.09), lean, high: 0.27 + 0.1 * size, bow: 0.3 })
    if (out.length >= n) break
  }
  return out
}
