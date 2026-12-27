import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import type { N, Shading } from '../render/shading'
import type { Carton } from './cartons'
import { Mend } from './mend'
import { overlay } from './overlay'
import { HALF, PULL } from './scratch'

const { Discard, Fn, abs, attribute, cross, dot, float, fract, max, min, positionGeometry, sin, smoothstep, step, varying, vec2, vec4 } =
  TSL as unknown as Record<string, N>

interface Scar {
  at: THREE.Vector3
  /** 面から外への向きと、面の上での縦の向き。 */
  out: THREE.Vector3
  up: THREE.Vector3
  /** 横と縦の、半分の長さ（m）。 */
  half: [number, number]
  seed: number
  /** 削れて出た地の色。 */
  color: [number, number, number]
  /** 爪を立てた時刻。はたいた跡は一度に描く。 */
  start?: number
  /** 段ボールの傷は、箱がつぶれたら一緒に消す。 */
  box?: Carton
  mend: Mend
}

const ROOM = 128,
  SLOT = 16
/** 模様を重ねる箱の、面の表と裏への厚み（m）。見えている板は、当たり判定の面より最大 8 cm ほど奥にある。 */
const DEEP = 0.08,
  /** 面の手前で、模様を描く厚み（m）。これより手前にある、壁に掛けた自分の足の甲には描かない。 */
  NEAR = 0.025,
  /** これより手前では、前足の中かどうかも見る（m）。壁の面そのものは、足のすぐそばでも欠けないように調べない。 */
  OPEN = 0.014

/** 柱や壁に残る爪あと。古い物から消える。 */
export class Scars {
  readonly mesh: THREE.Mesh
  private readonly list: Scar[] = []
  private readonly geo = new THREE.InstancedBufferGeometry()
  private readonly data = new THREE.InstancedInterleavedBuffer(new Float32Array(ROOM * SLOT), SLOT).setUsage(THREE.DynamicDrawUsage)

  constructor(private readonly S: Shading) {
    const box = new THREE.BoxGeometry(2, 2, 2)
    this.geo.setAttribute('position', box.getAttribute('position'))
    this.geo.setIndex(box.getIndex())
    ;['iAt', 'iOut', 'iUp', 'iTone'].forEach((k, i) => this.geo.setAttribute(k, new THREE.InterleavedBufferAttribute(this.data, 4, i * 4)))
    this.geo.instanceCount = 0
    const flat = (v: N) => varying(v).setInterpolation('flat'),
      [iAt, iOut, iUp, iTone] = ['iAt', 'iOut', 'iUp', 'iTone'].map((k) => attribute(k, 'vec4')),
      [at, out, up, tone] = [iAt, iOut, iUp, iTone].map(flat),
      { material: m, under, facing } = overlay('scars'),
      g = positionGeometry
    // iAt.w は種、iOut.w・iUp.w は横と縦の半分の長さ
    m.positionNode = S.place(
      iAt.xyz
        .add(cross(iUp.xyz, iOut.xyz).mul(g.x.mul(iOut.w)))
        .add(iUp.xyz.mul(g.y.mul(iUp.w)))
        .add(iOut.xyz.mul(g.z.mul(DEEP))),
    )
    m.colorNode = Fn(() => {
      const p = under().toVar(),
        d = p.sub(at.xyz).toVar(),
        q = vec2(dot(d, cross(up.xyz, out.xyz)), dot(d, up.xyz)).toVar(),
        color = vec4(0, 0, 0, 1).toVar()
      // 自分の前足には描かない。捨てずに透明で描くと、動いている毛のぼけが、そこだけ消えて四角く切れて見える
      const gap = dot(d, out.xyz).toVar()
      Discard(
        gap
          .greaterThan(NEAR)
          .or(gap.lessThan(-DEEP))
          .or(gap.greaterThan(OPEN).and(S.inPaw(p))),
      )
      const n = facing(p)
      // 4 本の爪。間隔も長さも少しずつ違い、下へ行くほど細くなって消える
      const s = out.w.div(2.1),
        x = q.x
          .div(s)
          .add(sin(q.y.mul(38).add(at.w)).mul(0.1))
          .add(
            q.y
              .div(up.w)
              .mul(sin(at.w.mul(7)))
              .mul(0.35),
          )
          .toVar(),
        k = min(max(x.add(1.5).add(0.5).floor(), 0), 3).toVar(),
        r = (a: number) => fract(sin(k.mul(12.9).add(at.w.mul(a))).mul(437.5)),
        cut = x.sub(k.sub(1.5).add(r(3.1).sub(0.5).mul(0.34))).mul(s),
        top = up.w.mul(r(5.7).mul(0.3).add(0.66)),
        end = up.w.mul(r(9.3).mul(0.55).add(0.4)).negate(),
        // 爪が通った所までを見せる。iTone.w は爪が掛かった時刻。
        tip = up.w.mul(float(1).sub(smoothstep(0, PULL, S.time.sub(tone.w)).mul(2))),
        along = smoothstep(top, top.sub(0.012), q.y)
          .mul(smoothstep(end, end.add(0.045), q.y))
          .mul(smoothstep(tip, tip.add(0.006), q.y)),
        rag = S.noise(q.mul(vec2(9, 2.2)).add(at.w)),
        wide = float(0.0017)
          .mul(along)
          .mul(rag.x.mul(1.1).add(0.45))
          .mul(step(0.12, r(1.7))),
        // 溝の中は、削れた地の色。片側の縁は影になり、まわりは少しささくれる
        groove = smoothstep(wide, wide.mul(0.45), abs(cut)).mul(smoothstep(0, 0.0004, wide)),
        lip = smoothstep(wide.add(0.0016), wide, cut.sub(0.0007)).mul(step(0, cut)).mul(along).mul(groove.oneMinus()),
        facingOut = smoothstep(0.35, 0.7, dot(n, out.xyz)),
        light = S.probe(p, n).add(
          S.sunE
            .mul(max(dot(n, S.sunDir), 0))
            .mul(S.sunVisible(p, n))
            .mul(0.32),
        ),
        a = groove.mul(facingOut).toVar()
      // 下の色に掛ける倍率。材質の側で光にも同じ倍率が掛かるので、足す光は先に割っておく
      const keep = float(1).sub(a.mul(0.92)).mul(lip.mul(facingOut).mul(0.45).oneMinus()).toVar()
      color.assign(vec4(tone.xyz.mul(light).mul(rag.y.mul(0.5).add(0.6)).mul(a).div(keep), keep))
      return color
    })()
    this.mesh = new THREE.Mesh(this.geo, m)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 1
    this.mesh.visible = false
    this.mesh.userData.later = true
  }

  /** 壁の爪とぎ。片足ごとに少しずつずらし、同じ所は何度といでも塗りつぶさない。 */
  rake(point: THREE.Vector3, out: THREE.Vector3, wood: boolean, box?: Carton): void {
    // 段ボールの見えている面は、当たり判定より数 mm 奥にある
    const at = point.clone().addScaledVector(out, box ? -0.016 : -0.01)
    let count = 0
    for (const s of this.list) if (s.at.distanceToSquared(at) < 0.025 ** 2 && ++count >= 3) return
    const up = new THREE.Vector3(0, 1, 0).addScaledVector(out, -out.y).normalize()
    at.addScaledVector(new THREE.Vector3().crossVectors(up, out), (Math.random() - 0.5) * 0.014)
    at.addScaledVector(up, (Math.random() - 0.5) * 0.016)
    this.add({
      at,
      out: out.clone(),
      up,
      half: [0.019, HALF],
      seed: Math.random() * 20,
      color: box ? [0.8, 0.56, 0.28] : wood ? [0.55, 0.35, 0.17] : [0.38, 0.36, 0.32],
      box,
      start: this.S.time.value,
      mend: new Mend(),
    })
  }

  /** at に爪を立てて、下へ引っかく。out は面から外への向き。 */
  claw(at: THREE.Vector3, out: THREE.Vector3, color: [number, number, number], box?: Carton): void {
    const up = new THREE.Vector3(0, 1, 0).addScaledVector(out, -out.y).normalize()
    this.add({
      at: at.clone().addScaledVector(up, 0.02),
      out: out.clone(),
      up,
      half: [0.021, 0.055 + 0.03 * Math.random()],
      seed: Math.random() * 20,
      color,
      box,
      mend: new Mend(),
    })
  }

  /** 猫が遠くにいる間に、もとへ戻す。 */
  update(lost: (p: THREE.Vector3, mend: Mend) => boolean): void {
    const n = this.list.length
    for (let i = n - 1; i >= 0; i--) {
      const s = this.list[i]
      if (s.box?.stage === 2 || lost(s.at, s.mend)) this.list.splice(i, 1)
    }
    if (this.list.length !== n) this.sent()
  }

  private add(s: Scar): void {
    if (this.list.length >= ROOM) this.list.shift()
    this.list.push(s)
    this.sent()
  }

  private sent(): void {
    const A = this.data.array as Float32Array
    this.list.forEach((s, i) =>
      A.set([...s.at.toArray(), s.seed, ...s.out.toArray(), s.half[0], ...s.up.toArray(), s.half[1], ...s.color, s.start ?? -1], i * SLOT),
    )
    this.data.needsUpdate = true
    this.geo.instanceCount = this.list.length
    this.mesh.visible = this.list.length > 0
  }
}
