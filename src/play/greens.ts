import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import type { N, Shading } from '../render/shading'
import { depthMaterial } from '../render/shadowmap'
import type { Town } from '../render/world'
import { STAGES, VEINS, cabbage, veins, type Morph } from './cabbage'
import { drawLater } from './later'
import type { Cabbage } from './crops'

const {
  Fn,
  If,
  abs,
  attribute,
  clamp,
  faceDirection,
  float,
  floor,
  fract,
  dFdx,
  dFdy,
  int,
  ivec2,
  max,
  min,
  mix,
  normalize,
  positionWorld,
  sin,
  smoothstep,
  step,
  texture,
  textureLoad,
  varying,
  vec2,
  vec3,
  vertexIndex,
} = TSL as unknown as Record<string, N>

/** 細かい形で描く距離と、中くらいの形で描く距離（m）。それより遠くは、いちばん軽い形にする。END より遠くでは描かない。 */
const NEAR = 1.1,
  MIDDLE = 5,
  END = 55

/** 同じ形を、選んだ株だけまとめて描く入れ物。見える株・影を落とす株など、選び方ごとに 1 つ持つ。 */
class Batch {
  readonly mesh: THREE.Mesh
  private readonly geo = new THREE.InstancedBufferGeometry()
  private readonly put: Record<'iAt' | 'iTurn' | 'iForm', THREE.InstancedBufferAttribute>

  constructor(shape: Morph, material: THREE.Material, room: number) {
    const slot = (n: number) => new THREE.InstancedBufferAttribute(new Float32Array(room * n), n).setUsage(THREE.DynamicDrawUsage)
    this.put = { iAt: slot(4), iTurn: slot(4), iForm: slot(4) }
    // 位置は段階の絵から読むので、ここでは頂点の数だけを合わせる
    this.geo.setAttribute(
      'position',
      new THREE.BufferAttribute(
        shape.pos[0].filter((_, i) => i % 4 !== 3),
        3,
      ),
    )
    this.geo.setAttribute('uv', new THREE.BufferAttribute(shape.uv, 2))
    this.geo.setAttribute('look', new THREE.BufferAttribute(shape.look, 4))
    for (const [k, a] of Object.entries(this.put)) this.geo.setAttribute(k, a)
    this.geo.setIndex(new THREE.BufferAttribute(shape.index, 1))
    this.geo.instanceCount = 0
    this.mesh = new THREE.Mesh(this.geo, material)
    this.mesh.frustumCulled = false
    this.mesh.matrixAutoUpdate = false
    this.mesh.visible = false
  }

  show(list: Cabbage[]): void {
    const { iAt, iTurn, iForm } = this.put
    list.forEach((c, i) => {
      const seed = Math.abs((Math.sin(c.pos.x * 12.9 + c.pos.z * 78.2) * 43758.5) % 1),
        turn = seed * 97
      iAt.setXYZW(i, c.pos.x, c.pos.y, c.pos.z, c.size)
      iTurn.setXYZW(i, Math.cos(turn), Math.sin(turn), seed, c.ridge ? 1 : 0)
      iForm.setXYZW(i, c.shown, c.lean.x, c.lean.y, c.slope)
    })
    if (list.length) for (const a of Object.values(this.put)) a.needsUpdate = true
    this.geo.instanceCount = list.length
    this.mesh.visible = list.length > 0
  }
}

/** 段階ごとの位置と向きを、1 段 2 行の絵にする。横が頂点の番号。 */
function sheetOf(shape: Morph): THREE.DataTexture {
  const w = shape.count,
    d = new Float32Array(w * STAGES * 2 * 4)
  for (let k = 0; k < STAGES; k++) {
    d.set(shape.pos[k], k * 2 * w * 4)
    d.set(shape.nor[k], (k * 2 + 1) * w * 4)
  }
  const t = new THREE.DataTexture(d, w, STAGES * 2, THREE.RGBAFormat, THREE.FloatType)
  t.minFilter = t.magFilter = THREE.NearestFilter
  t.needsUpdate = true
  return t
}

const at: N = attribute('iAt', 'vec4'),
  turn: N = attribute('iTurn', 'vec4'),
  form: N = attribute('iForm', 'vec4')

/** 株の姿を、頂点で計算する式。戻り値は、世界での位置と向き、空の見え方。 */
function posed(shape: Morph): { world: N; normal: N; sky: N } {
  const sheet = sheetOf(shape),
    stage = min(form.x, STAGES - 1.001),
    k = int(floor(stage)),
    t = fract(stage),
    row = (n: N) => textureLoad(sheet, ivec2(int(vertexIndex), n)),
    p = mix(row(k.mul(2)), row(k.mul(2).add(2)), t),
    n = mix(row(k.mul(2).add(1)), row(k.mul(2).add(3)), t),
    spin = (v: N) => vec3(v.x.mul(turn.x).add(v.z.mul(turn.y)), v.y, v.z.mul(turn.x).sub(v.x.mul(turn.y)))
  // もとのままの株では、玉の中に隠れている芯やかけらを 1 点に縮めて、描く手間を省く
  const inner = step(0.1, attribute('look', 'vec4').y).mul(float(1).sub(step(1e-4, form.x)))
  const world = Fn(() => {
    const q = spin(p.xyz)
        .add(vec3(0, attribute('look', 'vec4').z.mul(t.mul(float(1).sub(t)).mul(4)), 0))
        .mul(at.w)
        .toVar(),
      high = clamp(p.y.mul(0.55), 0, 1.2),
      // 開いた葉やかけらは、畝の形に沿わせる。畝の上は幅 32 cm が平らで、そこから 20 cm の間に 17 cm 下がる
      lie = min(form.x, 1),
      drop = clamp(abs(q.z).sub(0.16).div(0.2), 0, 1).mul(-0.17).mul(turn.w)
    q.y.addAssign(q.x.mul(form.w).add(drop).mul(lie))
    q.x.addAssign(form.y.mul(high))
    q.z.addAssign(form.z.mul(high))
    return q.mul(float(1).sub(inner)).add(at.xyz)
  })()
  return { world, normal: spin(n.xyz), sky: p.w }
}

/** 葉脈の絵。キャベツと、ちぎれた葉で使い回す。 */
export function veinTexture(): THREE.DataTexture {
  const t = drawLater(new THREE.DataTexture(new Uint8Array(VEINS * VEINS * 4), VEINS, VEINS), veins)
  t.minFilter = THREE.LinearMipmapLinearFilter
  t.magFilter = THREE.LinearFilter
  t.wrapS = t.wrapT = THREE.MirroredRepeatWrapping
  t.generateMipmaps = true
  t.anisotropy = 8
  t.needsUpdate = true
  return t
}

/** キャベツの質感。 */
function leafMaterial(S: Shading, shape: Morph, map: THREE.Texture, soil: THREE.Texture): THREE.MeshBasicNodeMaterial {
  const { world, normal, sky } = posed(shape),
    m = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide }),
    look = varying(attribute('look', 'vec4')),
    seed = varying(turn.z),
    crushed = varying(form.x),
    n0 = normalize(varying(normal)).mul(faceDirection).toVar(),
    q = S.uv0,
    v = texture(map, q).bias(-0.4).toVar(),
    green = look.x,
    cut = step(0.5, look.y),
    earth = step(1.5, look.y),
    blot = S.noise(q.mul(1.7).add(look.w.mul(3.7)).add(seed)).toVar()
  m.name = 'cabbage'
  // 外葉は青みの濃い緑、玉は明るい黄緑、芯は白に近い
  const heart = vec3(0.7, 0.68, 0.32),
    head = vec3(0.36, 0.5, 0.135),
    outer = vec3(0.105, 0.19, 0.05),
    tone = mix(float(0.82), float(1.18), fract(look.w.mul(7.1).add(seed))),
    blade = mix(mix(heart, head, clamp(green.div(0.42), 0, 1)), outer, clamp(green.sub(0.42).div(0.5), 0, 1))
      .mul(tone)
      .mul(v.y.mul(0.34).add(0.78))
      .mul(blot.x.mul(0.4).add(0.8)),
    // 葉の表の、白い粉をふいたようなろう
    waxy = mix(blade, vec3(0.34, 0.415, 0.29), green.mul(blot.y.mul(0.5).add(0.05)).mul(0.5)),
    rib = mix(vec3(0.76, 0.78, 0.5), vec3(0.42, 0.53, 0.25), green),
    // 付け根へ近づくほど白い
    foot = smoothstep(0.42, 0, q.y)
      .mul(float(1).sub(green.mul(0.55)))
      .mul(0.75),
    leaf = mix(mix(waxy, rib, v.x.mul(0.82)), vec3(0.7, 0.72, 0.52), foot)
  // つぶれた葉は、汁でぬれて色が沈む
  const bruise = clamp(crushed.sub(1), 0, 1)
    .mul(smoothstep(0.45, 0.75, blot.w))
    .mul(0.36)
  m.positionNode = S.place(world)
  m.colorNode = Fn(() => {
    const albedo = leaf.toVar(),
      slit = float(1).toVar(),
      // 分かれ道の中では画素どうしの差が取れないので、先に求めておく
      across = dFdx(q).toVar(),
      upward = dFdy(q).toVar()
    If(earth.greaterThan(0.5), () => {
      // 土は、畑の土（materials.py の leafsoil）と同じ絵を、同じ番地と色で貼る
      albedo.assign(
        texture(soil, positionWorld.xz.mul(vec2(1, -1)).div(1.8))
          .level(1)
          .rgb.mul(vec3(0.92, 0.78, 0.6)),
      )
    }).ElseIf(cut.greaterThan(0.5), () => {
      // 切り口: 白っぽい地に、薄い葉の重なりが細い線で同心に詰まる。芯は太くて白く、すき間の影は所々だけ
      const fine = S.noise(q.mul(11).add(seed)).grad(across.mul(11), upward.mul(11)).toVar(),
        depth = q.x
          .mul(24)
          .add(sin(q.y.mul(7).add(look.w.mul(20))).mul(0.3))
          .add(blot.z.mul(0.7))
          .add(fine.z.mul(0.3)),
        gap = fract(depth).toVar(),
        // 線が画素より細かくなる遠さでは、消してならす
        line = float(1)
          .sub(smoothstep(0, 0.16, gap).mul(smoothstep(1, 0.88, gap)))
          .mul(smoothstep(0.8, 0.3, abs(across.x).add(abs(upward.x)).mul(24)))
          .toVar(),
        // 外の葉ほど、わずかに緑を帯びる
        pale = mix(vec3(0.84, 0.82, 0.54), vec3(0.62, 0.71, 0.32), smoothstep(0.35, 1, q.x)),
        stalk = float(0.34).sub(q.y.mul(0.5)),
        core = smoothstep(stalk, stalk.sub(0.07), q.x).toVar()
      albedo.assign(mix(mix(pale, vec3(0.47, 0.57, 0.18), line.mul(0.8)), vec3(0.88, 0.87, 0.72), core).mul(fine.x.mul(0.16).add(0.9)))
      slit.assign(
        float(1).sub(
          line
            .mul(smoothstep(0.6, 0.8, blot.w))
            .mul(float(1).sub(core))
            .mul(0.55),
        ),
      )
    })
    albedo.mulAssign(float(1).sub(bruise.mul(float(1).sub(earth))))
    return S.shade({
      albedo,
      rough: mix(mix(mix(float(0.46), float(0.6), green), float(0.4), max(cut, bruise)).add(blot.z.sub(0.5).mul(0.1)), float(0.95), earth),
      normal: S.bump(n0, q, vec2(v.z, v.w), float(0.95).mul(float(1).sub(cut))),
      geo: n0,
      ao: varying(sky).mul(mix(slit, float(1), earth)),
      translucency: albedo
        .mul(vec3(1.0, 1.2, 0.45))
        .mul(float(0.62).sub(cut.mul(0.55)))
        .mul(float(1).sub(earth)),
      bias: 1.6,
    })
  })()
  return m
}

/** キャベツを描く。つぶれ方は頂点の計算だけで変わるので、何個つぶしても描く手間は同じ。 */
export class Greens {
  readonly group = new THREE.Group()
  /** 近い順の、細かい形・中くらいの形・軽い形。 */
  private readonly steps: [until: number, batch: Batch][]
  private readonly cast: Batch
  private readonly sphere = new THREE.Sphere()
  /** つぶれている途中で、影を描き直す必要がある株。 */
  private readonly moving = new Set<Cabbage>()
  /** 見える株の並びが変わったときだけ、描画の側へ送る。 */
  private last = ''

  constructor(
    private readonly town: Town,
    private readonly list: Cabbage[],
    map: THREE.Texture,
    soil: THREE.Texture,
  ) {
    const S = town.shading,
      [fine, middle, light] = [1, 0.42, 0.26].map((detail) => cabbage(7, detail))
    this.steps = [
      [NEAR, new Batch(fine, leafMaterial(S, fine, map, soil), list.length)],
      [MIDDLE, new Batch(middle, leafMaterial(S, middle, map, soil), list.length)],
      [END, new Batch(light, leafMaterial(S, light, map, soil), list.length)],
    ]
    this.cast = new Batch(light, depthMaterial(null, posed(light).world), list.length)
    this.group.add(...this.steps.map(([, b]) => b.mesh))
    // 畑は、はじめの場所からは見えない
    for (const o of this.group.children) o.userData.later = true
    town.shadow.addSet({
      select: (test) => this.cast.show(list.filter((c) => test(c.pos.x, c.pos.y + c.size, c.pos.z, c.size * 2.6))),
    })
    town.shadow.scene.add(this.cast.mesh)
  }

  /** 見える株だけを選ぶ。 */
  update(frustum: THREE.Frustum, eye: THREE.Vector3): void {
    const shown: Cabbage[][] = this.steps.map(() => [])
    const far = new Map<Cabbage, number>()
    let sign = ''
    for (const [i, c] of this.list.entries()) {
      // つぶれていく間は毎コマ、揺れは止まったときに、影を描き直す
      if (!c.still) this.moving.add(c)
      if (c.still ? this.moving.delete(c) : c.shown !== c.stage) this.town.shadow.refresh(c.pos, c.size * 3)
      this.sphere.center.copy(c.pos)
      this.sphere.radius = c.size * 2.8
      const d = c.pos.distanceTo(eye)
      if (d > END || !this.town.sees(c.pos) || !frustum.intersectsSphere(this.sphere)) continue
      const k = this.steps.findIndex(([until]) => d <= until)
      shown[k].push(c)
      far.set(c, d)
      sign += `${i}/${k}/${c.still ? c.shown : performance.now()} `
    }
    if (sign === this.last) return
    this.last = sign
    // 手前の株から描き、隠れる所の色の計算を省く
    this.steps.forEach(([, b], k) => b.show(shown[k].sort((a, b) => far.get(a)! - far.get(b)!)))
  }
}
