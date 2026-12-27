import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import { ease } from '../core/math'
import type { N, Shading } from '../render/shading'
import { overlay } from './overlay'

const {
  Discard,
  Fn,
  If,
  abs,
  attribute,
  cameraPosition,
  clamp,
  dFdx,
  dFdy,
  dot,
  float,
  length,
  max,
  mix,
  normalize,
  positionGeometry,
  pow,
  reflect,
  select,
  smoothstep,
  varying,
  vec2,
  vec3,
  vec4,
} = TSL as unknown as Record<string, N>

/** 面に残る跡 1 つ。 */
interface Mark {
  at: THREE.Vector3
  /** 広がり切ったときの半径（m）。 */
  size: number
  seed: number
  /** 濡れ色の濃さ（0〜1）。果物の汁は、水より薄い。 */
  strong: number
  age: number
  owner: unknown
  /** 桶からこぼれ、踏めば跳ねる水。果物の汁などとは区別する。 */
  water: boolean
  /** 水ではなく、色のある液なら、その色。 */
  ink: Ink | null
}
/** 下の面を隠す、どろりとした液（ペンキ）。color は線形の色、spread は広がり切るまでの秒数。 */
export interface Ink {
  color: [number, number, number]
  spread: number
}

/** 同時に残せる跡の数。 */
const ROOM = 24,
  SLOT = 12
/** 水が広がり切るまでと、つやが引くまでの時間（秒）。 */
const SPREAD = 1.6,
  DRY = 90
/** 跡を重ねる箱の、上下の厚み（m）。 */
const DEEP = 0.07

/**
 * 面に残る跡。こぼれた水の染みと、ペンキ。
 * 画面の奥行きから下の面の位置を求め、水ならその色を暗くしてぬれたつやを足し、ペンキなら上から塗りつぶす。板のすき間や石の角など、どんな形の面にもなじむ。
 * 1 つもないときは描かない。
 */
export class Marks {
  readonly mesh: THREE.Mesh
  private readonly list: Mark[] = []
  private readonly geo = new THREE.InstancedBufferGeometry()
  private readonly data = new THREE.InstancedInterleavedBuffer(new Float32Array(ROOM * SLOT), SLOT).setUsage(THREE.DynamicDrawUsage)

  constructor(S: Shading) {
    const box = new THREE.BoxGeometry(2, 2, 2)
    this.geo.setAttribute('position', box.getAttribute('position'))
    this.geo.setIndex(box.getIndex())
    this.geo.setAttribute('iAt', new THREE.InterleavedBufferAttribute(this.data, 4, 0))
    this.geo.setAttribute('iWet', new THREE.InterleavedBufferAttribute(this.data, 4, 4))
    this.geo.setAttribute('iInk', new THREE.InterleavedBufferAttribute(this.data, 4, 8))
    this.geo.instanceCount = 0
    const flat = (v: N) => varying(v).setInterpolation('flat'),
      at = flat(attribute('iAt', 'vec4')),
      wet = flat(attribute('iWet', 'vec4')),
      ink = flat(attribute('iInk', 'vec4')),
      { material: m, under, facing } = overlay('marks')
    const spot = attribute('iAt', 'vec4')
    m.positionNode = S.place(positionGeometry.mul(vec3(spot.w.mul(1.5), DEEP, spot.w.mul(1.5))).add(spot.xyz))
    m.colorNode = Fn(() => {
      const p = under().toVar(),
        q = p.sub(at.xyz).toVar(),
        out = vec4(0, 0, 0, 1).toVar()
      const n = facing(p)
      // 広がりの縁は、でこぼこの模様でゆがめる。流れやすい向きに長い
      const big = S.noise(q.xz.mul(1.6).add(wet.x)),
        fine = S.noise(q.xz.mul(7).add(wet.x.mul(3))),
        r = length(q.xz.mul(vec2(big.w.mul(0.3).add(0.85), 1)))
          .div(at.w)
          // どろりとした液は、縁が丸くなめらか
          .add(big.x.sub(0.5).mul(mix(float(0.95), float(0.55), ink.w)))
          .add(fine.y.sub(0.5).mul(mix(float(0.2), float(0.035), ink.w)))
          .toVar(),
        soaked = smoothstep(wet.y, wet.y.sub(mix(float(1).sub(wet.w).mul(0.5), float(0), ink.w).add(0.035)), r)
          .mul(smoothstep(0.45, 0.75, n.y))
          .mul(smoothstep(DEEP, DEEP * 0.8, abs(q.y)))
          .toVar()
      // 縁が下がっていく向き。ゆがんだ縁に直角になるよう、画面のとなりとの差から求める
      const ax = dFdx(p.xz).toVar(),
        ay = dFdy(p.xz).toVar(),
        gx = dFdx(r).toVar(),
        gy = dFdy(r).toVar(),
        det = ax.x.mul(ay.y).sub(ax.y.mul(ay.x)),
        fall = vec2(gx.mul(ay.y).sub(gy.mul(ax.y)), gy.mul(ax.x).sub(gx.mul(ay.x)))
          .mul(select(det.lessThan(0), -1, 1))
          .toVar()
      fall.divAssign(max(length(fall), 1e-5))
      // ペンキの厚みが、日の反対側の床に落とす、細い影
      const away = clamp(dot(fall, S.sunDir.xz).negate().mul(1.6), 0, 1),
        cast = smoothstep(wet.y.add(float(0.011).div(at.w)), wet.y, r)
          .mul(ink.w)
          .mul(away.mul(0.55).add(0.12))
          .mul(smoothstep(0.45, 0.75, n.y))
      out.w.assign(float(1).sub(cast))
      Discard(soaked.lessThanEqual(0.002).and(cast.lessThanEqual(0.002)))
      If(soaked.greaterThan(0.002), () => {
        const v = normalize(cameraPosition.sub(p)),
          // 縁ほど水が薄く、まん中は水たまりになって平らに映る
          pool = smoothstep(wet.y.sub(0.05), wet.y.sub(0.35), r).mul(wet.z),
          rough = mix(mix(float(0.34), float(0.62), ink.w), mix(float(0.07), float(0.13), ink.w), max(pool, ink.w.mul(wet.z))),
          // ペンキは厚みがあり、縁の 2 cm ほどで丸く落ちる。面にも、流れたむらが残る
          brim = smoothstep(wet.y.sub(float(0.021).div(at.w)), wet.y, r)
            .mul(ink.w)
            .toVar(),
          flow = S.noise(q.xz.mul(1.1).add(wet.x.mul(7)))
            .xy.sub(0.5)
            .mul(ink.w.mul(0.16)),
          out2 = fall.mul(brim.mul(brim).mul(1.5)).add(flow),
          up = normalize(
            mix(n, vec3(0, 1, 0), pool.mul(0.8))
              .add(vec3(fine.x.sub(0.5), 0, fine.z.sub(0.5)).mul(0.05))
              .add(vec3(out2.x, 0, out2.y)),
          ).toVar(),
          fresnel = pow(float(1).sub(clamp(dot(up, v), 0, 1)), 5)
            .mul(0.98)
            .add(mix(float(0.02), float(0.055), ink.w)),
          light = S.probe(p, vec3(0, 1, 0)).toVar(),
          open = clamp(dot(light, vec3(0.33)).div(max(dot(S.probe(p.add(vec3(0, 6, 0)), vec3(0, 1, 0)), vec3(0.33)), 0.01)), 0, 1),
          L = S.sunDir,
          h = normalize(L.add(v)),
          sun = S.sunVisible(p, n).toVar(),
          glint = pow(max(dot(up, h), 0), mix(mix(float(60), float(900), pool), mix(float(30), float(260), wet.z), ink.w))
            .mul(mix(mix(float(0.25), float(5), pool), mix(float(0.1), float(3.2), wet.z), ink.w))
            .mul(sun),
          back = reflect(v.negate(), up).toVar(),
          // 低い向きには、空ではなく、まわりの家や塀が映る
          sky = smoothstep(0.12, 0.4, back.y.add(S.noise(back.xz.mul(0.9)).x.sub(0.5).mul(0.35))),
          house = S.probe(p.add(back.mul(1.2)), back.negate()).mul(0.4),
          shine = mix(S.env(back, rough).mul(open), mix(house, S.env(back, rough).mul(open), sky), ink.w)
            .add(S.sunE.mul(glint))
            .mul(fresnel)
            .mul(wet.w)
            .mul(wet.z.mul(0.75).add(0.25))
        const lit = S.probe(p, up).add(S.sunE.mul(sun.mul(max(dot(up, L), 0)).div(Math.PI))),
          // three.js が、出す色に α を掛ける（premultipliedAlpha）。下の色をほとんど消すペンキでは、先に割って打ち消しておく
          keep = mix(out.w, mix(float(0.31), float(0.02), ink.w), soaked.mul(max(ink.w, wet.w))).toVar(),
          wash = shine.mul(soaked)
        out.assign(
          vec4(
            mix(
              wash,
              wash
                .add(
                  ink.xyz
                    .mul(mix(float(1), float(0.84), wet.z))
                    .mul(lit)
                    .mul(soaked),
                )
                .div(keep),
              ink.w,
            ),
            keep,
          ),
        )
      })
      return out
    })()
    this.mesh = new THREE.Mesh(this.geo, m)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 1
    this.mesh.visible = false
    this.mesh.userData.later = true
  }

  /** 液がこぼれて、size（m）まで広がる。strong は濡れ色の濃さ。液の種類を省くと、薄い染みだけ残る。 */
  spill(owner: unknown, at: THREE.Vector3, size: number, strong = 1, liquid: Ink | 'water' | null = null): void {
    if (this.list.length >= ROOM) this.list.shift()
    const water = liquid === 'water'
    this.list.push({ at: at.clone(), size, seed: Math.random() * 20, strong, age: 0, owner, water, ink: water ? null : liquid })
  }

  /** 足もとに跳ねるほどの水が残っているか。水面の広がりと乾きは描画と同じ。 */
  waterAt(p: THREE.Vector3): boolean {
    return this.list.some(
      ({ water, at, size, age }) =>
        water &&
        age < SPREAD + DRY &&
        Math.abs(p.y - at.y) < DEEP &&
        (p.x - at.x) ** 2 + (p.z - at.z) ** 2 < (size * 0.8 * reach(age, SPREAD)) ** 2 * wetness(age, SPREAD),
    )
  }

  /** p の足もとにある、色のある液。縁のゆがみの分だけ、内側に見積もる。 */
  inkAt(p: THREE.Vector3): Ink | null {
    return (
      this.list.find(
        ({ ink, at, size, age }) =>
          ink && Math.abs(p.y - at.y) < DEEP && Math.hypot(p.x - at.x, p.z - at.z) < size * 0.8 * reach(age, ink.spread),
      )?.ink ?? null
    )
  }

  /** 荒らした場所が元に戻るとき、そこの跡を消す。 */
  sweep(owner: unknown): void {
    for (let i = this.list.length - 1; i >= 0; i--) if (this.list[i].owner === owner) this.list.splice(i, 1)
  }

  update(dt: number): void {
    const A = this.data.array as Float32Array
    let changed = this.geo.instanceCount !== this.list.length
    this.list.forEach((s, i) => {
      const spread = s.ink?.spread ?? SPREAD,
        wet = wetness(s.age, spread)
      if (dt > 0 && s.age < spread + DRY) changed = true
      s.age += dt
      A.set(
        [
          s.at.x,
          s.at.y,
          s.at.z,
          s.size,
          s.seed,
          reach(s.age, spread),
          wet,
          s.strong * (0.7 + 0.3 * wet),
          ...(s.ink?.color ?? [0, 0, 0]),
          s.ink ? 1 : 0,
        ],
        i * SLOT,
      )
    })
    if (!changed) return
    this.data.needsUpdate = true
    this.geo.instanceCount = this.list.length
    this.mesh.visible = this.list.length > 0
  }
}
/** 広がり切ったときを 1 とした、いまの広がり。はじめは速く、だんだんゆっくりになる。 */
const reach = (age: number, spread: number): number => 0.25 + 0.75 * ease(age / spread) ** 0.6
const wetness = (age: number, spread: number): number => 1 - ease((age - spread) / DRY)
