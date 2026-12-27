import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import type { N, Shading } from '../render/shading'
import { overlay } from './overlay'

const {
  Discard,
  Fn,
  If,
  abs,
  attribute,
  cameraProjectionMatrix,
  cameraViewMatrix,
  clamp,
  dot,
  length,
  max,
  min,
  mix,
  normalize,
  positionGeometry,
  screenUV,
  smoothstep,
  step,
  varying,
  vec2,
  vec3,
  vec4,
  viewportSharedTexture,
} = TSL as unknown as Record<string, N>

interface Patch {
  at: THREE.Vector3
  /** 塗り直す半径（m）。 */
  r: number
  /** 床の平均の色（線形）。 */
  color: [number, number, number]
  /** 同じ床が続いている向き（x, z）。2 つまで。 */
  ways: [number, number][]
  owner: unknown
  /** 物がもとの場所から離れた度合い（0〜1）。この濃さで塗る。 */
  left: () => number
  now: number
}

const ROOM = 48,
  SLOT = 12
const DEEP = 0.045

/**
 * 物をどけた床を、本来の明るさに塗り直す。焼き込んだ光の地図では、物の真下が真っ黒なので、そのままだと黒い丸が残る。
 * 同じ床が続いている向き（町の書き出しが調べたもの）の、少し離れた床の色を、画面から写し取る。物に隠れて写っていなければ、その場所の光と床の平均の色から求める。
 * いまの色より明るい分だけを足すので、もともと暗くない所は変わらない。日の影は影の地図から求め直すので、影の中には影の色を置く。
 */
export class Relight {
  readonly mesh: THREE.Mesh
  private list: Patch[] = []
  private readonly geo = new THREE.InstancedBufferGeometry()
  private readonly data = new THREE.InstancedInterleavedBuffer(new Float32Array(ROOM * SLOT), SLOT).setUsage(THREE.DynamicDrawUsage)

  constructor(S: Shading) {
    const box = new THREE.BoxGeometry(2, 2, 2)
    this.geo.setAttribute('position', box.getAttribute('position'))
    this.geo.setIndex(box.getIndex())
    ;['iAt', 'iTone', 'iWays'].forEach((k, i) => this.geo.setAttribute(k, new THREE.InterleavedBufferAttribute(this.data, 4, i * 4)))
    this.geo.instanceCount = 0
    const spot = attribute('iAt', 'vec4'),
      at = varying(spot).setInterpolation('flat'),
      tone = varying(attribute('iTone', 'vec4')).setInterpolation('flat'),
      ways = varying(attribute('iWays', 'vec4')).setInterpolation('flat'),
      { material: m, seen, under, facing } = overlay('relight')
    // 重ね方を「明るいほうを残す」に替える
    m.blendEquation = m.blendEquationAlpha = THREE.MaxEquation
    m.blendDst = m.blendSrcAlpha = m.blendDstAlpha = THREE.OneFactor
    m.positionNode = S.place(positionGeometry.mul(vec3(spot.w, DEEP, spot.w)).add(spot.xyz))
    m.colorNode = Fn(() => {
      const p = under().toVar(),
        q = p.sub(at.xyz).toVar(),
        out = vec4(0, 0, 0, 1).toVar(),
        soft = smoothstep(1, 0.6, length(q.xz).div(at.w))
          .mul(smoothstep(DEEP, DEEP * 0.8, abs(q.y)))
          .mul(tone.w)
          .toVar()
      // 塗らない所は捨てる。透明で描くと、手前で動く前足の毛のぼけが、箱の形に切れて見える
      Discard(soft.lessThanEqual(0.002))
      If(soft.greaterThan(0.002), () => {
        const n = facing(p),
          up = vec3(0, 1, 0),
          sum = vec4(0).toVar(),
          // 壁ぎわの光に寄らないよう、開けた向きへ少し離れた所の光を使う
          sky = S.probe(p.add(vec3(ways.x.mul(0.6), 0.3, ways.y.mul(0.6))), up).toVar(),
          light = (q: N) =>
            sky.add(
              S.sunE
                .mul(max(S.sunDir.y, 0))
                .mul(S.sunVisible(q, up))
                .mul(1 / Math.PI),
            ),
          here = light(p).toVar()
        // 写し取る先。同じ床が続く向きと、それが画面の外のときのための、円のすぐ外（まわりへ向けて 2 つ）。d が向き、k が頼る度合い。
        // いくつも混ぜると床の模様がぼけるので、なるべく 1 つに任せる
        const ray = normalize(q.xz.add(1e-4)).toVar()
        for (const [d, k] of [
          [ways.xy, 1],
          [ways.zw, 1],
          [ray, 0.02],
          [ray.negate(), 0.02],
        ] as [N, number][]) {
          // 縁の線で折り返した先。まん中より向こう側は、反対の向きに任せる
          const along = dot(q.xz, d),
            w = p.add(vec3(d.x, 0, d.y).mul(at.w.mul(1.05).sub(along).mul(2))).toVar(),
            clip = cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(w, 1)).toVar(),
            uv = clip.xy.div(clip.w).mul(vec2(0.5, -0.5)).add(0.5).toVar(),
            inside = smoothstep(0.495, 0.43, max(abs(uv.x.sub(0.5)), abs(uv.y.sub(0.5)))),
            there = light(w).toVar(),
            // その点に、同じ高さの床が写っているか。日の当たり方の近い点ほど頼る
            ok = smoothstep(0.03, 0.012, length(seen(uv).sub(w)))
              .mul(inside)
              .mul(step(0.5, dot(d, d)))
              .mul(smoothstep(-0.12, 0.12, along.div(at.w)).add(0.02))
              .mul(min(here.y, there.y).div(max(here.y, there.y)))
              .mul(k)
          // 日なたの色を影の中へ（またはその逆に）置かないよう、日の当たり方の違いを掛ける
          sum.addAssign(vec4(viewportSharedTexture(uv).rgb.mul(here.div(there)), 1).mul(ok))
        }
        const now = viewportSharedTexture(screenUV).rgb,
          guess = min(tone.xyz.mul(here), now.mul(2)),
          floor = mix(guess, sum.xyz.div(max(sum.w, 0.001)), clamp(sum.w.mul(60), 0, 1))
        // いまの色より明るい分だけを、縁へ向けて薄めながら足す
        out.xyz.assign(
          now.add(
            max(floor.sub(now), 0)
              .mul(soft)
              .mul(smoothstep(0.7, 0.9, n.y)),
          ),
        )
      })
      return out
    })()
    this.mesh = new THREE.Mesh(this.geo, m)
    this.mesh.frustumCulled = false
    // こぼれた水の染みより先に塗る
    this.mesh.renderOrder = 0.5
    this.mesh.visible = false
    this.mesh.userData.later = true
  }

  add(p: Omit<Patch, 'now'>): void {
    if (this.list.some((s) => s.owner === p.owner)) return
    if (this.list.length >= ROOM) this.list.shift()
    this.list.push({ ...p, now: 0 })
    this.stale = true
  }

  /** 物がもとの場所へ戻った。 */
  sweep(owner: unknown): void {
    const n = this.list.length
    this.list = this.list.filter((s) => s.owner !== owner)
    if (this.list.length !== n) this.stale = true
  }

  update(): void {
    for (const s of this.list) {
      const now = s.left()
      if (now === s.now) continue
      s.now = now
      this.stale = true
    }
    if (!this.stale) return
    this.stale = false
    const A = this.data.array as Float32Array,
      shown = this.list.filter((s) => s.now)
    shown.forEach((s, i) =>
      A.set([...s.at.toArray(), s.r, ...s.color, s.now, ...(s.ways[0] ?? [0, 0]), ...(s.ways[1] ?? [0, 0])], i * SLOT),
    )
    this.data.needsUpdate = true
    this.geo.instanceCount = shown.length
    this.mesh.visible = shown.length > 0
  }
  /** 画面へ送り直す必要がある。 */
  private stale = false
}
