import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import { Rng } from '../core/rng'
import { approach } from '../core/math'
import type { N, Shading } from '../render/shading'

const {
  Discard,
  Fn,
  attribute,
  cameraPosition,
  cameraProjectionMatrix,
  cameraViewMatrix,
  dot,
  float,
  floor,
  length,
  max,
  mix,
  normalize,
  positionGeometry,
  pow,
  renderGroup,
  screenSize,
  sin,
  smoothstep,
  uniform,
  varying,
  vec3,
  vec4,
} = TSL as unknown as Record<string, N>

/** 漂う物の数と、そのうち綿毛の数。 */
const ROOM = 480,
  FLUFF = 7
/** 目のまわりの、漂わせる箱の大きさ（m）。外へ出た物は、反対側から入り直す。 */
const BOX = new THREE.Vector3(6.4, 3, 6.4)

/**
 * 日なたの空気に漂う、細かいほこりと花粉、ときどき綿毛。
 * 日の当たっている所でだけ光り、太陽の方を向くほどよく見える。猫が駆け抜けると、少し引きずられて舞う。
 * 位置は GPU が時刻から求めるので、CPU では何も動かさない。
 */
export class Motes {
  readonly mesh: THREE.Mesh
  /** 風と、猫が起こした空気の流れで、運ばれた量（m）。 */
  private readonly carried: N = uniform(new THREE.Vector3()).setGroup(renderGroup)
  /** 綿毛の多さ（0〜1）。草むらや庭の近くだけ飛ぶ。 */
  private readonly fluffy: N = uniform(0).setGroup(renderGroup)
  private readonly gust = new THREE.Vector3()

  constructor(S: Shading) {
    const geo = new THREE.InstancedBufferGeometry(),
      R = new Rng(77),
      seed = new Float32Array(ROOM * 4)
    for (let i = 0; i < ROOM; i++) seed.set([R.next(), R.next(), R.next(), i < FLUFF ? 2 + R.next() : R.next()], i * 4)
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3))
    geo.setIndex([0, 1, 2, 0, 2, 3])
    geo.setAttribute('mote', new THREE.InstancedBufferAttribute(seed, 4))
    geo.instanceCount = ROOM

    const s = attribute('mote', 'vec4'),
      box = vec3(BOX.x, BOX.y, BOX.z),
      fluff = smoothstep(1, 1.5, s.w),
      rnd = s.w.fract(),
      t = S.time,
      // ひと粒ずつ、ゆっくり回りながら漂う
      phase = s.xyz.mul(43).add(vec3(0, 2, 4)),
      wander = vec3(
        sin(t.mul(0.31).add(phase.x)).add(sin(t.mul(0.83).add(phase.y)).mul(0.4)),
        sin(t.mul(0.27).add(phase.y)).add(sin(t.mul(0.71).add(phase.z)).mul(0.4)),
        sin(t.mul(0.35).add(phase.z)).add(sin(t.mul(0.77).add(phase.x)).mul(0.4)),
      ).mul(mix(float(0.05), float(0.16), fluff)),
      free = s.xyz
        .mul(box)
        .add(this.carried.mul(mix(float(1), float(1.8), fluff)))
        .add(wander),
      from = free.sub(cameraPosition).add(box.mul(0.5)),
      // 箱の中へ折り返す
      at = from
        .sub(floor(from.div(box)).mul(box))
        .sub(box.mul(0.5))
        .add(cameraPosition),
      far = length(at.sub(cameraPosition)),
      // 半径は、光を強く散らしてにじむ分を含めて 0.4〜1.6 mm。1 画素より細かい物は、1 画素の大きさにして、その分だけ薄くする
      real = mix(rnd.mul(rnd).mul(0.0012).add(0.0004), rnd.mul(0.0028).add(0.0058), fluff),
      pixel = far.mul(2).div(cameraProjectionMatrix.element(1).y.mul(screenSize.y)),
      size = max(real, pixel.mul(0.8)),
      right = vec3(cameraViewMatrix.element(0).x, cameraViewMatrix.element(1).x, cameraViewMatrix.element(2).x),
      up = vec3(cameraViewMatrix.element(0).y, cameraViewMatrix.element(1).y, cameraViewMatrix.element(2).y),
      p = positionGeometry.xy,
      world = at.add(right.mul(p.x.mul(size))).add(up.mul(p.y.mul(size))),
      m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false })
    m.name = 'motes'
    m.positionNode = S.place(world)
    const q = varying(p),
      A = varying(at),
      kind = varying(fluff),
      turn = varying(rnd.mul(6.283).add(t.mul(0.4))),
      share = varying(real.mul(real).div(size.mul(size))),
      // 箱の端と、目のすぐ前では消す
      edge = varying(
        smoothstep(BOX.x * 0.48, BOX.x * 0.3, far)
          .mul(smoothstep(0.1, 0.32, far))
          .mul(smoothstep(BOX.y * 0.5, BOX.y * 0.36, at.y.sub(cameraPosition.y).abs()))
          .mul(mix(float(1), this.fluffy, fluff)),
      )
    m.colorNode = Fn(() => {
      const r = length(q),
        ang = TSL.atan(q.y as never, q.x as never) as N,
        // 綿毛は、まん中から放射に伸びる細い毛
        rays = pow(sin(ang.add(turn).mul(11)).abs(), 9)
          .mul(smoothstep(1, 0.75, r))
          .mul(smoothstep(0.02, 0.5, r).mul(0.5).add(0.5)),
        core = smoothstep(0.12, 0.05, r),
        shape = mix(smoothstep(1, 0.25, r), max(rays.mul(0.75), core), kind),
        thick = shape
          .mul(edge)
          .mul(mix(share.mul(1.6).min(1), float(0.8), kind))
          .toVar()
      Discard(thick.lessThan(0.004))
      const look = normalize(A.sub(cameraPosition)),
        toward = max(dot(look, S.sunDir), 0),
        // 細かい粒は、光の来る方へ見たときに強く光る
        glow = mix(float(0.55).add(pow(toward, 3).mul(5)), float(0.75).add(pow(toward, 2).mul(1.4)), kind),
        sun = S.sunVisible(A, vec3(0, 1, 0), 1, 0)
      // 日かげのほこりは見えない。綿毛だけは、日かげでもうっすら見える
      Discard(sun.lessThan(0.02).and(kind.lessThan(0.5)))
      const light = S.sunE
        .mul(sun)
        .mul(glow)
        .mul(0.26)
        .add(
          S.probe(A, vec3(0, 1, 0))
            .mul(kind)
            .mul(0.6),
        )
      return vec4(light, thick.mul(mix(sun, float(1), kind)))
    })()
    this.mesh = new THREE.Mesh(geo, m)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 9
  }

  /** wind は、このコマの猫の速度。fluffy は、綿毛の飛ぶ草地の近さ（0〜1）。 */
  update(dt: number, wind: THREE.Vector3, fluffy: number): void {
    if (dt <= 0) return
    // 猫が通ると、空気が後から引きずられ、しばらく流れてから止まる
    this.gust.lerp(wind, 1 - Math.exp(-dt * (wind.lengthSq() > this.gust.lengthSq() ? 5 : 1.6)))
    this.carried.value.x += (0.055 + this.gust.x * 0.3) * dt
    this.carried.value.y += (0.012 + Math.abs(this.gust.y) * 0.1) * dt
    this.carried.value.z += (0.04 + this.gust.z * 0.3) * dt
    this.fluffy.value = approach(this.fluffy.value, fluffy, 1.2, dt)
  }
}
