import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import type { N, Shading } from '../render/shading'
import { movingDepth } from '../render/shadowmap'
import type { Town } from '../render/world'
import { Body, type Physics, type Stuff } from './body'
import { BROKEN, INSIDE, SOIL, type Pottery, type Shell } from './pottery'
import type { Caster } from './shadow'
import { solid } from './solid'

const { attribute, dot, int, ivec2, normalWorldGeometry, normalize, smoothstep, step, textureLoad, varying, vec3, vec4 } =
  TSL as unknown as Record<string, N>

/** 焼き物の絵柄。seat は割れる前の器の中での位置（m）、n は面の向き。part は、内側・割れ目・こぼれた土の面なら、それぞれ 1。 */
export type Paint = (seat: N, n: N, part: { inside: N; broken: N; soil: N }) => { albedo: N; rough: N; normal?: N; ao?: N }

/** 破片 1 つの行列（3 行）と、1 コマ前の行列（3 行）。 */
const ROWS = 6

/** 割れた器 1 つ。 */
export interface Wreck {
  slot: number
  bodies: Body[]
  /** 破片の拡大率。 */
  size: number
  /** こぼれた土の山。置く所と、広がりきった半径（m）、いまの広がり（0〜1）。 */
  soil: { at: THREE.Matrix4; r: number; high: number; grown: number } | null
  settled: boolean
}

/** 形の配列を、描画に使う形にする。 */
function geometryOf(s: Shell, g: THREE.BufferGeometry): THREE.BufferGeometry {
  g.setAttribute('position', new THREE.Float32BufferAttribute(s.position, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(s.normal, 3))
  g.setAttribute('seat', new THREE.Float32BufferAttribute(s.seat, 4))
  g.setIndex(s.index)
  return g
}

/**
 * 1 種類の焼き物。割れていない形と、割れた後の破片を持つ。
 * 破片の位置は 1 枚の小さな画像に書き、割れた器を何個でも 1 回で描く。横が破片、縦が器。
 */
export class Ware {
  /** 割れていない器の形と質感。町にもとからある鉢では使わない。 */
  readonly whole: THREE.BufferGeometry
  readonly material: THREE.Material
  readonly group = new THREE.Group()
  readonly live: Wreck[] = []
  private readonly sheet: THREE.DataTexture
  private readonly cast: THREE.Mesh
  private readonly shown: THREE.InstancedBufferAttribute
  private readonly shaded: THREE.InstancedBufferAttribute

  constructor(
    readonly name: string,
    private readonly town: Town,
    private readonly pottery: Pottery,
    private readonly stuff: Stuff,
    paint: Paint,
    /** 同時に残せる、割れた器の数。超えたら古い物から消える。 */
    private readonly room = 10,
  ) {
    const S = town.shading,
      wide = (pottery.pieces.length + (pottery.soil ? 1 : 0)) * ROWS
    this.whole = geometryOf(pottery.whole, new THREE.BufferGeometry())
    this.whole.computeBoundingSphere()
    this.material = solid(name, this.colour(S, paint, normalize(normalWorldGeometry)))
    this.sheet = new THREE.DataTexture(new Float32Array(wide * room * 4), wide, room, THREE.RGBAFormat, THREE.FloatType)
    this.sheet.minFilter = this.sheet.magFilter = THREE.NearestFilter
    this.sheet.needsUpdate = true

    // ---- 破片を、画像に書いた行列の所へ置く
    const row = (k: number) =>
        textureLoad(this.sheet, ivec2(int(attribute('piece', 'float')).mul(ROWS).add(k), int(attribute('slot', 'float')))),
      move = (from: number, v: N, w: number) => vec3(...[0, 1, 2].map((k) => dot(row(from + k), vec4(v, w)))),
      p = TSL.positionGeometry as unknown as N,
      now = move(0, p, 1),
      n = varying(move(0, TSL.normalGeometry as unknown as N, 0)),
      broken = solid(`${name}_broken`, this.colour(S, paint, normalize(n)))
    broken.positionNode = S.place(now, move(3, p, 1))
    const batch = (m: THREE.Material): { mesh: THREE.Mesh; slots: THREE.InstancedBufferAttribute } => {
      const g = geometryOf(pottery.broken, new THREE.InstancedBufferGeometry()) as THREE.InstancedBufferGeometry,
        slots = new THREE.InstancedBufferAttribute(new Float32Array(room), 1)
      g.setAttribute('piece', new THREE.Float32BufferAttribute(pottery.broken.piece, 1))
      g.setAttribute('slot', slots)
      g.instanceCount = 0
      const mesh = new THREE.Mesh(g, m)
      mesh.frustumCulled = false
      mesh.matrixAutoUpdate = false
      mesh.renderOrder = 5
      mesh.visible = false
      return { mesh, slots }
    }
    const seen = batch(broken),
      dark = batch(movingDepth(now))
    seen.mesh.userData.later = true
    this.shown = seen.slots
    this.shaded = dark.slots
    this.cast = dark.mesh
    this.group.add(seen.mesh)
    town.shadow.scene.add(dark.mesh)
    town.shadow.addSet({
      select: () =>
        this.list(
          this.cast,
          this.shaded,
          this.live.filter((w) => w.settled),
        ),
    })
  }

  private colour(S: Shading, paint: Paint, n: N): N {
    const seat = varying(attribute('seat', 'vec4')),
      on = (k: number) => step(k - 0.5, seat.w).mul(step(seat.w, k + 0.5)),
      look = paint(seat.xyz, n, { inside: on(INSIDE), broken: on(BROKEN), soil: on(SOIL) })
    return S.shade({ ...look, normal: look.normal ?? n, geo: n })
  }

  private list(mesh: THREE.Mesh, slots: THREE.InstancedBufferAttribute, wrecks: Wreck[]): void {
    wrecks.forEach((w, i) => slots.setX(i, w.slot))
    slots.needsUpdate = true
    ;(mesh.geometry as THREE.InstancedBufferGeometry).instanceCount = wrecks.length
    mesh.visible = wrecks.length > 0
  }

  /** body の器を割る。power は 0〜1 の勢い、floor は当たった面の向き。 */
  smash(world: Physics, body: Body, size: number, power: number, floor: THREE.Vector3, random: () => number): Wreck {
    if (this.live.length >= this.room) this.clear(world, this.live[0])
    const used = new Set(this.live.map((w) => w.slot)),
      span = (a: number, b: number) => a + (b - a) * random(),
      total = this.pottery.pieces.reduce((a, q) => a + q.area, 0),
      wreck: Wreck = {
        slot: Array.from({ length: this.room }, (_, i) => i).find((i) => !used.has(i))!,
        bodies: [],
        size,
        soil: null,
        settled: false,
      }
    for (const q of this.pottery.pieces) {
      const b = new Body(
          { kind: 'hull', pts: q.pts.map((p) => p.clone().multiplyScalar(size)), r: q.r * size },
          { ...this.stuff, mass: Math.max(0.006, (this.stuff.mass * q.area) / total) },
        ),
        r = q.at.clone().multiplyScalar(size).applyQuaternion(body.rot),
        out = r.clone().addScaledVector(floor, -r.dot(floor))
      b.pos.copy(body.pos).add(r)
      b.rot.copy(body.rot)
      // 落ちてきた勢いの一部が、床に沿って外へ向かう
      b.vel.copy(body.vel).multiplyScalar(0.3).add(new THREE.Vector3().crossVectors(body.ang, r).multiplyScalar(0.6))
      b.vel.addScaledVector(floor, -Math.min(0, b.vel.dot(floor)) + span(0.1, 1.1) * power)
      if (out.lengthSq() > 1e-8) b.vel.addScaledVector(out.normalize(), (0.25 + power) * span(0.35, 1.25))
      b.ang.set(span(-1, 1), span(-1, 1), span(-1, 1)).multiplyScalar(5 + 14 * power)
      b.wake()
      world.add(b)
      wreck.bodies.push(b)
    }
    this.live.push(wreck)
    this.write(wreck, true)
    this.refresh()
    return wreck
  }

  clear(world: Physics, w: Wreck): void {
    const i = this.live.indexOf(w)
    if (i < 0) return
    this.live.splice(i, 1)
    for (const b of w.bodies) world.remove(b)
    this.refresh()
    this.shade(w)
  }

  private refresh(): void {
    this.list(this.group.children[0] as THREE.Mesh, this.shown, this.live)
  }

  private shade(w: Wreck): void {
    for (const b of w.bodies) this.town.shadow.refresh(b.pos, b.reach + 0.02)
  }

  /** 割れた所 p に、半径 r（m）の土の山を作る。high は盛り上がりの倍率。 */
  pile(w: Wreck, p: THREE.Vector3, normal: THREE.Vector3, r: number, high = 1): void {
    if (!this.pottery.soil) return
    const lie = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), normal)
    w.soil = { at: new THREE.Matrix4().compose(p, lie, new THREE.Vector3(1, 1, 1)), r, high, grown: 0 }
  }

  /** 破片の行列を、画像に書く。first なら、1 コマ前も同じ所にあったとする。 */
  private write(w: Wreck, first = false): void {
    const { data, width } = this.sheet.image as { data: Float32Array; width: number },
      put = (i: number, { elements: e }: THREE.Matrix4) => {
        const o = (w.slot * width + i * ROWS) * 4
        if (!first) data.copyWithin(o + 12, o, o + 12)
        for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) data[o + r * 4 + c] = e[c * 4 + r]
        if (first) data.copyWithin(o + 12, o, o + 12)
      }
    w.bodies.forEach((b, i) => put(i, M.compose(b.pos, b.rot, SIZE.setScalar(w.size))))
    if (!this.pottery.soil) return void (this.sheet.needsUpdate = true)
    // 土は、割れてから広がる。土のない器では、大きさ 0 にして隠す
    const { r, high, grown, at } = w.soil ?? { r: 0, high: 0, grown: 0, at: M.identity() },
      wide = r * (0.4 + 0.6 * (1 - (1 - grown) ** 2))
    put(w.bodies.length, M2.copy(at).scale(SIZE.set(wide, r * high * grown, wide)))
    this.sheet.needsUpdate = true
  }

  /** 動いた破片だけを書き直す。止まったら影の地図へ移し、また蹴られたら外す。 */
  sync(dt: number): void {
    for (const w of this.live) {
      if (w.soil && w.soil.grown < 1) w.soil.grown = Math.min(1, w.soil.grown + dt / 0.22)
      const still = w.bodies.every((b) => b.asleep) && (w.soil?.grown ?? 1) >= 1
      if (still && w.settled) continue
      this.write(w, still)
      if (still !== w.settled) {
        w.settled = still
        this.shade(w)
      }
    }
  }

  /** 影。止まった破片も、近くでは、床に触れている所の暗がりのために加える。 */
  casters(out: Caster[]): void {
    for (const w of this.live)
      w.bodies.forEach((b, i) => {
        // 薄い破片は、囲む箱よりひと回り小さい箱で、りんごのような塊は、玉で近似する
        const { mid, half } = this.pottery.pieces[i],
          s = w.size,
          chunky = Math.min(half.x, half.y, half.z) > 0.35 * Math.max(half.x, half.y, half.z)
        out.push({
          pos: mid.clone().multiplyScalar(s).applyQuaternion(b.rot).add(b.pos),
          rot: b.rot,
          reach: b.reach,
          dark: 1.25,
          resting: w.settled,
          shape: chunky
            ? { kind: 'ball', r: ((half.x + half.y + half.z) / 3) * s * 0.9 }
            : {
                kind: 'box',
                x: Math.max(0.003, half.x * s * 0.8),
                y: Math.max(0.003, half.y * s * 0.8),
                z: Math.max(0.003, half.z * s * 0.8),
              },
        })
      })
  }
}
const M = new THREE.Matrix4(),
  M2 = new THREE.Matrix4(),
  SIZE = new THREE.Vector3()

/** 灰釉の花瓶。鉄分の多い土に、薄緑の釉薬を肩から掛け流し、裾は土のまま残す。 */
export const glazed =
  (S: Shading, h: number): Paint =>
  (seat, n, { inside, broken }) => {
    const T = TSL as unknown as Record<string, N>,
      turn = T.atan(seat.z, seat.x),
      y = seat.y.div(h),
      wave = S.noise(T.vec2(turn.mul(0.35), 0.3)),
      drip = S.noise(T.vec2(turn.mul(1.9), 0.71)),
      cloud = S.noise(T.vec2(turn.mul(0.8), y.mul(0.9))),
      grit = S.noise(T.vec2(turn.mul(3.1), y.mul(4.3))),
      // 釉薬の下の端。ところどころ、筋になって垂れる
      edge = wave.x
        .sub(0.5)
        .mul(0.55)
        .sub(smoothstep(0.55, 0.85, drip.x).mul(0.7))
        .sub(0.12),
      glaze = smoothstep(edge.sub(0.02), edge.add(0.03), y).mul(T.float(1).sub(broken)).toVar(),
      // 端に溜まった所は濃く、口の縁は薄くて土の色が透ける
      pool = smoothstep(edge.add(0.34), edge.add(0.02), y),
      thin = smoothstep(0.86, 1.0, y),
      soil = T.mix(vec3(0.105, 0.058, 0.036), vec3(0.2, 0.115, 0.068), grit.x.mul(0.6).add(cloud.y.mul(0.4))),
      ash = T.mix(vec3(0.44, 0.48, 0.37), vec3(0.6, 0.6, 0.5), cloud.x),
      coat = T.mix(T.mix(ash, vec3(0.13, 0.215, 0.16), pool.mul(0.8)), vec3(0.26, 0.15, 0.075), thin.mul(0.75)).mul(
        grit.y.mul(0.16).add(0.92),
      ),
      fresh = vec3(0.4, 0.33, 0.265).mul(grit.z.mul(0.3).add(0.85))
    return {
      albedo: T.mix(T.mix(T.mix(soil, coat, glaze), vec3(0.12, 0.085, 0.055), inside.mul(0.85)), fresh, broken),
      rough: T.mix(T.mix(T.float(0.72), T.float(0.13).add(grit.w.mul(0.07)), glaze), T.float(0.9), broken),
      // ろくろの指あと
      normal: normalize(n.add(vec3(0, T.sin(seat.y.mul(640)).mul(0.035).add(cloud.z.sub(0.5).mul(0.05)), 0).mul(T.float(1).sub(broken)))),
      ao: T.mix(T.float(1), T.float(0.55), inside),
    }
  }
