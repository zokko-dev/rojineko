import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import { EYE } from '../core/size'
import { AHEAD } from './eyes'
import { loadPaint, pawHair, type Coat, type Hair, type Paint } from '../cat/coats'
import type { Fur, Pelt } from '../cat/fur'
import { JOINTS } from '../cat/paw'
import { CLIMB_STRIDE, strideOf, type Cat } from '../core/cat'
import { approach, ease } from '../core/math'
import { Rng } from '../core/rng'
import { Spring } from '../core/spring'
import { BODY_CAPSULES, type N, type Shading } from './shading'

const {
  attribute,
  cameraPosition,
  clamp,
  cross,
  float,
  int,
  length,
  max,
  mix,
  normalWorldGeometry,
  normalize,
  positionGeometry,
  select,
  smoothstep,
  uniform,
  uniformArray,
  varying,
  vec3,
  vec4,
} = TSL as unknown as Record<string, N>

const V = (a: number[]) => new THREE.Vector3().fromArray(a)
const lerp = THREE.MathUtils.lerp
/** 足のばねを、1 秒に何回刻んで計算するか。 */
const SPRING = 240

const hair: Hair = { root: [0, 0, 0], tip: [0, 0, 0] }
/** 1 本の毛の色。先に近い色で代表する。 */
function hue(coat: Paint, along: number, ang: number, r: number, out: THREE.Color): THREE.Color {
  pawHair(coat, along, ang, r, hair)
  return out.setRGB(...hair.tip).lerp(tint.setRGB(...hair.root), 0.2)
}
const tint = new THREE.Color()

/** 前足を伸ばす先。leg は使う足（0 左、1 右。省くと、構えた足）、pitch は手首の返し（省くと、足の裏を前へ向けて物に添える）。 */
export interface Touch {
  at: THREE.Vector3
  /** 両足で爪をとぐときだけ、at は左足、right は右足。 */
  right?: THREE.Vector3
  /** 片足を顔の高さまで上げるときも肘を開く。 */
  high?: boolean
  dir: THREE.Vector3
  leg?: number
  pitch?: number
}

/** 濡れた前足を振るしぐさ。leg は上げる足（0 左、1 右、なければ -1）、up は上げている度合い（0〜1）、swing は足先の向き（-1〜1）。 */
export interface Flick {
  leg: number
  up: number
  swing: number
}
/** ひげに触れている物。left と right は横から押される強さ、grass は草に擦れる強さ（0〜1）。 */
export interface Feelers {
  left: number
  right: number
  grass: number
}

/** 前足 1 本の状態。位置はすべて世界座標。 */
class Leg {
  readonly wrist = new THREE.Vector3()
  /** 足をついている場所。ついている間、足先はここから動かない。 */
  readonly plant = new THREE.Vector3()
  readonly lift = new THREE.Vector3()
  /** 毛先が、足の動きに遅れてなびく量。 */
  readonly drift = uniform(new THREE.Vector3())
  readonly pitch = new Spring(SPRING)
  readonly curl = new Spring(SPRING)
  readonly load = new Spring(SPRING)
  down = false
  liftPitch = 0
  /** 立ち止まっているときの踏み替え（-1 なら踏み替えていない）。 */
  shuffle = -1
}

/** 前足 2 本と毛、ひげ、影になる体。 */
export class Paws {
  readonly group = new THREE.Group()
  readonly whiskers = new THREE.Group()
  /** 地面に置いていた前足が上がった。at は足の置かれていた所、deep は踏む強さ。 */
  onLift: (at: THREE.Vector3, yaw: number, deep: number) => void = () => {}
  /** 足を置いた所の地面が、重みでどれだけ沈むか（m）。 */
  give: (at: THREE.Vector3) => number = () => 0
  private readonly legs = [new Leg(), new Leg()]
  private readonly bones: THREE.Bone[][] = []
  private readonly rest = { wrist: V(JOINTS.wrist), elbow: V(JOINTS.elbow), shoulder: V(JOINTS.shoulder), knuckle: V(JOINTS.knuckle) }
  /** ひげの先が、動きに遅れてなびく量。 */
  private readonly sway = uniform(new THREE.Vector3())
  private readonly fwd = new THREE.Vector3(0, 0, -1)
  private yaw = 0
  private wide = 0
  private bark = 0
  /** 猫パンチの進み（0〜1、1 で終わり）と、使う足、向き。 */
  private hit = 1
  private hitLeg = 0
  private readonly hitDir = new THREE.Vector3()
  /** 前足を上げて構えたまま、はたくか、そっと押すかを待っている。 */
  private armed = false
  /** 長押しで伸ばした前足の、足の裏の位置と向き。伸ばしていなければ null。 */
  touch: Touch | null = null
  flick: Flick | null = null
  feelers: Feelers = { left: 0, right: 0, grass: 0 }
  /** はたく・添える・爪をとぐときの、手首の位置と、その度合い（0〜1）。左、右の順。idle は、濡れた足を振っているだけで、何かに向けていないこと。後ろから見た体（stray/self.ts）が使う。 */
  readonly hands = [0, 1].map(() => ({ at: new THREE.Vector3(), k: 0, idle: false }))
  private readonly palm = new THREE.Vector3()
  private readonly rightPalm = new THREE.Vector3()
  private paired = false
  private high = false
  private readonly palmDir = new THREE.Vector3()
  /** 手首の返し。正で足の裏を前へ、負で爪先を下へ向ける。 */
  private palmPitch = 0.72
  private soft = 0
  /** 毛のぼけを正しく出すための、1 コマ前の骨。 */
  private readonly past: [THREE.Bone[], THREE.Matrix4[]][] = []
  /** 左足・右足・胸の、皮膚と毛。 */
  private readonly parts: THREE.Object3D[][] = []
  private readonly frustum = new THREE.Frustum()
  private readonly lastPos = new THREE.Vector3()
  private readonly chest = new THREE.Bone()
  private readonly chestDrift = uniform(new THREE.Vector3())
  private ready = false
  /** 毛色を塗り直す処理。毛と皮膚の部品ごとに 1 つ。 */
  private readonly repaint: ((c: Paint) => void)[] = []
  private coat: Coat | null = null
  private readonly padColor = uniform(new THREE.Color())
  private readonly whiskerColor = uniform(new THREE.Color())
  /** 足の裏に付いた汚れの、色と濃さ（0〜1）。 */
  private readonly grime = uniform(new THREE.Vector4())
  /** 足先の濡れ具合（0〜1）。 */
  private readonly damp = uniform(0)
  /** ひげが押されて曲がる量。x が左、y が右、z は草に擦れる震え。 */
  private readonly bent = uniform(new THREE.Vector3())

  /** pelts は左足・右足・胸の形と毛、coat は最初の毛色。 */
  constructor(
    private readonly S: Shading,
    private readonly cat: Cat,
    pelts: Pelt[],
    coat: Coat,
  ) {
    const skin = this.skinMaterial(),
      still = (b: THREE.Bone) => {
        b.matrixAutoUpdate = b.matrixWorldAutoUpdate = false
        return b
      }
    still(this.chest)
    pelts.forEach((pelt, i) => {
      const leg = this.legs.at(i),
        bones = [0, 1, 2, 3].map((k) => (leg || k ? still(new THREE.Bone()) : this.chest))
      if (leg) this.bones.push(bones)
      this.dress(this.skinGeometry(pelt), this.furGeometry(pelt.fur), skin, bones, leg?.drift ?? this.chestDrift)
    })
    this.makeWhiskers()
    this.setCoat(coat)
  }

  /** 毛色を変える。前足・胸の毛、肉球、ひげの色が変わる。 */
  setCoat(coat: Coat): void {
    this.coat = coat
    loadPaint(coat)
      .then((p) => {
        if (this.coat === coat) this.repaint.forEach((f) => f(p))
      })
      .catch((e: unknown) => console.error(e))
    this.padColor.value.setRGB(...coat.pad)
    this.whiskerColor.value.setRGB(...coat.whisker).multiplyScalar(1 / 0.86)
  }

  /** 足の裏の汚れ（ペンキや泥）を、足先の毛と肉球に付ける。 */
  dirty({ color, amount }: { color: [number, number, number]; amount: number }): void {
    this.grime.value.set(...color, amount)
  }

  /** 足先の毛を、wet（0〜1）だけ濡らす。 */
  soak(wet: number): void {
    this.damp.value = wet
  }

  /** 皮膚と毛を、同じ骨に付ける。 */
  private dress(skinGeo: THREE.BufferGeometry, furGeo: THREE.BufferGeometry, skin: THREE.Material, bones: THREE.Bone[], drift: N): void {
    const s = new THREE.SkinnedMesh(skinGeo, skin),
      before = bones.map(() => new THREE.Matrix4()),
      f = new THREE.Mesh(
        furGeo,
        this.hairMaterial(
          drift,
          bones.map((b) => b.matrixWorld),
          before,
        ),
      )
    s.bind(
      new THREE.Skeleton(
        bones,
        bones.map(() => new THREE.Matrix4()),
      ),
      new THREE.Matrix4(),
    )
    s.frustumCulled = f.frustumCulled = false
    this.group.add(s, f)
    this.past.push([bones, before])
    this.parts.push([s, f])
  }

  // ---------------------------------------------------------------- 形
  private skinGeometry({ skin: { pos, nor, wei, ext, idx }, side }: Pelt): THREE.BufferGeometry {
    const n = pos.length / 3,
      P = pos.slice(),
      Q = nor.slice(),
      C = new Float32Array(n * 3),
      K = new Float32Array(n),
      I = idx.slice()
    for (let i = 0; i < n; i++) {
      K[i] = ext[i * 2]
      if (side > 0) {
        P[i * 3] *= -1
        Q[i * 3] *= -1
      }
    }
    if (side > 0)
      for (let i = 0; i < I.length; i += 3) {
        const t = I[i]
        I[i] = I[i + 1]
        I[i + 1] = t
      }
    const g = new THREE.BufferGeometry(),
      color = new THREE.BufferAttribute(C, 3),
      c = new THREE.Color()
    this.repaint.push((coat) => {
      const R = new Rng(5)
      for (let i = 0; i < n; i++) hue(coat, ext[i * 2 + 1], Math.atan2(pos[i * 3], -pos[i * 3 + 2]), R.next(), c).toArray(C, i * 3)
      color.needsUpdate = true
    })
    g.setAttribute('position', new THREE.BufferAttribute(P, 3))
    g.setAttribute('normal', new THREE.BufferAttribute(Q, 3))
    g.setAttribute('color', color)
    g.setAttribute('pad', new THREE.BufferAttribute(K, 1))
    g.setAttribute('skinWeight', new THREE.BufferAttribute(wei.slice(), 4))
    g.setAttribute(
      'skinIndex',
      new THREE.BufferAttribute(
        Uint16Array.from({ length: n * 4 }, (_, i) => i % 4),
        4,
      ),
    )
    g.setIndex(new THREE.BufferAttribute(I, 1))
    return g
  }

  private furGeometry({ path, normal, weight, misc, angle }: Fur): THREE.BufferGeometry {
    const count = angle.length,
      C8 = new Uint8Array(count * 4)
    // 帯の形: x = 根もとから先への段（0〜3）、y = 左右
    const g = new THREE.InstancedBufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, -1, 0, 0, 1, 0, 1, -1, 0, 1, 1, 0, 2, -1, 0, 2, 1, 0, 3, 0, 0], 3))
    g.setIndex([0, 1, 2, 1, 3, 2, 2, 3, 4, 3, 5, 4, 4, 5, 6])
    const lines = new THREE.InstancedInterleavedBuffer(path, 12),
      color = new THREE.InstancedBufferAttribute(C8, 4, true),
      col = new THREE.Color()
    this.repaint.push((coat) => {
      for (let i = 0; i < count; i++) {
        hue(coat, misc[i * 3 + 2], angle[i], misc[i * 3], col)
        C8[i * 4] = Math.sqrt(col.r) * 255
        C8[i * 4 + 1] = Math.sqrt(col.g) * 255
        C8[i * 4 + 2] = Math.sqrt(col.b) * 255
        C8[i * 4 + 3] = 255
      }
      color.needsUpdate = true
    })
    for (let j = 0; j < 4; j++) g.setAttribute(`h${j}`, new THREE.InterleavedBufferAttribute(lines, 3, j * 3))
    g.setAttribute('hn', new THREE.InstancedBufferAttribute(normal, 4, true))
    g.setAttribute('hc', color)
    g.setAttribute('hw', new THREE.InstancedBufferAttribute(weight, 4, true))
    g.setAttribute('hm', new THREE.InstancedBufferAttribute(misc, 3))
    g.instanceCount = count
    return g
  }

  private skinMaterial(): THREE.MeshBasicNodeMaterial {
    const m = new THREE.MeshBasicNodeMaterial(),
      n = normalize(normalWorldGeometry),
      pad = smoothstep(0.35, 0.65, varying(attribute('pad', 'float')))
    m.name = 'paw'
    const c = varying(attribute('color', 'vec3'))
    m.colorNode = this.S.shade({
      albedo: mix(c.mul(0.62), mix(this.padColor, this.grime.xyz, this.grime.w.mul(0.9)), pad),
      rough: mix(float(0.95), float(0.5), pad),
      normal: n,
      geo: n,
      own: true,
      reflect: pad,
    })
    return m
  }

  /** bones は今の、before は 1 コマ前の骨の行列。 */
  private hairMaterial(drift: N, bones: THREE.Matrix4[], before: THREE.Matrix4[]): THREE.MeshBasicNodeMaterial {
    const m = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide }),
      A = (n: string, k: string) => attribute(n, k),
      s = positionGeometry.x,
      h = [0, 1, 2, 3].map((j) => A(`h${j}`, 'vec3')),
      w = A('hw', 'vec4'),
      misc = A('hm', 'vec3'),
      t = s.div(3)
    m.name = 'fur'
    const p = select(s.lessThan(0.5), h[0], select(s.lessThan(1.5), h[1], select(s.lessThan(2.5), h[2], h[3]))),
      dir = select(
        s.lessThan(0.5),
        h[1].sub(h[0]),
        select(s.lessThan(1.5), h[2].sub(h[0]), select(s.lessThan(2.5), h[3].sub(h[1]), h[3].sub(h[2]))),
      )
    const pose: N = uniformArray(bones, 'mat4'),
      past: N = uniformArray(before, 'mat4'),
      k4 = [w.x, w.y, w.z, w.w]
    const skin = (list: N, v: N) =>
      k4
        .map((x, i) => list.element(int(i)).mul(v).mul(x))
        .reduce((x, y) => x.add(y))
        .xyz.div(max(w.x.add(w.y).add(w.z).add(w.w), 0.01))
    const now = skin(pose, vec4(p, 1)),
      T = normalize(skin(pose, vec4(dir, 0))),
      to = cameraPosition.sub(now),
      dist = length(to)
    // 先ほど、足の動きに遅れてなびく。帯は常にこちらを向き、離れるほど太くして、ちらつきを防ぐ
    const soft = drift.mul(t.mul(t)).mul(clamp(misc.z.mul(7), 0.22, 1)),
      wide = normalize(cross(T, to)).mul(
        positionGeometry.y
          .mul(misc.y)
          .mul(float(1).sub(t.mul(0.55)))
          .mul(clamp(dist.mul(4.2), 0.75, 4)),
      )
    m.positionNode = this.S.place(now.add(soft).add(wide), skin(past, vec4(p, 1)).add(soft).add(wide))
    // 毛 1 本の中の濃淡: 根もとは灰色がかり、先が明るい
    const c0 = varying(A('hc', 'vec4').xyz),
      c = c0.mul(c0),
      k = varying(t),
      // 汚れは足の裏から上へ付き、薄れるときは上から消える。境目は、毛ごとにばらつく
      stain = misc.x.mul(0.016).add(this.grime.w.mul(0.03)).add(0.004),
      soiled = varying(smoothstep(stain, stain.sub(0.012), misc.z).mul(clamp(this.grime.w.mul(1.7), 0, 1))),
      // 濡れた毛は、根もとほど暗く沈む
      line = this.damp.mul(0.045).add(misc.x.mul(0.018)),
      soaked = varying(smoothstep(line, line.sub(0.016), misc.z).mul(clamp(this.damp.mul(2.2), 0, 1))),
      alb = mix(mix(c.mul(vec3(0.62, 0.6, 0.6)), c.mul(1.12), smoothstep(0.1, 0.8, k)), this.grime.xyz.mul(0.9), soiled).mul(
        mix(float(1), mix(float(0.36), float(0.68), k), soaked),
      )
    m.colorNode = this.S.shadeHair(alb, varying(T), normalize(varying(skin(pose, vec4(A('hn', 'vec4').xyz, 0)))), k, varying(misc.x))
    return m
  }

  private makeWhiskers(): void {
    const pos: number[] = [],
      k: number[] = [],
      hair: number[] = [],
      idx: number[] = []
    for (const s of [-1, 1])
      for (let i = 0; i < 4; i++) {
        const y0 = -0.0245 - (i % 2) * 0.0032,
          z0 = -0.032 - (i >> 1) * 0.006,
          L = 0.078 + 0.014 * Math.sin(i * 2.4 + s),
          up = 0.2 - i * 0.13,
          base = pos.length / 3
        for (let j = 0; j <= 14; j++) {
          const t = j / 14,
            x = s * (0.019 + L * t),
            y = y0 + L * (up * t - 0.42 * t * t),
            z = z0 - L * 0.42 * t + L * 0.35 * t * t,
            w = 0.00011 * (1 - t * 0.85)
          pos.push(x, y - w, z, x, y + w, z)
          k.push(t, t)
          hair.push(i + (s > 0 ? 4 : 0), i + (s > 0 ? 4 : 0))
          if (j < 14) {
            const a = base + j * 2
            idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2)
          }
        }
      }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.setAttribute('k', new THREE.Float32BufferAttribute(k, 1))
    g.setAttribute('hair', new THREE.Float32BufferAttribute(hair, 1))
    g.setIndex(idx)
    const m = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, transparent: true, depthWrite: false }),
      a = attribute('k', 'float'),
      t = varying(a),
      right = positionGeometry.x.greaterThan(0),
      // 物に触れた側は、内と後ろへしなる。草の中では、1 本ずつばらばらに弾かれる
      press = select(right, this.bent.y, this.bent.x),
      flit = (TSL as N).sin(this.S.time.mul(31).add(attribute('hair', 'float').mul(2.4)))
    m.positionNode = this.S.offset(
      this.sway
        .add(
          vec3(select(right, -1, 1).mul(press).mul(0.014), flit.mul(this.bent.z).mul(0.006), press.mul(0.02).add(this.bent.z.mul(0.012))),
        )
        .mul(a.mul(a)),
    )
    const p = (TSL as N).positionWorld
    m.colorNode = (TSL as N).vec4(
      this.S.probe(p, vec3(0, 1, 0))
        .mul(0.85)
        .add(this.S.sunVisible(p, vec3(0, 1, 0), 1, 0).mul(0.75))
        .mul(this.whiskerColor),
      float(0.34)
        .mul(float(1).sub(t.mul(0.7)))
        .mul(smoothstep(0, 0.12, t)),
    )
    const w = new THREE.Mesh(g, m)
    w.frustumCulled = false
    w.renderOrder = 20
    this.whiskers.add(w)
  }

  // ---------------------------------------------------------------- 動き
  /** 画面に入っていない足と胸の毛は描かない（合わせて 84 万三角形ある）。 */
  private cull(camera: THREE.Camera): void {
    this.frustum.setFromProjectionMatrix(
      new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
      camera.coordinateSystem,
    )
    const capA = this.S.capsuleA,
      capB = this.S.capsuleB,
      ball = new THREE.Sphere(),
      seen = (r: number) => {
        ball.radius = r
        return this.frustum.intersectsSphere(ball)
      }
    // 腕は、肩から足先までのカプセルに沿って、毛の長さを含めた球で調べる
    const arm = (i: number) =>
      [BODY_CAPSULES + i * 2, BODY_CAPSULES + 1 + i * 2].some((c) =>
        [0, 1, 2, 3].some((k) => {
          const a = capA[c],
            b = capB[c],
            t = k / 3
          ball.center.set(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t)
          return seen(0.085)
        }),
      )
    this.parts.forEach((list, i) => {
      let on: boolean
      if (i < 2) on = arm(i)
      else {
        ball.center.setFromMatrixPosition(this.chest.matrixWorld)
        on = seen(0.125)
      }
      list.forEach((o) => {
        o.visible = on
      })
    })
  }

  /** 前足を上げて構える。左右を交互に使う。跳んでいる間や、壁を駆け上がっている間も、高い所の物をはたける。出せないときは false。 */
  raise(): boolean {
    const { mode } = this.cat
    // 踏み切る前にためているときと、縁に手をかけて体を引き上げているときは、足が離せない
    if (this.hit < 0.7 || this.soft > 0.3 || mode === 'gather' || mode === 'haul') return false
    this.hit = 0
    this.hitLeg = 1 - this.hitLeg
    this.armed = true
    // 濡れて振っていた足ではたくときは、上げている所から始める
    if (this.flick?.leg === this.hitLeg) {
      const leg = this.legs[this.hitLeg]
      leg.lift.copy(leg.wrist)
      leg.liftPitch = leg.pitch.x
    }
    return true
  }

  /** 構えた前足で look の向きへはたく。戻り値は、足を出す所と、伸びきるまでの秒数。構えていなければ null。 */
  strike(look: THREE.Vector3): { from: THREE.Vector3; delay: number } | null {
    if (!this.armed) return null
    const { cat } = this
    this.armed = false
    this.hitDir.copy(look)
    const delay = SWIPE * (0.46 - this.hit),
      from = cat.pos.clone().addScaledVector(look, 0.06)
    from.y = cat.pos.y + 0.17 - cat.crouch * 0.06
    // 地面から離れているときは、足が伸びきるまでに体が進む
    if (cat.mode !== 'ground') from.addScaledVector(cat.vel, delay)
    return { from, delay }
  }

  /** 構えた前足を、はたかずに下ろす。そっと押すときは、touch を決めてから呼ぶと、そのまま伸びていく。 */
  lower(): void {
    if (this.armed) this.hit = 1
    this.armed = false
  }

  /** aim は、跳べる場所を見つけて集中している度合い。ひげが前へ向く。 */
  update(dt: number, pos: THREE.Vector3, camera: THREE.Camera, now: number, aim: number): void {
    const cat = this.cat,
      sp = cat.speed,
      mode = cat.mode,
      first = !this.ready
    this.hit = Math.min(this.armed ? COCK : 1, this.hit + dt / SWIPE)
    // 壁から離れて走る、跳ぶときは両足をすぐに引く。
    const retract = this.paired && (mode !== 'ground' || sp > 0.5) ? 0.09 : 0.28
    this.soft = Math.min(1, Math.max(0, this.soft + (this.touch ? dt / 0.1 : -dt / retract)))
    if (this.touch) {
      this.palm.copy(this.touch.at)
      this.paired = !!this.touch.right
      this.high = this.paired || !!this.touch.high
      if (this.touch.right) this.rightPalm.copy(this.touch.right)
      this.palmDir.copy(this.touch.dir)
      this.palmPitch = this.touch.pitch ?? 0.72
      if (this.touch.leg !== undefined) this.hitLeg = this.touch.leg
    }
    for (const [now0, old] of this.past) now0.forEach((b, i) => old[i].copy(b.matrixWorld))
    // 体の向きは視線より少し遅れてついてくる
    let dy = cat.yaw - this.yaw
    dy = Math.atan2(Math.sin(dy), Math.cos(dy))
    this.yaw += dy * (first ? 1 : 1 - Math.exp(-dt * 11))
    const onFoot = mode === 'ground' || mode === 'gather',
      moved = first ? new THREE.Vector3() : pos.clone().sub(this.lastPos)
    this.lastPos.copy(pos)
    // 体の傾き: 地面では坂に沿い、跳ぶときは飛ぶ向きへ頭を向ける
    const tilt =
      mode === 'air' || mode === 'push'
        ? THREE.MathUtils.clamp(Math.atan2(cat.vel.y, Math.max(sp, 1.6)) * 0.45, -0.55, 0.6)
        : mode === 'haul'
          ? 0.5 * (1 - ease((cat.phase - 0.4) / 0.5))
          : mode === 'climb' || mode === 'scramble'
            ? 0.95
            : 0
    const nrm = up0
        .clone()
        .lerp(onFoot ? cat.groundNormal : up0, 0.85)
        .normalize(),
      f0 = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)),
      flat = f0.clone().addScaledVector(nrm, -f0.dot(nrm)).normalize(),
      fw = flat.clone().multiplyScalar(Math.cos(tilt)).addScaledVector(nrm, Math.sin(tilt))
    this.fwd.lerp(fw, first ? 1 : 1 - Math.exp(-dt * 12)).normalize()
    const F = this.fwd,
      r = new THREE.Vector3().crossVectors(F, up0).normalize(),
      U = new THREE.Vector3().crossVectors(r, F).normalize(),
      Fg = flat,
      Ug = nrm
    // 体は肩のあたりを中心に傾く。足もとを中心にすると、下りで肩が目の前へ出てしまう
    this.bark = approach(this.bark, mode === 'climb' ? 1 : 0, 7, dt)
    const hub = pos
        .clone()
        .addScaledVector(nrm, 0.2 - 0.035 * this.bark)
        .addScaledVector(flat, -0.03)
        .addScaledVector(cat.climbNormal, 0.07 * this.bark),
      at = (x: number, y: number, z: number) =>
        hub
          .clone()
          .addScaledVector(r, x)
          .addScaledVector(U, y - 0.2)
          .addScaledVector(F, z + 0.03),
      onGround = (x: number, z: number) => pos.clone().addScaledVector(r, x).addScaledVector(Fg, z)
    const run = ease((sp - 3.4) / 3.2),
      trot = ease((sp - 1.2) / 1.4),
      low = cat.crouch,
      stride = strideOf(sp)
    // 足が届く範囲。体が進む間、足先は地面に残る
    const sweep = lerp(lerp(0.17, 0.23, trot), 0.36, run),
      duty = Math.min(lerp(lerp(0.66, 0.46, trot), 0.24, run), sweep / stride),
      front = lerp(lerp(0.125, 0.165, trot), 0.315, run)
    const capA = this.S.capsuleA,
      capB = this.S.capsuleB,
      cap = (i: number, a: THREE.Vector3, ra: number, b: THREE.Vector3, rb: number) => {
        capA[i].set(a.x, a.y, a.z, ra)
        capB[i].set(b.x, b.y, b.z, rb)
      }
    const reaching =
      mode === 'haul' ||
      mode === 'climb' ||
      mode === 'scramble' ||
      (mode === 'air' && cat.leap?.kind === 'grab' && cat.airTime > cat.leap.time * 0.4) ||
      // 爪とぎや風鈴遊びでは、上げた腕が目のすぐ横に立たないように、肘を開く
      (this.high && this.soft > 0)
    this.wide = approach(this.wide, reaching ? 1 : 0, 14, dt)
    const shade = this.S.cat
    shade.begin(at(0, 0.17, -0.18))
    // 見上げてはたくときは、胸を起こして、肩から足先までを頭と一緒に傾ける。体を寝かせたままだと、腕が目のすぐ前を横切って画面をふさぐ
    const eye = pos
        .clone()
        .addScaledVector(up0, EYE - cat.crouch * 0.075)
        .addScaledVector(f0, AHEAD * (1 - this.bark)),
      gaze = Math.max(0, Math.asin(THREE.MathUtils.clamp(cat.look(new THREE.Vector3()).y, -1, 1))),
      lifted = Math.max(0, gaze - Math.max(0, Math.asin(F.y))),
      tip = (v: THREE.Vector3, angle: number) => v.sub(eye).applyAxisAngle(r, angle).add(eye)
    const basis = new THREE.Matrix4().makeBasis(r, U, F.clone().negate()),
      basisG = new THREE.Matrix4().makeBasis(r, Ug, Fg.clone().negate())
    ;[-1, 1].forEach((s, i) => {
      const leg = this.legs[i],
        other = this.legs[1 - i],
        wr0 = this.rest.wrist,
        moving = sp > 0.1 && mode === 'ground'
      const phase = (cat.gait + (i === 0 ? 0 : lerp(0.5, 0.13, run))) % 1,
        track = s * lerp(lerp(0.013, 0.017, trot), 0.024, run) // ほぼ一直線に足を置く
      let onFloor = false,
        pitch = 0,
        curl = 0,
        load = 0,
        quat = new THREE.Quaternion().setFromRotationMatrix(basis)
      const want = new THREE.Vector3(),
        prev = leg.wrist.clone(),
        qg = new THREE.Quaternion().setFromRotationMatrix(basisG)
      let loose = 1,
        clinging = false, // loose は 1 で力が抜け、0 で踏ん張る
        up = 0 // 腕を起こす角度
      const pivot = new THREE.Vector3(0, 0.002, -0.021)
      /** かかとが浮いた姿勢の手首の位置。指の付け根を軸に回る。 */
      const stance = (heel: number) => {
        const q = qg.clone().premultiply(new THREE.Quaternion().setFromAxisAngle(r, -heel))
        return leg.plant.clone().add(pivot.clone().applyQuaternion(qg)).add(wr0.clone().sub(pivot).applyQuaternion(q))
      }
      /** 宙にある足。t=0 で離れ、t=1 で着く。 */
      const swing = (t: number, land: THREE.Vector3, height: number, late = 0.8) => {
        const k = ease(t * 1.04),
          end = land.clone().addScaledVector(Ug, wr0.y + 0.003),
          h = Math.sin(Math.PI * Math.min(1, t) ** late) * height
        want
          .lerpVectors(leg.lift, end, k)
          .addScaledVector(Ug, h)
          .addScaledVector(r, s * 0.01 * Math.sin(Math.PI * t))
        // 上がるときは手首が垂れ、着く直前に開いて足の裏を向ける
        pitch = t < 0.5 ? lerp(leg.liftPitch, -1.35, ease(t / 0.32)) : lerp(-1.35, 0.16, ease((t - 0.5) / 0.42))
        curl = t < 0.6 ? -0.55 * Math.sin((Math.PI * t) / 0.6) : 0.28 * ease((t - 0.7) / 0.3)
      }
      const release = () => {
        if (leg.down && onFoot) this.onLift(leg.plant, this.yaw, lerp(0.86, 1, run))
        leg.down = false
        leg.lift.copy(leg.wrist)
        leg.liftPitch = leg.pitch.x
      }
      if (onFoot && this.soft > 0 && this.paired) {
        // 壁に両足を掛けている間は地面を踏み替えない。離すと足もとに戻す。
        if (leg.down) release()
        leg.shuffle = -1
        want.copy(onGround(s * 0.024, 0.06)).addScaledVector(Ug, wr0.y)
      } else if (moving) {
        leg.shuffle = -1
        if (phase < duty) {
          const t = phase / duty
          if (!leg.down) {
            leg.down = true
            leg.plant.copy(onGround(track, front - sweep * t))
          }
          // 曲がったり滑ったりして離れすぎたら、置き直す
          const ideal = onGround(track, front - sweep * t)
          if (leg.plant.distanceTo(ideal) > 0.07) leg.plant.lerp(ideal, 1 - Math.exp(-dt * 14))
          const heel = ease((t - 0.5) / 0.5) * lerp(0.75, 1.15, run)
          want.copy(stance(heel))
          pitch = -heel
          curl = heel * 0.92
          onFloor = true
          load = Math.sin(Math.PI * Math.min(1, t * 1.05)) ** 0.6 * lerp(0.75, 1.15, run)
          loose = 0
        } else {
          if (leg.down) release()
          const t = (phase - duty) / (1 - duty) // 走るときは、着く前に前へ高く放り出す
          swing(t, onGround(track, front), lerp(lerp(0.03, 0.05, trot), 0.15, run), lerp(0.8, 1.75, run))
          want.addScaledVector(F, 0.055 * run * Math.sin(Math.PI * t ** 1.6))
        }
      } else if (onFoot) {
        const home = onGround(s * 0.021 + (i ? 0.002 : -0.002), (mode === 'gather' ? 0.058 : 0.048) + (i ? 0.016 : -0.006))
        if (leg.shuffle < 0 && (!leg.down || (leg.plant.distanceTo(home) > 0.045 && other.shuffle < 0))) {
          release()
          leg.shuffle = 0
        }
        if (leg.shuffle >= 0) {
          leg.shuffle += dt / 0.2
          if (leg.shuffle >= 1) {
            leg.shuffle = -1
            leg.down = true
            leg.plant.copy(home)
          } else swing(leg.shuffle, home, 0.02)
        }
        if (leg.down) {
          // 溜めの終わりには前足が軽くなる。立っている間も、重みは左右へゆっくり移る
          const off = mode === 'gather' ? ease((cat.phase - 0.72) / 0.28) : 0
          want.copy(stance(off * 0.6))
          pitch = -off * 0.6
          curl = off * 0.5
          onFloor = true
          load = mode === 'gather' ? 1.05 - off * 0.8 : 0.72 + 0.16 * Math.sin(now * 0.7 + i * Math.PI)
          loose = 0
        }
      } else if (mode === 'push' || mode === 'air') {
        if (leg.down) release()
        const L = cat.leap,
          T = mode === 'push' ? 0 : L ? cat.airTime / L.time : Math.min(1, cat.airTime / 0.5),
          free = (x: number, y: number, z: number) => pos.clone().addScaledVector(r, x).addScaledVector(up0, y).addScaledVector(f0, z),
          tuck = free(s * 0.026, 0.092 + (i ? 0.012 : 0), 0.15 + (i ? 0.022 : 0))
        if (L?.kind === 'grab') {
          // 縁へ向けて、左右わずかにずらして手を伸ばす
          const h = new THREE.Vector3().subVectors(L.target, L.end).setY(0).normalize(),
            e = L.target
              .clone()
              .addScaledVector(h, -0.095 + (i ? 0.012 : 0))
              .addScaledVector(r, s * 0.046),
            k = ease((T - 0.34 - (i ? 0 : 0.05)) / 0.6)
          leg.plant.copy(e)
          want
            .copy(tuck)
            .lerp(e.addScaledVector(up0, wr0.y + 0.012), k)
            .addScaledVector(up0, 0.03 * Math.sin(Math.PI * k))
          pitch = lerp(-1.0, 0.42, ease((k - 0.35) / 0.55))
          curl = lerp(-0.3, 0.34, k)
        } else {
          // 前へ放り出された足が、下り始めると地面を迎えにいく
          const k = ease((T - 0.42) / 0.5),
            reach = free(s * 0.027, 0.04 - (i ? 0.006 : 0), 0.245 + (i ? 0.026 : 0))
          want.copy(tuck).lerp(reach, k)
          pitch = lerp(-1.05, 0.34, k)
          curl = lerp(-0.35, 0.36, k)
        }
      } else if (mode === 'haul') {
        // 爪をかけた場所は動かず、体のほうが上がってくる
        const k = ease((cat.phase - 0.86) / 0.14)
        leg.down = true
        want
          .copy(leg.plant)
          .addScaledVector(up0, wr0.y - 0.002)
          .lerp(stance(0), k)
        pitch = -0.22 + 0.22 * k
        curl = 0.3 * (1 - k)
        load = 1.1
        loose = 0
        onFloor = true
      } else {
        // 幹を登る: つかんだ場所は動かず、体のほうが上がる。左右が交互に、体の半歩分ずつ上をつかみ直す
        const n = cat.climbNormal,
          rn = new THREE.Vector3(-n.z, 0, n.x),
          into = n.clone().negate(),
          HOLD = 0.64,
          TOP = 0.385,
          t = (cat.gait + (i ? 0.5 : 0)) % 1,
          rear = ease(cat.phase)
        const spot = (y: number) =>
          pos
            .clone()
            .addScaledVector(rn, s * 0.05)
            .addScaledVector(up0, y)
            .addScaledVector(into, cat.climbGap + 0.004)
        // 手のひらを幹に向ける: 足の裏の向き(下)が幹の側、つま先が上
        const wall = new THREE.Quaternion().setFromRotationMatrix(
          new THREE.Matrix4().makeBasis(
            rn,
            n.clone().multiplyScalar(0.94).addScaledVector(up0, 0.34).normalize(),
            new THREE.Vector3().crossVectors(rn, n.clone().multiplyScalar(0.94).addScaledVector(up0, 0.34).normalize()),
          ),
        )
        const wristOff = wr0.clone().applyQuaternion(wall)
        if (t < HOLD || mode === 'scramble') {
          const y = mode === 'scramble' ? lerp(0.36, 0.22, t) : TOP - CLIMB_STRIDE * t
          if (!leg.down) {
            leg.down = true
            leg.plant.copy(spot(y))
          }
          const ideal = spot(y)
          if (leg.plant.distanceTo(ideal) > 0.06) leg.plant.lerp(ideal, 1 - Math.exp(-dt * 10))
          want.copy(leg.plant).add(wristOff)
          curl = 0.5
          load = 0.95
          loose = 0
        } else {
          if (leg.down) release()
          const k = (t - HOLD) / (1 - HOLD),
            e = ease(k)
          want
            .lerpVectors(leg.lift, spot(TOP).add(wristOff), e)
            .addScaledVector(n, 0.045 * Math.sin(Math.PI * k))
            .addScaledVector(rn, s * 0.012 * Math.sin(Math.PI * k))
          curl = lerp(-0.35, 0.42, ease((k - 0.5) / 0.5))
          loose = 0.55
          pitch = -0.7 * Math.sin(Math.PI * Math.min(1, k * 1.25))
        }
        // 登り始めは、地面から立ち上がりながら手を伸ばす
        if (rear < 1 && mode === 'climb') want.lerp(onGround(s * 0.024, 0.06).addScaledVector(up0, wr0.y), 1 - rear)
        quat = wall
        clinging = true
      }
      const hand = this.hands[i]
      hand.k = 0
      hand.idle = false
      if (this.hit < 1 && i === this.hitLeg) {
        // 引いて構え、すばやく伸ばして内へ払い、力を抜いて戻す
        const h = this.hit,
          eyeH = 0.165 - low * 0.06,
          cock = tip(
            pos
              .clone()
              .addScaledVector(r, s * 0.055)
              .addScaledVector(up0, eyeH + 0.035)
              .addScaledVector(f0, 0.115),
            gaze,
          ),
          // 高い所の物には、見ている所の近くまで足先を届かせる
          far = tip(pos.clone().addScaledVector(up0, eyeH + 0.05 * ease(gaze / 0.6)), gaze)
            .addScaledVector(this.hitDir, 0.33)
            .addScaledVector(r, -s * 0.035)
        const back = want.clone(),
          a = ease(h / COCK),
          b = ease((h - COCK) / 0.24),
          c = ease((h - 0.52) / 0.48)
        if (leg.down && h < 0.1) release()
        want.copy(leg.lift).lerp(cock, a).lerp(far, b).lerp(back, c)
        pitch = lerp(lerp(lerp(leg.liftPitch, -0.95, a), 0.62, b), pitch, c)
        curl = lerp(lerp(-0.4 * a, 0.3, b), curl, c)
        up = lifted * a * (1 - ease((h - 0.84) / 0.16)) // 足先が目の前から下がりきってから、体を戻す
        load = 0
        onFloor = false
        clinging = true
        loose = 0.35
        hand.k = a * (1 - ease((h - 0.62) / 0.38))
      }
      if (this.soft > 0 && (this.paired || i === this.hitLeg)) {
        // 物に添えるときも爪とぎのときも、足の裏を前へ向ける。
        const k = ease(this.soft)
        if (leg.down) release()
        // 足の裏から手首までのずれは、返しの角度で変わる
        const c = Math.cos(this.palmPitch),
          n = Math.sin(this.palmPitch)
        want.lerp(
          (this.paired && i === 1 ? this.rightPalm : this.palm)
            .clone()
            .addScaledVector(this.palmDir, -0.02 * c - 0.03 * n)
            .addScaledVector(up0, 0.03 * c - 0.02 * n),
          k,
        )
        pitch = lerp(pitch, this.palmPitch, k)
        curl = lerp(curl, this.paired ? 0.28 : 0.1, k)
        if (!this.paired) up = Math.max(up, lifted * k)
        load = 0.25 * k
        hand.k = Math.max(hand.k, k)
        onFloor = false
        clinging = true
        loose = 0.3
      }
      const { flick } = this
      if (flick && flick.leg === i && flick.up > 0 && !moving) {
        // 濡れた足を胸の前へ上げ、手首から先を垂らして振る
        const k = flick.up
        if (leg.down) release()
        leg.shuffle = 0 // 下ろすまで、足もとへ踏み直さない
        want.lerp(
          pos
            .clone()
            .addScaledVector(r, s * 0.036 + flick.swing * 0.012)
            .addScaledVector(up0, 0.176 + Math.abs(flick.swing) * 0.006)
            .addScaledVector(f0, 0.186),
          k,
        )
        pitch = lerp(pitch, 0.42 + 0.46 * flick.swing, k)
        curl = lerp(curl, -0.6 - 0.45 * flick.swing, k)
        load = 0
        hand.k = Math.max(hand.k, k)
        hand.idle = true
        onFloor = false
        clinging = true
        loose = 0.12
      }
      // 手首の位置はなめらかに追い、向きはばねで遅れて垂れる
      if (!onFoot && mode !== 'haul' && !clinging) leg.wrist.add(moved) // 宙では、体と一緒に動いたうえで遅れる
      if (first) {
        leg.wrist.copy(want)
      } else leg.wrist.lerp(want, 1 - Math.exp(-dt * (onFloor || clinging ? 90 : mode === 'ground' ? lerp(48, 170, run) : 24)))
      hand.at.copy(leg.wrist)
      const vel = leg.wrist.clone().sub(prev).divideScalar(Math.max(dt, 1e-3)),
        flop = THREE.MathUtils.clamp(-vel.dot(U) * 0.1, -0.35, 0.35) * loose
      const P = leg.pitch.to(pitch + flop, lerp(75, 30, loose), lerp(1, 0.52, loose), dt),
        C = leg.curl.to(curl, lerp(60, 26, loose), lerp(0.9, 0.45, loose), dt),
        W = THREE.MathUtils.clamp(leg.load.to(load, 46, 0.5, dt), -0.15, 1.35)
      quat = (onFloor ? qg : quat)
        .clone()
        .premultiply(new THREE.Quaternion().setFromAxisAngle(r, P + up))
        .premultiply(new THREE.Quaternion().setFromAxisAngle(F, -s * 0.13 * (1 - Math.min(1, Math.max(0, W)))))
        .premultiply(new THREE.Quaternion().setFromAxisAngle(U, -s * 0.07))
      // 重みで足先がつぶれて広がる
      const squash = new THREE.Vector3(1 + 0.075 * W, 1 - 0.15 * W, 1 + 0.06 * W),
        foot = leg.wrist.clone().sub(wr0.clone().multiply(squash).applyQuaternion(quat))
      if (onFloor) {
        const sink = foot.clone().sub(leg.plant).dot(Ug)
        if (mode !== 'haul' && Math.abs(P) < 0.25) {
          foot.addScaledVector(Ug, -sink * 0.9)
        }
        foot.addScaledVector(Ug, -this.give(leg.plant) * Math.min(1, Math.max(0, W)))
      }
      const B = this.bones[i],
        rest = this.rest,
        mir = (v: THREE.Vector3) => new THREE.Vector3(s > 0 ? -v.x : v.x, v.y, v.z),
        hm = new THREE.Matrix4().compose(foot, quat, squash),
        wr = mir(rest.wrist).applyMatrix4(hm)
      B[2].matrixWorld.copy(hm)
      const kn = mir(rest.knuckle)
      B[3].matrixWorld.multiplyMatrices(
        hm,
        new THREE.Matrix4()
          .makeTranslation(kn.x, kn.y, kn.z)
          .multiply(new THREE.Matrix4().makeRotationX(C))
          .multiply(new THREE.Matrix4().makeTranslation(-kn.x, -kn.y, -kn.z)),
      )
      // 肩甲骨は足の前後に合わせて滑り、重みがかかると持ち上がる
      const zf = tip(wr.clone(), -up).sub(pos).dot(F),
        Sh = tip(
          at(
            s * 0.037,
            0.196 - low * 0.078 - 0.03 * this.wide + 0.012 * Math.max(0, W) * trot,
            -0.052 + THREE.MathUtils.clamp(zf * 0.24, -0.05, 0.07),
          ),
          up,
        )
      const R1 = rest.shoulder.distanceTo(rest.elbow),
        R2 = rest.elbow.distanceTo(rest.wrist),
        d = new THREE.Vector3().subVectors(wr, Sh),
        full = (R1 + R2) * 0.985
      if (d.length() > full) Sh.addScaledVector(d.clone().normalize(), Math.min(d.length() - full, 0.035))
      d.subVectors(wr, Sh)
      // それでも足りなければ、骨を同じ割合で伸ばす（付け根が目の前に出てこないように）
      const l = d.length(),
        n = d.clone().divideScalar(l),
        k0 = Math.max(1, l / full),
        L1 = R1 * k0,
        L2 = R2 * k0,
        ca = (L1 * L1 - L2 * L2 + l * l) / (2 * l),
        ha = Math.sqrt(Math.max(L1 * L1 - ca * ca, 0)),
        pole = F.clone()
          .multiplyScalar(-1)
          .addScaledVector(r, s * (0.18 + 1.5 * this.wide))
          .addScaledVector(U, -0.1 - 0.9 * this.wide)
          .applyAxisAngle(r, up),
        perp = pole.addScaledVector(n, -pole.dot(n)).normalize(),
        E = Sh.clone().addScaledVector(n, ca).addScaledVector(perp, ha)
      this.limb(B[0], mir(rest.shoulder), mir(rest.elbow), Sh, E, r)
      this.limb(B[1], mir(rest.elbow), mir(rest.wrist), E, wr, r)
      // 毛は、足の動きと体の加速に遅れてなびく
      leg.drift.value.lerp(
        vel
          .multiplyScalar(-0.0042)
          .addScaledVector(cat.vel, -0.0006)
          .clampLength(0, 0.013)
          .add(new THREE.Vector3(Math.sin(now * 1.9 + i), 0, Math.cos(now * 1.4)).multiplyScalar(0.0007)),
        1 - Math.exp(-dt * 13),
      )
      const toe = foot.clone().addScaledVector(U, 0.012).addScaledVector(F, 0.024)
      shade.rod(Sh, 0.028, E, 0.018)
      shade.rod(E, 0.0165, wr, 0.0125)
      shade.rod(wr, 0.0135, toe, 0.0125)
      cap(BODY_CAPSULES + i * 2, Sh, 0.03, E, 0.019)
      cap(BODY_CAPSULES + 1 + i * 2, E, 0.018, foot.clone().addScaledVector(U, 0.014).addScaledVector(F, 0.008), 0.011)
      const hp = (cat.gait + (i ? 0.75 : 0.25)) % 1,
        hz = -0.3 + (moving ? Math.cos(hp * 6.2831853) * lerp(0.06, 0.18, run) : 0),
        hy = mode === 'air' ? 0.09 : moving ? Math.max(0, Math.sin(hp * 6.2831853 + 3.6)) * 0.07 : 0,
        hock = at(s * 0.043, 0.07 + hy, hz - 0.045),
        thigh = at(s * 0.034, 0.165 - low * 0.07, -0.275),
        knee = thigh.clone().lerp(hock, 0.55).addScaledVector(F, 0.045)
      shade.rod(thigh, 0.046, knee, 0.025)
      shade.rod(knee, 0.021, hock, 0.0115)
      shade.rod(hock, 0.0115, at(s * 0.043, 0.012 + hy, hz + 0.018), 0.0125)
      cap(6 + i, at(s * 0.045, 0.17 - low * 0.07, -0.29), 0.038, at(s * 0.042, 0.014 + hy, hz), 0.014)
      cap(12 + i, foot.clone().addScaledVector(U, 0.011), 0.013, foot.clone().addScaledVector(U, 0.01).addScaledVector(F, 0.022), 0.012)
    })
    const h = -low * 0.075,
      wag = Math.sin(now * 1.7) * 0.05 * (1 - run) + Math.sin(now * 9) * 0.03 * cat.narrow
    cap(0, at(0, 0.198 + h, -0.045), 0.062, at(0, 0.196 + h, -0.27), 0.066)
    cap(1, at(0, 0.215 + h, -0.03), 0.05, at(0, 0.245 + h, 0.012), 0.042)
    cap(2, at(0, 0.262 + h, 0.02), 0.046, at(0, 0.252 + h, 0.052), 0.03)
    cap(3, at(-0.028, 0.292 + h, 0.012), 0.017, at(-0.036, 0.335 + h, 0.008), 0.003)
    cap(4, at(0.028, 0.292 + h, 0.012), 0.017, at(0.036, 0.335 + h, 0.008), 0.003)
    cap(5, at(0, 0.215 + h, -0.33), 0.014, at(wag, lerp(0.4, 0.27, run) + h, -0.52), 0.009)
    this.cast(at, low, run, now, trot)
    const breath = 1 + 0.012 * Math.sin(now * 2.6)
    this.chest.matrixWorld
      .copy(basis)
      .setPosition(at(0, 0.158 + h * 0.9, -0.05))
      .scale(new THREE.Vector3(breath, breath, 1))
    this.chestDrift.value.lerp(new THREE.Vector3().copy(cat.vel).multiplyScalar(-0.0011).clampLength(0, 0.008), 1 - Math.exp(-dt * 9))
    this.S.catPos.value.copy(pos)
    this.cull(camera)
    // ひげは動きに遅れてなびき、集中すると前へ向く
    this.whiskers.position.copy(camera.position)
    this.whiskers.quaternion.copy(camera.quaternion)
    this.whiskers.updateMatrixWorld()
    this.sway.value.lerp(
      new THREE.Vector3(
        -dy * 0.05,
        -cat.vel.y * 0.0035 + Math.sin(now * 13) * 0.0009 * run + 0.01 * aim,
        Math.min(sp, 9) * 0.0052 - 0.034 * aim,
      ),
      1 - Math.exp(-dt * 9),
    )
    const { left, right, grass } = this.feelers,
      { value: bent } = this.bent
    bent.set(approach(bent.x, left, 16, dt), approach(bent.y, right, 16, dt), approach(bent.z, grass, 9, dt))
    this.ready = true
  }

  /**
   * 地面に落ちる影の、頭・胴・尾（足は update が足す）。at は体の座標（右・上・前、m）から世界の位置へ。
   * 影では、耳と首のくびれが猫らしさを決めるので、頭は少し大きめに、首は細めにする。
   */
  private cast(at: (x: number, y: number, z: number) => THREE.Vector3, low: number, run: number, now: number, trot: number): void {
    const { cat } = this,
      { cat: shade } = this.S,
      h = -low * 0.075,
      head = at(0, 0.268 + h, 0.04),
      // 頭は、見ている方を向く
      p = THREE.MathUtils.clamp(cat.pitch * 0.5, -0.45, 0.35),
      f = new THREE.Vector3(-Math.sin(cat.yaw) * Math.cos(p), Math.sin(p), -Math.cos(cat.yaw) * Math.cos(p)),
      r = new THREE.Vector3().crossVectors(f, up0).normalize(),
      u = new THREE.Vector3().crossVectors(r, f),
      on = (x: number, y: number, z: number) => head.clone().addScaledVector(r, x).addScaledVector(u, y).addScaledVector(f, z)
    shade.rod(on(0, 0.002, -0.014), 0.042, on(0, 0, 0.016), 0.038)
    shade.rod(on(-0.02, -0.013, 0.008), 0.028, on(0.02, -0.013, 0.008), 0.028)
    shade.rod(on(0, -0.013, 0.03), 0.023, on(0, -0.016, 0.052), 0.013)
    for (const s of [-1, 1]) shade.rod(on(s * 0.026, 0.026, -0.008), 0.0225, on(s * 0.043, 0.09, -0.014), 0.0015)
    shade.rod(on(0, -0.02, -0.02), 0.031, at(0, 0.2 + h, -0.05), 0.044)
    shade.rod(at(0, 0.176 + h, -0.05), 0.054, at(0, 0.18 + h, -0.17), 0.054)
    shade.rod(at(0, 0.196 + h, -0.07), 0.048, at(0, 0.198 + h, -0.26), 0.05)
    shade.rod(at(0, 0.18 + h, -0.24), 0.056, at(0, 0.172 + h, -0.3), 0.05)
    // 尾は、ふだんは立てて先をゆらし、走るときは後ろへ流し、忍び足では低くする
    const tail = at(0, 0.205 + h, -0.335),
      up = lerp(lerp(1, 0.22, run), 0.05, Math.min(1, low * 1.2))
    for (let i = 0; i < 6; i++) {
      const t = (i + 0.5) / 6,
        a = lerp(0.45, 1.75, t) * up,
        w = Math.sin(now * 1.7 - t * 1.6) * 0.3 * t * (1 - 0.5 * trot),
        from = tail.clone(),
        o = at(0, 0, 0)
      tail.add(at(w * 0.05, Math.sin(a) * 0.05, -Math.cos(a) * 0.05)).sub(o)
      shade.rod(from, 0.0135 - 0.004 * t, tail, 0.0132 - 0.004 * t)
    }
  }

  /** 骨 a→b（もとの姿勢）を A→B へ移す行列。 */
  private limb(bone: THREE.Bone, a: THREE.Vector3, b: THREE.Vector3, A: THREE.Vector3, B: THREE.Vector3, r: THREE.Vector3): void {
    const fr = (p: THREE.Vector3, q: THREE.Vector3, side: THREE.Vector3) => {
      const y = new THREE.Vector3().subVectors(p, q).normalize(),
        x = side.clone().addScaledVector(y, -side.dot(y)).normalize()
      return new THREE.Matrix4().makeBasis(x, y, new THREE.Vector3().crossVectors(x, y))
    }
    bone.matrixWorld
      .makeTranslation(A.x, A.y, A.z)
      .multiply(fr(A, B, r))
      .multiply(new THREE.Matrix4().makeScale(1, A.distanceTo(B) / a.distanceTo(b), 1))
      .multiply(fr(a, b, new THREE.Vector3(1, 0, 0)).transpose())
      .multiply(new THREE.Matrix4().makeTranslation(-a.x, -a.y, -a.z))
  }
}
const up0 = new THREE.Vector3(0, 1, 0)
/** 猫パンチにかかる秒数と、そのうち構え終わるまでの割合。 */
const SWIPE = 0.36,
  COCK = 0.24
