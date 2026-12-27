import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { clamp as clampNumber } from '../core/math'
import { toFloat, type Assets, type LightInfo, type MatDef, type WorldInfo } from './assets'
import { Herd, herdNormal, herdPosition, herdSeed, type Placed } from './herd'
import { noiseTexture } from './noise'
import { openProbes } from './probes'
import type { Raised } from './raise'
import { BRIGHTEST, HIGH, WIDE } from './reflection'
import { rounded } from './rounded'
import { Shading, type LightData, type N } from './shading'
import { Sight } from './sight'
import { SunShadow, depthMaterial } from './shadowmap'
import { still } from './still'
import { tileGeometry } from './tiles'
import { grassGeometry, mossGeometry, turfGeometry } from './grass'
import { traits } from './traits'

const {
  Fn,
  abs,
  attribute,
  cameraPosition,
  clamp,
  cos,
  dot,
  faceDirection,
  float,
  fract,
  ivec2,
  length,
  max,
  mix,
  normalWorldGeometry,
  normalize,
  positionGeometry,
  positionLocal,
  positionWorld,
  pow,
  reflect,
  sin,
  smoothstep,
  sub,
  texture,
  textureLoad,
  varying,
  vec2,
  vec3,
  vec4,
} = TSL as unknown as Record<string, N>

/** 焼いた光を CPU 側で読む（瞳孔の調節に使う）。 */
export class ProbeReader {
  constructor(
    private readonly data: Uint16Array,
    private readonly info: LightInfo['probe'],
  ) {}
  /** その場所の、空と照り返しの平均の明るさ。 */
  at(p: THREE.Vector3): number {
    const { o, d, n } = this.info
    const i = [0, 1, 2].map((k) => clampNumber(Math.round((p.getComponent(k) - o[k]) / d), 0, n[k] - 1))
    return THREE.DataUtils.fromHalfFloat(this.data[(n[0] * n[1] * n[2] + i[2] * n[0] * n[1] + i[1] * n[0] + i[0]) * 4])
  }
}

/** 視野と距離で出し入れする描画の単位。near〜far（m）のあいだだけ、区画 a か b が見えるときに描く。ref は距離を測る箱（近い形と遠い形を、同じ瞬間に入れ替えるため）。 */
interface Cell {
  mesh: THREE.Object3D
  box: THREE.Box3
  near?: number
  far: number
  thin?: (d: number) => void
  a: number
  b: number
  ref?: THREE.Box3
}
/** 1 種類の小物。軽い形に替える遠さが Infinity の物は、近くの形だけで描く。 */
interface Kind {
  list: Placed[]
  /** 1 つごとの、まん中の x・y・z と半径、描く遠さ、軽い形に替える遠さ。 */
  spot: Float32Array
  cell: Int16Array
  tall: Uint8Array
  near: Herd
  far: Herd | null
  last: Herd | null
  gone: number
}
export interface Town {
  scene: THREE.Scene
  shading: Shading
  info: WorldInfo
  probes: ProbeReader
  /** 当たり判定の三角形。 */
  collider: Raised['collider']
  shadow: SunShadow
  /** 小物を 1 個だけ、町の絵と影から外す（on が false なら戻す）。代わりの動く物は src/play が描く。 */
  hide: (prop: Placed, on: boolean) => void
  /** 町とは別に書き出した、動かせる物の形（自転車など）。頂点の色は、色の平方根 3 つと粗さ。uv は、金属かどうかと、塗り替える所か。 */
  spare: Map<string, THREE.BufferGeometry>
  /** その場所の物が、いまカメラから見えることがあるか。塀や家にすっかり隠れる区画なら false（1 コマ前の位置で答える）。 */
  sees: (p: THREE.Vector3) => boolean
  /** 町を描く前に、別の絵を描いておく処理（足あとを書き込む絵など）。毎回呼ばれるので、要らないときは何もせずに戻る。 */
  early: ((r: THREE.WebGPURenderer) => void)[]
  /** 町を描く直前に毎回呼ぶ。見える物を選び直し、猫のまわりの影を描き足す。 */
  before: (r: THREE.WebGPURenderer, cam: THREE.PerspectiveCamera) => void
  /** cam から見える町の物だけを、描く物として選ぶ。before の中でも呼ぶ。 */
  choose: (cam: THREE.PerspectiveCamera) => void
}

function probeTextures(
  data: Uint16Array<ArrayBuffer>,
  n: [number, number, number],
): [THREE.Data3DTexture, THREE.Data3DTexture, THREE.Data3DTexture] {
  const size = n[0] * n[1] * n[2] * 4
  const make = (k: number) => {
    const t = new THREE.Data3DTexture(data.subarray(k * size, (k + 1) * size), n[0], n[1], n[2])
    t.format = THREE.RGBAFormat
    t.type = THREE.HalfFloatType
    t.minFilter = t.magFilter = THREE.LinearFilter
    t.wrapS = t.wrapT = t.wrapR = THREE.ClampToEdgeWrapping
    t.needsUpdate = true
    return t
  }
  return [make(0), make(1), make(2)]
}

export async function loadTown(assets: Assets, renderer: THREE.WebGPURenderer): Promise<Town> {
  const lightInfo = assets.json<LightInfo>('world/light.json')
  const [info, light, built, probes, env, vis, lm, skyTex, shapes] = await Promise.all([
    assets.json<WorldInfo>('world/world.json.gz'),
    lightInfo,
    assets.town('world/town.bin.gz'),
    // 町の残りを落としている間に、ほどいておく
    Promise.all([assets.bin('world/probe.bin.gz'), lightInfo]).then(([b, { probe }]) => openProbes(new Uint8Array(b), probe.n)),
    assets.aside('reflection', 'world/sky.webp'),
    assets.bin('world/vis.bin.gz'),
    assets.baked('world/lm.avif'),
    assets.image('world/sky.webp', THREE.RepeatWrapping),
    assets.props(),
  ])
  const sun = new THREE.Vector3(...info.sun.dir).normalize()
  const envTex = new THREE.DataTexture(env, WIDE, HIGH, THREE.RGBAFormat, THREE.HalfFloatType)
  envTex.mapping = THREE.EquirectangularReflectionMapping
  envTex.minFilter = envTex.magFilter = THREE.LinearFilter
  envTex.wrapS = THREE.RepeatWrapping
  envTex.needsUpdate = true
  const L0 = info.limit,
    shadow = new SunShadow(sun, new THREE.Box3(new THREE.Vector3(L0.x0 - 8, -0.2, L0.z0 - 6), new THREE.Vector3(L0.x1 + 8, 12, L0.z1 + 6)))
  const data: LightData = {
    lightmap: lm,
    lmScale: light.lmScale,
    probe: probeTextures(probes, light.probe.n),
    probeOrigin: new THREE.Vector3(...light.probe.o),
    probeStep: light.probe.d,
    probeSize: new THREE.Vector3(...light.probe.n),
    env: envTex,
    noise: noiseTexture(),
    sunDir: sun,
    sunE: new THREE.Vector3(...info.sun.E),
    skyUp: new THREE.Vector3(...light.sky),
  }
  const S = new Shading(data, shadow)
  const scene = new THREE.Scene(),
    plain = depthMaterial(null, null)
  scene.matrixAutoUpdate = false // true だと、町の 1,900 個ほどの動かない物の行列まで、three.js が毎フレーム掛け直す
  // 色見本。頂点の番号（色の α）から、色・むら・粗さ・金属・模様の実寸・凹凸を引く
  const palN = info.palette.length,
    palTex = new THREE.DataTexture(
      new Float32Array([0, 1, 2, 3].flatMap((k) => info.palette.flatMap((q) => q.slice(k * 4, k * 4 + 4)))),
      palN,
      4,
      THREE.RGBAFormat,
      THREE.FloatType,
    )
  palTex.minFilter = palTex.magFilter = THREE.NearestFilter
  palTex.needsUpdate = true
  const palette = (i: N) => [0, 1, 2, 3].map((k) => textureLoad(palTex, ivec2(i, k))) as [N, N, N, N] // 画素の側で引く。頂点から渡す値を増やさない
  const cells: Cell[] = [],
    sight = new Sight(new Uint8Array(vis), info.limit, info.cells)

  // ---------------------------------------------------------------- 建物
  const surface = async (name: string, d: MatDef, lit: boolean): Promise<THREE.MeshBasicNodeMaterial> => {
    const m = still(new THREE.MeshBasicNodeMaterial())
    m.name = name
    const n0 = normalize(normalWorldGeometry),
      tint = S.tint,
      uvm = S.uv0
    const uv1 = lit ? S.uv1 : undefined
    const [pc, pr, pn] = palette((TSL as N).int(tint.w.mul(255).add(0.5)))
    const vary = tint.x.mul(2).sub(1).mul(pc.w).add(1),
      colour = pc.xyz.mul(vary)
    if (d.kind === 'emit') {
      // 灯り。店の蛍光灯など
      m.colorNode = S.haze(colour.mul(0.45), positionWorld)
      return m
    }
    if (d.kind === 'glass') {
      m.colorNode = Fn(() => {
        // ガラス: 斜めほど空や向かいの家を強く映す。わずかな波打ちで板ガラスらしくする
        const p = positionWorld,
          w = S.noise(p.xy.add(p.zz).mul(0.35)).xy.sub(0.5).mul(0.035)
        const wavy = n0.add(vec3(w.x, w.y, w.x.negate())),
          // 水には、はたかれた所から輪が広がる
          n = normalize(name === 'water' ? wavy.add(S.waves(p, 95, 0.32, 1.9).mul(0.55)) : wavy),
          v = normalize(cameraPosition.sub(p)),
          r = reflect(v.negate(), n)
        const f = pow(float(1).sub(clamp(abs(dot(n, v)), 0, 1)), 4)
          .mul(0.9)
          .add(0.09)
        const roof = smoothstep(
          0.1,
          0.34,
          r.y.add(
            S.noise(vec2(r.x.mul(0.9), r.z.mul(0.9)))
              .x.sub(0.5)
              .mul(0.3),
          ),
        )
        const wall = S.probe(p.add(r.mul(1.2)), r.negate()).mul(0.42)
        const sky = (TSL as N).pmremTexture(envTex, r, float(0.03))
        const c = mix(wall, sky, roof)
        return name === 'glass' ? vec4(S.haze(c, p).mul(f), f) : vec4(S.haze(c.mul(f.add(0.12)).add(vec3(0.012)), p), 1)
      })()
      if (name === 'glass') {
        m.transparent = true
        m.premultipliedAlpha = true
        m.blending = THREE.CustomBlending
        m.blendSrc = THREE.OneFactor
        m.blendDst = THREE.OneMinusSrcAlphaFactor
        m.depthWrite = false
      }
      return m
    }
    const { grain, behindGlass } = traits(name, d)
    let albedo: N,
      rough: N,
      normal: N = n0,
      ao: N = tint.y
    if (d.tex) {
      const [c, nm] = await Promise.all([assets.color(d.tex), assets.relief(d.tex)])
      const q = uvm.div(pr.w),
        t = texture(c, q).bias(-0.6).toVar(),
        b = S.relief(nm, q, -0.6).toVar()
      albedo = t.rgb.mul(colour)
      let dent = b.xy
      if (grain) {
        const near = S.grain(uvm, ...grain).toVar()
        albedo = albedo.mul(near.x)
        dent = b.xy.add(near.yz)
      }
      if (name === 'asphalt') albedo = mix(albedo, vec3(0.085, 0.086, 0.088).mul(vary), 0.38)
      if (name === 'grassground') albedo = mix(albedo, vec3(0.055, 0.075, 0.022), 0.45)
      rough = clamp(t.a.mul(pr.y).add(pr.x), 0.08, 1)
      normal = S.bump(n0, q, dent, pn.x)
      ao = ao.mul(b.z.mul(0.7).add(0.3))
    } else {
      albedo = colour
      rough = max(pr.x, 0.05).add(S.noise(positionWorld.xz.add(positionWorld.yy).mul(0.9)).x.sub(0.5).mul(0.12))
    }
    // 大きなむらと汚れ。同じ模様の繰り返しを目立たなくする
    if (d.grime === 'wall' || d.grime === 'ground') {
      const big = S.noise(uvm.mul(0.137).add(tint.x)),
        mid = S.noise(uvm.mul(0.61))
      const y = positionWorld.y
      albedo = albedo.mul(big.x.mul(0.34).add(0.83)).mul(mid.y.mul(0.16).add(0.92))
      if (d.grime === 'wall') {
        const low = smoothstep(0.75, 0.0, y.add(big.y.sub(0.5).mul(0.6))),
          streak = S.noise(vec2(uvm.x.mul(1.7), uvm.y.mul(0.06))).z
        albedo = mix(albedo, albedo.mul(vec3(0.6, 0.6, 0.52)), low.mul(0.75)).mul(float(1).sub(smoothstep(0.55, 0.9, streak).mul(0.2)))
        albedo = mix(
          albedo,
          vec3(0.075, 0.095, 0.035),
          smoothstep(0.5, 0.82, mid.z.add(low.mul(0.22)))
            .mul(low)
            .mul(0.6),
        )
      } else if (name !== 'asphalt')
        albedo = mix(albedo, vec3(0.06, 0.075, 0.03), smoothstep(0.62, 0.9, big.z.mul(0.6).add(mid.x.mul(0.45))).mul(0.55))
      else rough = rough.sub(smoothstep(0.55, 0.8, big.w).mul(0.12))
    }
    if (name === 'soil') {
      // 庭土: 踏まれない所から苔がのっていく
      const [mc, mn] = await Promise.all([assets.color('moss'), assets.color('grass')]),
        q = positionWorld.xz,
        a = S.noise(q.mul(0.071)).x,
        b = S.noise(q.mul(0.43)).y,
        f = S.noise(q.mul(2.7)).z
      const k = smoothstep(0.53, 0.72, a.mul(0.62).add(b.mul(0.3)).add(f.mul(0.14))),
        green = texture(mc, q.div(0.9))
          .rgb.mul(vec3(0.6, 0.56, 0.44))
          .mul(0.55)
          .add(
            texture(mn, q.div(0.7))
              .rgb.mul(vec3(0.42, 0.55, 0.25))
              .mul(0.45),
          )
      albedo = mix(albedo.mul(vec3(0.82, 0.8, 0.8)), green, k.mul(0.8))
      rough = mix(rough, float(0.95), k)
    }
    if (d.kind === 'cloth') {
      const sway = tint.z
      m.side = THREE.FrontSide
      m.positionNode = S.offset(S.sway(positionLocal, sway.mul(sway).mul(0.09), 0.9, sway.mul(sway).mul(0.24)))
      const weave = d.tex
        ? float(1)
        : sin(uvm.x.mul(900))
            .mul(sin(uvm.y.mul(900)))
            .mul(0.03)
            .add(1)
      m.colorNode = S.shade({
        albedo: albedo.mul(weave),
        rough,
        normal,
        geo: n0,
        translucency: albedo.mul(0.55),
        bias: 2.5,
        sunAt: varying(positionGeometry),
      })
      return m
    }
    if (name === 'shoji') {
      // 障子紙は、部屋の側からも光を通す。破れ目からは暗い部屋が見え、縁は毛羽立って白い
      const torn = S.tear(positionWorld, n0).toVar()
      albedo = mix(albedo.mul(1.5).mul(torn.y.mul(0.22).add(1)), vec3(0.012, 0.01, 0.008), torn.x)
    }
    // はたくと波打つ
    if (name === 'shutter') {
      const w = S.waves(positionWorld, 30, 2.6, 1.1, vec3(0.16, 1, 0.16)).toVar()
      normal = normalize(normal.add(w.mul(0.5)))
      ao = ao.mul(w.y.mul(0.3).add(1))
    }
    if (d.kind === 'curtain') {
      const f = sin(uvm.x.mul(58).add(sin(uvm.x.mul(17)).mul(1.4)))
        .mul(0.5)
        .add(0.5)
      albedo = albedo.mul(f.mul(0.5).add(0.5))
    }
    m.colorNode = S.shade({ albedo, rough, metal: pr.z, normal, geo: n0, ao, uv1, lift: behindGlass ? 0.75 : undefined })
    return m
  }
  // 遠くの形。材質の画像は貼らず、平均の色だけで描く。区画の中身をまとめて 1 回で描ける（細部と、焼いた光を持つ大きな面）
  const distant = [false, true].map((lit) => {
    const m = still(new THREE.MeshBasicNodeMaterial()),
      n0 = normalize(normalWorldGeometry),
      [pc, , pn, pm] = palette((TSL as N).int(S.tint.w.mul(255).add(0.5)))
    m.name = 'distant'
    m.colorNode = S.shade({
      albedo: pn.yzw.mul(S.tint.x.mul(2).sub(1).mul(pc.w).add(1)),
      rough: max(pm.x, 0.2),
      normal: n0,
      geo: n0,
      ao: S.tint.y,
      uv1: lit ? S.uv1 : undefined,
    })
    return m
  })
  const mats = new Map<string, Promise<THREE.MeshBasicNodeMaterial>>()
  const jobs: Promise<void>[] = []
  /** 影を落とす面。影の地図では材質の区別がいらないので、区画ごとに 1 つの塊へまとめる。 */
  const lump = new Map<string, { pos: Float32Array[]; idx: Uint32Array[]; n: number; part: string }>()
  /** 遠くで使う塊。区画の中の細部や壁を、平均の色だけの形にまとめる。 */
  const away = new Map<
    string,
    {
      pos: Float32Array[]
      nor: Int8Array[]
      col: Uint8Array[]
      idx: Uint32Array[]
      uv1: Float32Array[]
      n: number
      id: number
      near: number
      far: number
    }
  >()
  /** まとめる物の、区画ごとの箱。壁は -1 から下、細部は 0 から上の番号で引く。 */
  const whole = new Map<number, THREE.Box3>(),
    boxOf = (id: number) => {
      let b = whole.get(id)
      if (!b) whole.set(id, (b = new THREE.Box3()))
      return b
    }
  /** 細部と壁を、まとめた形に替える距離（m）。 */
  const AWAY = 9,
    WALL_AWAY = 38
  /** 揺れる布。軒先の小さな布が区画の上下で半端に分かれないよう、つないで 1 回で描く。 */
  const cloths = new Map<
    string,
    { skin: Promise<THREE.Material>; parts: THREE.BufferGeometry[]; box: THREE.Box3; far: number; a: number; b: number }
  >()
  for (const o of built.patches) {
    const [mat, , part, cell] = o.name.split('|')
    const [base, lod] = part.split('+')
    const g = o.geometry as THREE.BufferGeometry,
      wall = 'uv1' in g.attributes,
      def = info.groups[mat],
      { casts, merges, reach, behindGlass } = traits(mat, def)
    const lit = wall && !behindGlass,
      key = `${mat}|${lit}`
    let p = mats.get(key)
    if (!p) mats.set(key, (p = surface(mat, def, lit)))
    const box = new THREE.Box3().setFromBufferAttribute(g.getAttribute('position') as THREE.BufferAttribute).applyMatrix4(o.matrixWorld)
    const world3 = (): Float32Array => {
      // 量子化された座標は、拡大と平行移動だけで戻る
      const a = g.getAttribute('position'),
        pos = new Float32Array(a.count * 3),
        e = o.matrixWorld.elements
      for (let i = 0; i < a.count; i++) {
        pos[i * 3] = a.getX(i) * e[0] + e[12]
        pos[i * 3 + 1] = a.getY(i) * e[5] + e[13]
        pos[i * 3 + 2] = a.getZ(i) * e[10] + e[14]
      }
      return pos
    }
    const detail = base === 'main' && merges,
      cid = Number(cell),
      at = wall ? cid & ~1 : cid
    const ref = detail ? boxOf(wall ? -1 - at : cid).union(box) : undefined
    const far = lod === '2' ? 14 : detail ? (wall ? WALL_AWAY : AWAY) : reach
    if (lod !== '2' && (detail || casts)) {
      const pos = world3(),
        index = g.index!.array as ArrayLike<number>
      if (detail) {
        const k = `${at}|${wall ? '壁' : (lod ?? '')}`,
          q = away.get(k) ?? {
            pos: [],
            nor: [],
            col: [],
            idx: [],
            uv1: [],
            n: 0,
            id: at,
            near: wall ? WALL_AWAY : AWAY,
            far: lod ? 25 : Infinity,
          }
        const nn = g.getAttribute('normal'),
          cc = g.getAttribute('color'),
          c = nn.count,
          nor = new Int8Array(c * 4),
          col = new Uint8Array(c * 4)
        for (let i = 0; i < c; i++) {
          nor[i * 4] = nn.getX(i) * 127
          nor[i * 4 + 1] = nn.getY(i) * 127
          nor[i * 4 + 2] = nn.getZ(i) * 127
          col[i * 4] = cc.getX(i) * 255 + 0.5
          col[i * 4 + 1] = cc.getY(i) * 255 + 0.5
          col[i * 4 + 2] = cc.getZ(i) * 255 + 0.5
          col[i * 4 + 3] = cc.getW(i) * 255 + 0.5
        }
        if (wall) {
          const t = g.getAttribute('uv1'),
            u = new Float32Array(c * 2)
          for (let i = 0; i < c; i++) {
            u[i * 2] = t.getX(i)
            u[i * 2 + 1] = t.getY(i)
          }
          q.uv1.push(u)
        }
        q.pos.push(pos)
        q.nor.push(nor)
        q.col.push(col)
        q.idx.push(Uint32Array.from(index, (v) => v + q.n))
        q.n += c
        away.set(k, q)
      }
      if (casts) {
        const id = `${base === 'main' ? cid & ~1 : cid}`,
          q = lump.get(id) ?? { pos: [], idx: [], n: 0, part: base }
        q.pos.push(pos)
        q.idx.push(Uint32Array.from(index, (v) => v + q.n))
        q.n += pos.length / 3
        lump.set(id, q)
      }
    }
    if (def.kind === 'cloth') {
      const a = base === 'main' ? cid & ~1 : cid,
        id = `${key}|${part}|${a}`,
        q = cloths.get(id) ?? { skin: p, parts: [], box: new THREE.Box3(), far, a, b: base === 'main' ? a + 1 : a }
      // 揺れの計算のため、頂点を世界の座標（メートル）に直しておく
      q.parts.push(toFloat(g).applyMatrix4(o.matrixWorld))
      q.box.union(box)
      cloths.set(id, q)
      continue
    }
    jobs.push(
      p.then((m) => {
        const q = new THREE.Mesh(g, m)
        q.name = o.name
        q.matrixAutoUpdate = false
        q.frustumCulled = false
        q.matrix.copy(o.matrixWorld)
        q.matrixWorld.copy(o.matrixWorld)
        scene.add(q)
        cells.push({ mesh: q, box, far, a: cid, b: base === 'main' && wall ? cid ^ 1 : cid, ref })
      }),
    )
  }
  for (const { skin, parts, box, far, a, b } of cloths.values())
    jobs.push(
      skin.then((m) => {
        const mesh = new THREE.Mesh(parts.length > 1 ? mergeGeometries(parts) : parts[0], m)
        mesh.name = 'cloth'
        mesh.matrixAutoUpdate = mesh.frustumCulled = false
        scene.add(mesh)
        cells.push({ mesh, box, far, a, b })
      }),
    )
  const join = <T extends Float32Array | Int8Array | Uint8Array | Uint32Array>(list: T[], out: T): T => {
    let k = 0
    for (const v of list) {
      out.set(v as never, k)
      k += v.length
    }
    return out
  }
  for (const q of away.values()) {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(join(q.pos, new Float32Array(q.n * 3)), 3))
    g.setAttribute('normal', new THREE.BufferAttribute(join(q.nor, new Int8Array(q.n * 4)), 4, true))
    g.setAttribute('color', new THREE.BufferAttribute(join(q.col, new Uint8Array(q.n * 4)), 4, true))
    g.setIndex(new THREE.BufferAttribute(join(q.idx, new Uint32Array(q.idx.reduce((k, v) => k + v.length, 0))), 1))
    g.computeBoundingBox()
    if (q.uv1.length) g.setAttribute('uv1', new THREE.BufferAttribute(join(q.uv1, new Float32Array(q.n * 2)), 2))
    const mesh = new THREE.Mesh(g, distant[q.uv1.length ? 1 : 0])
    mesh.name = 'distant'
    mesh.frustumCulled = mesh.matrixAutoUpdate = false
    scene.add(mesh)
    cells.push({
      mesh,
      box: g.boundingBox!,
      near: q.near,
      far: q.far,
      a: q.id,
      b: q.uv1.length ? q.id + 1 : q.id,
      ref: boxOf(q.uv1.length ? -1 - q.id : q.id),
    })
  }
  for (const q of lump.values()) {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(join(q.pos, new Float32Array(q.n * 3)), 3))
    g.setIndex(new THREE.BufferAttribute(join(q.idx, new Uint32Array(q.idx.reduce((k, v) => k + v.length, 0))), 1))
    g.computeBoundingBox()
    shadow.add(new THREE.Mesh(g, plain), g.boundingBox!, q.part === 'far')
  }
  // つなぎ終えた断片（約 47 MB）を手放す。この関数の変数は、毎フレーム呼ばれる before が持ち続けるので、自然には消えない
  away.clear()
  lump.clear()

  // ---------------------------------------------------------------- 瓦
  jobs.push(
    (async () => {
      const [kc, kn] = await Promise.all([assets.color('concrete'), assets.relief('concrete')]),
        [km, knor] = info.kawara,
        aspect = (lm.image as { width: number; height: number }).width / (lm.image as { width: number; height: number }).height
      const src = built.tiles,
        m = still(new THREE.MeshBasicNodeMaterial()),
        M = new THREE.Matrix4(),
        A = new THREE.Vector3(),
        X = new THREE.Vector3(),
        Y = new THREE.Vector3(),
        Z = new THREE.Vector3(),
        P = new THREE.Vector3(),
        R = new THREE.Matrix4(),
        T = new THREE.Matrix4()
      let seed = 9
      const rnd = () => {
        seed = (seed * 16807) % 2147483647
        return seed / 2147483647 - 0.5
      }
      // 区画ごとに分ける。見えない区画は描かず、遠い区画は軽い形にする
      const bins = new Map<number, { m: number[]; at: number[]; box: THREE.Box3 }>()
      for (let i = 0; i < info.tiles; i++) {
        const u = src[i * 3],
          s = src[i * 3 + 1],
          q = info.slopes[src[i * 3 + 2]]
        X.fromArray(q.eu)
        Y.fromArray(q.es)
        Z.fromArray(q.n)
        A.fromArray(q.A)
        P.copy(A)
          .addScaledVector(X, u + rnd() * 0.004)
          .addScaledVector(Y, s + rnd() * 0.007)
          .addScaledVector(Z, rnd() * 0.003)
        M.makeBasis(X, Y, Z).setPosition(P)
        R.makeRotationX(rnd() * 0.022).multiply(T.makeRotationZ(rnd() * 0.012))
        M.multiply(R).scale(new THREE.Vector3(q.du, 1, 1))
        const k = sight.cell(P.x, P.z),
          b = bins.get(k) ?? { m: [], at: [], box: new THREE.Box3() }
        b.m.push(...M.elements)
        b.at.push(q.lm[0] + u * q.lm[2], q.lm[1] + s * q.lm[3], q.c + Math.min(rnd() + 0.5, 0.999), q.lm[2])
        b.box.expandByPoint(P)
        bins.set(k, b)
      }
      const ia = varying(attribute('iTile', 'vec4')),
        local = varying(positionLocal),
        [pc, pr] = palette((TSL as N).int(ia.z)),
        tone = fract(ia.z)
      m.name = 'tiles'
      const n0 = normalize(normalWorldGeometry),
        ab = varying(attribute('ab', 'vec2')),
        uvm = vec2(ab.x.mul(0.27), ab.y)
          .add(vec2(fract(tone.mul(37.1)).mul(3), fract(tone.mul(91.7)).mul(3)))
          .div(km)
      const t = texture(kc, uvm).bias(-0.5),
        b = S.relief(kn, uvm, -0.5),
        big = S.noise(local.xz.mul(0.11)),
        mid = S.noise(local.xz.mul(0.9))
      const uv1 = vec2(ia.x.add(ab.x.mul(0.27).mul(ia.w)), float(1).sub(ia.y.add(ab.y.mul(ia.w).mul(aspect))))
      let albedo: N = t.rgb.mul(pc.xyz).mul(tone.mul(0.62).add(0.7)).mul(big.x.mul(0.5).add(0.75))
      const moss = smoothstep(0.66, 0.92, mid.y.mul(0.55).add(big.z.mul(0.55))).mul(smoothstep(0.2, 0.0, ab.y).mul(0.6).add(0.4))
      albedo = mix(albedo, vec3(0.085, 0.092, 0.045), moss.mul(0.55))
      m.colorNode = S.shade({
        albedo,
        rough: clamp(t.a.mul(pr.y).add(pr.x).add(tone.sub(0.5).mul(0.22)).add(moss.mul(0.3)), 0.28, 1),
        normal: S.bump(n0, uvm, b, knor),
        geo: n0,
        ao: varying(attribute('ao', 'float')),
        uv1,
        bias: 1.4,
      })
      const shapes = [tileGeometry(0), tileGeometry(1), tileGeometry(2)]
      for (const [id, q] of bins) {
        const n = q.at.length / 4,
          at = new THREE.InstancedBufferAttribute(new Float32Array(q.at), 4),
          im = new THREE.InstancedBufferAttribute(new Float32Array(q.m), 16)
        q.box.expandByScalar(0.3)
        const make = (g: THREE.BufferGeometry, mat: THREE.Material) => {
          const h = g.clone()
          h.setAttribute('iTile', at)
          const o = new THREE.InstancedMesh(h, mat, 0)
          o.instanceMatrix = im
          o.count = n
          o.frustumCulled = false
          o.matrixAutoUpdate = false
          return o
        }
        const lods = shapes.map((g) => make(g, m))
        lods.forEach((o) => scene.add(o))
        const w = { box: q.box, a: id, b: id + 1 }
        cells.push(
          { mesh: lods[0], far: 1.2, ...w },
          { mesh: lods[1], near: 1.2, far: 15, ...w },
          { mesh: lods[2], near: 15, far: Infinity, ...w },
        )
        shadow.add(make(shapes[1], plain), q.box)
      }
    })(),
  )

  // ---------------------------------------------------------------- 小物
  const shade = new Map<THREE.Material, THREE.Material>()
  const propMat = async (name: string, plant: boolean, height: number): Promise<THREE.MeshBasicNodeMaterial> => {
    const [c, nm] = await Promise.all([assets.color(`p_${name}`), assets.relief(`p_${name}`)])
    const m = still(new THREE.MeshBasicNodeMaterial())
    m.name = `p_${name}`
    const uvm = S.uv0,
      t = texture(c, uvm).bias(-0.7).toVar(),
      b = S.relief(nm, uvm, -0.4).toVar(),
      leafy = (plant && !/trunk|branches/.test(name)) || /leaves/.test(name),
      cut = leafy || (/_02$|bristles|crate_02/.test(name) && !/rusted_01|plant_02$|tree_small/.test(name))
    const seedv = herdSeed
    if (cut) {
      m.side = THREE.DoubleSide
      m.alphaTest = 0.42
    }
    const n0 = cut ? normalize(herdNormal).mul(faceDirection) : normalize(herdNormal)
    const normal = S.bump(n0, uvm, b, leafy ? 0.7 : 1),
      tone = leafy ? mix(vec3(0.86, 0.92, 0.8), vec3(1.16, 1.1, 0.9), seedv) : vec3(seedv.mul(0.2).add(0.9)),
      alb = t.rgb.mul(tone)
    const k = clamp(positionGeometry.y.div(Math.max(height, 0.05)), 0, 1.2)
    m.positionNode = herdPosition(
      leafy
        ? (p) => S.sway(p, k.mul(k).mul(Math.min(0.012 + height * 0.02, 0.05)), 1, k.mul(k).mul(Math.min(height * 0.6, 0.2)))
        : undefined,
    )
    // 葉の茂みに顔を入れても、前が見えるようにする
    const alpha = !leafy ? t.a : /tree/.test(name) ? S.fadeNear(t.a, 0.16, 0.6) : S.fadeNear(t.a, 0.05, 0.16)
    const lit = S.shade({
      albedo: alb,
      rough: leafy ? max(b.z, 0.42) : clamp(b.z, 0.15, 1),
      metal: leafy ? float(0) : b.w,
      normal,
      geo: n0,
      translucency: leafy ? alb.mul(vec3(1.25, 1.5, 0.5)) : undefined,
      bias: leafy ? 2.2 : 1.6,
    })
    m.colorNode = cut ? vec4(lit, alpha) : lit
    shade.set(m, depthMaterial(cut ? texture(c, uvm).a : null, herdPosition()))
    return m
  }
  const pm = new Map<string, Promise<THREE.MeshBasicNodeMaterial>>(),
    kinds: Kind[] = []
  const shapeOf = (name: string, plant: boolean, h: number): Promise<{ geo: THREE.BufferGeometry; mat: THREE.Material }[]> => {
    const parts = shapes.get(name)
    if (!parts) console.warn('小物がありません', name)
    return Promise.all(
      (parts ?? []).map(async ({ mat, geometry }) => {
        const key = `${mat}|${plant}|${plant ? h.toFixed(2) : ''}`
        let p = pm.get(key)
        if (!p) pm.set(key, (p = propMat(mat, plant, h)))
        return { geo: geometry, mat: await p }
      }),
    )
  }
  const placed = new Map<string, Placed[]>()
  info.props.forEach((p) => {
    const a = placed.get(p.n) ?? []
    a.push(p)
    placed.set(p.n, a)
  })
  /** いまは町の絵から外してある小物。 */
  const hidden = new Set<Placed>()
  for (const [name, list] of placed)
    jobs.push(
      (async () => {
        const { plant, h, r, lod } = info.propInfo[name],
          tree = h > 2.5,
          base = name.replace('_l', ''),
          full = await shapeOf(name, plant, h),
          low = lod ? await shapeOf(`${name}_l`, plant, h) : null,
          lastName = base === 'tree' ? 'tree_far' : `${base}_f`,
          least = tree && name !== lastName && info.propInfo[lastName] ? await shapeOf(lastName, plant, h) : null
        if (!full.length) return
        // 果物は、顔を寄せたときだけ、なめらかな形に替える
        const fruit = /^(apple|yuzu|onion|potato)$/.test(name),
          near = new Herd(list, fruit ? full.map((q) => ({ ...q, geo: rounded(q.geo, 2) })) : full, scene, name),
          far = low || fruit ? new Herd(list, low ?? full, scene, `${name}_l`) : null,
          last = least ? new Herd(list, least, scene, lastName) : null,
          cast = new Herd(
            list,
            full.map((q) => ({ geo: q.geo, mat: shade.get(q.mat)! })),
            shadow.scene,
            name,
          )
        // 小さな物ほど近くでしか見せない。大きい物は、離れたら軽い形に替える
        const size = Math.max(h, r),
          swap = far ? (fruit ? 0.9 : tree ? 14 : plant ? 2 + 5 * size : 2.5 + 6.5 * size) : Infinity,
          end = tree ? Infinity : size < 0.12 ? 15 : size < 0.3 ? 24 : size < 0.55 ? 38 : 80
        kinds.push({
          last,
          gone: name.endsWith('_l') ? 18 : 27,
          list,
          cell: Int16Array.from(list, (e) => sight.cell(e.p[0], e.p[2])),
          tall: Uint8Array.from(
            list,
            (e) => (e.p[1] + h * e.s > info.cells.split - 0.3 ? 2 : 0) | (e.p[1] < info.cells.split + 0.3 ? 1 : 0),
          ),
          near,
          far,
          spot: Float32Array.from(
            list.flatMap((e) => [
              e.p[0],
              e.p[1] + (h * e.s) / 2,
              e.p[2],
              Math.hypot(h / 2, r) * e.s,
              end * Math.max(1, e.s),
              far ? swap * e.s : Infinity,
            ]),
          ),
        })
        const ids = new Int32Array(list.length)
        shadow.addSet({
          select: (test) => {
            let n = 0
            list.forEach((e, i) => {
              if (!hidden.has(e) && test(e.p[0], e.p[1] + (h * e.s) / 2, e.p[2], Math.hypot(h / 2, r) * e.s)) ids[n++] = i
            })
            cast.show(ids, n)
          },
        })
      })(),
    )

  // ---------------------------------------------------------------- 草と苔
  jobs.push(
    (async () => {
      const lawn = info.scatter.find((s) => s.kind === 'grass')
      // 葉は区画のなかで順不同に並んでいるので、頭から数を減らすだけで、離れた所の草をまんべんなく間引ける
      const meadow = (geom: THREE.BufferGeometry, m: THREE.Material, near: number, far: number) => {
        const mesh = new THREE.Mesh(geom, m)
        mesh.frustumCulled = false
        geom.computeBoundingBox()
        const box = (geom.userData.box as THREE.Box3 | undefined) ?? geom.boundingBox!.clone(),
          total = geom instanceof THREE.InstancedBufferGeometry ? geom.instanceCount : geom.index!.count
        scene.add(mesh)
        const id = sight.cell((box.min.x + box.max.x) / 2, (box.min.z + box.max.z) / 2)
        cells.push({
          mesh,
          box,
          a: id,
          b: id,
          far: far * 1.6,
          thin: (d) => {
            const f = d < near ? 1 : Math.max(0.08, 1 - (d - near) / (far - near)) ** 1.3
            if (geom instanceof THREE.InstancedBufferGeometry) geom.instanceCount = Math.ceil(total * f)
            else geom.setDrawRange(0, Math.ceil((total * f) / 3) * 3)
          },
        })
      }
      const grass = (geom: THREE.BufferGeometry, tall: number, base: N, tip: N) => {
        const m = still(new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide }))
        const root = attribute('root', 'vec4'),
          k = attribute('k', 'float'),
          kv = varying(k),
          rv = varying(root.w)
        // 猫が通ると左右へ分かれる
        const away = sub(root.xz, S.catPos.xz),
          dist = max(length(away), 0.001),
          push = smoothstep(0.34, 0.04, dist).mul(smoothstep(0.5, 0.1, abs(S.catPos.y.sub(root.y))))
        const bend = S.sway(root.xyz, k.mul(k).mul(tall * 0.42), 1.15, k.mul(k).mul(tall * 0.7))
        // 落ちた布の下では、根もとまで寝る
        const flat = vec3(0, root.y.sub(positionGeometry.y).mul(S.under(root.xyz)), 0)
        m.positionNode = S.offset(bend.add(vec3(away.x.div(dist), -0.55, away.y.div(dist)).mul(push.mul(k).mul(tall * 0.8))).add(flat))
        const n = normalize(mix(normalize(normalWorldGeometry).mul(faceDirection), vec3(0, 1, 0), 0.45)),
          patch = S.noise(varying(root.xz).mul(0.09))
        let alb: N = mix(base, tip, kv).mul(rv.mul(0.55).add(0.72)).mul(patch.x.mul(0.5).add(0.75))
        alb = mix(alb, vec3(0.34, 0.27, 0.12), smoothstep(0.8, 0.97, rv.add(patch.y.sub(0.5).mul(0.4))).mul(0.85))
        m.colorNode = S.shade({
          albedo: alb,
          rough: float(0.52),
          normal: n,
          geo: vec3(0, 1, 0),
          ao: kv.mul(0.72).add(0.28),
          translucency: alb.mul(vec3(1.2, 1.35, 0.55)),
          bias: 2,
        })
        meadow(geom, m, 4, 20)
      }
      if (lawn) {
        for (const g of grassGeometry(lawn, 1)) grass(g, 0.2, vec3(0.04, 0.075, 0.014), vec3(0.12, 0.205, 0.04))
        // 地面を覆う短い草。小さな一区画を、向きを変えて敷きつめる
        const m = still(new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide })),
          ins = attribute('offs', 'vec4'),
          root = attribute('root', 'vec4'),
          k = attribute('k', 'float')
        const cs = cos(ins.z),
          sn = sin(ins.z),
          turn = (v: N) => vec3(v.x.mul(cs).sub(v.z.mul(sn)), v.y, v.x.mul(sn).add(v.z.mul(cs))),
          base = turn(root.xyz).add(vec3(ins.x, 0, ins.y)),
          // 落ちた布の下では、根もとまで寝る
          local = turn(positionGeometry.sub(root.xyz)).mul(vec3(1, ins.w.mul(S.under(base).oneMinus()), 1)),
          w = base.add(local)
        const away = sub(base.xz, S.catPos.xz),
          dist = max(length(away), 0.001),
          push = smoothstep(0.26, 0.03, dist).mul(smoothstep(0.4, 0.1, abs(S.catPos.y.sub(base.y))))
        m.positionNode = S.place(
          w.add(S.sway(base, k.mul(k).mul(0.022), 1.15)).add(vec3(away.x.div(dist), -0.8, away.y.div(dist)).mul(push.mul(k).mul(0.05))),
        )
        const kv = varying(k),
          rv = varying(root.w),
          bx = varying(base.xz),
          n = normalize(mix(normalize(varying(turn(attribute('normal', 'vec3')))).mul(faceDirection), vec3(0, 1, 0), 0.55)),
          patch = S.noise(bx.mul(0.09))
        let alb: N = mix(vec3(0.04, 0.066, 0.014), vec3(0.125, 0.195, 0.042), kv)
          .mul(rv.mul(0.6).add(0.7))
          .mul(patch.x.mul(0.6).add(0.7))
        alb = mix(alb, vec3(0.3, 0.235, 0.105), smoothstep(0.74, 0.96, rv.add(patch.y.sub(0.5).mul(0.6))).mul(0.9))
        m.colorNode = S.shade({
          albedo: alb,
          rough: float(0.55),
          normal: n,
          geo: vec3(0, 1, 0),
          ao: kv.mul(0.7).add(0.3),
          translucency: alb.mul(vec3(1.2, 1.35, 0.55)),
          bias: 2,
        })
        for (const g of turfGeometry(lawn)) meadow(g, m, 1.5, 13)
      }
      for (const garden of info.scatter.filter((s) => s.kind === 'moss'))
        grass(
          mossGeometry(
            garden,
            info.props.filter((p) => p.n.startsWith('fern') || p.n.startsWith('shrub') || p.n.startsWith('rock')).map((p) => p.p),
          ),
          0.05,
          vec3(0.05, 0.075, 0.018),
          vec3(0.14, 0.19, 0.05),
        )
    })(),
  )

  // ---------------------------------------------------------------- 空
  {
    const m = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false })
    const dir = normalize(varying(positionLocal)),
      u = (TSL as N)
        .atan(dir.z, dir.x)
        .div(2 * Math.PI)
        .add(0.5),
      v = float(0.5)
        .sub((TSL as N).asin(clamp(dir.y, -1, 1)).div(Math.PI))
        .mul(2048 / 1040)
    // 経度の継ぎ目で細かさの判定が壊れないよう、段階を固定して読む
    const c = texture(skyTex, vec2(u, clamp(v, 0, 0.997)), 0).rgb,
      sky = c.mul(c).mul(BRIGHTEST),
      sd = dot(dir, S.sunDir)
    const low = smoothstep(0.1, -0.01, dir.y)
    m.colorNode = mix(sky, S.hazeColour(max(sd, 0)), low.mul(0.8))
      .add(vec3(1, 0.93, 0.82).mul(smoothstep(0.99985, 0.99996, sd).mul(900)))
      .add(vec3(1, 0.9, 0.75).mul(pow(max(sd, 0), 900).mul(3)))
    const s = new THREE.Mesh(new THREE.SphereGeometry(400, 48, 32), m)
    s.frustumCulled = false
    s.userData.d = 1e6
    s.name = 'sky'
    s.onBeforeRender = (_r, _s, cam) => {
      s.position.copy(cam.position)
      s.updateMatrixWorld()
    }
    scene.add(s)
  }
  await Promise.all(jobs)
  shadow.bakeStatic(renderer)

  // ---------------------------------------------------------------- 見える物を選ぶ
  const frustum = new THREE.Frustum(),
    PV = new THREE.Matrix4(),
    ball = new THREE.Sphere(),
    // 毎コマ全部を読むので、項目の組をそろえておく。ばらばらだと、読み出しが何倍も遅くなる
    parts = cells.map(({ mesh, box, ref = box, near = -1, far, a, b, thin = null }) => ({ mesh, box, ref, near, far, a, b, thin })),
    /** 部品のある区画（下の段と上の段）と、いま描いているか。 */
    low = Int16Array.from(parts, (c) => c.a),
    high = Int16Array.from(parts, (c) => c.b),
    shown = new Uint8Array(parts.length).fill(1),
    idsN = new Int32Array(info.props.length),
    idsF = new Int32Array(info.props.length),
    idsL = new Int32Array(info.props.length)
  // 手前から順に描き、隠れる所の計算を省く。葉の多い小物は最後に回す
  const order = (a: { object: THREE.Object3D }, b: { object: THREE.Object3D }) =>
    (a.object.userData.d ?? 500) - (b.object.userData.d ?? 500)
  renderer.setOpaqueSort(order as never)
  const early: Town['early'] = []
  const choose: Town['choose'] = (cam) => {
    sight.update(cam.position)
    const { seen } = sight
    frustum.setFromProjectionMatrix(PV.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse), THREE.WebGPUCoordinateSystem)
    for (let i = 0; i < parts.length; i++) {
      const hid = !seen[low[i]] && !seen[high[i]]
      if (hid && !shown[i]) continue
      const c = parts[i],
        d = hid ? Infinity : c.ref.distanceToPoint(cam.position),
        on = d < c.far && d >= c.near && frustum.intersectsBox(c.box)
      shown[i] = on ? 1 : 0
      c.mesh.visible = on
      c.mesh.userData.d = d
      if (on && c.thin) c.thin(d)
    }
    for (const k of kinds) {
      let n = 0,
        f = 0,
        v = 0
      const { spot, cell, tall } = k
      for (let i = 0; i < cell.length; i++) {
        const id = cell[i],
          t = tall[i],
          o = i * 6
        if (!((t & 1 && seen[id]) || (t & 2 && seen[id + 1])) || hidden.has(k.list[i])) continue
        ball.center.set(spot[o], spot[o + 1], spot[o + 2])
        ball.radius = spot[o + 3]
        const d = ball.center.distanceTo(cam.position)
        if (d > spot[o + 4] || !frustum.intersectsSphere(ball)) continue
        if (k.last && d > k.gone) idsL[v++] = i
        else if (d < spot[o + 5]) idsN[n++] = i
        else idsF[f++] = i
      }
      k.near.show(idsN, n)
      k.far?.show(idsF, f)
      k.last?.show(idsL, v)
    }
  }
  const before: Town['before'] = (r, cam) => {
    for (const f of early) f(r)
    shadow.follow(r, cam.position)
    S.cat.draw(r)
    choose(cam)
  }
  const sees = (p: THREE.Vector3) => sight.seen[sight.cell(p.x, p.z) + (p.y > info.cells.split ? 1 : 0)] === 1
  const hide: Town['hide'] = (prop, on) => {
    const { h, r } = info.propInfo[(prop as WorldInfo['props'][number]).n],
      [x, y, z] = prop.p
    if (on) hidden.add(prop)
    else hidden.delete(prop)
    shadow.refresh(new THREE.Vector3(x, y + (h * prop.s) / 2, z), Math.hypot(h / 2, r) * prop.s)
  }
  return {
    scene,
    shading: S,
    info,
    probes: new ProbeReader(probes, light.probe),
    collider: built.collider,
    shadow,
    spare: new Map([['bike', built.bike]]),
    hide,
    sees,
    early,
    choose,
    before,
  }
}
