import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { step as ramp } from '../core/math'
import type { Assets, Relief } from '../render/assets'
import type { N, Shading } from '../render/shading'
import { still } from '../render/still'
import type { Town } from '../render/world'
import { faceAt } from './floor'
import { pack, store, unpack, type Kept } from './keep'
import { pawShape } from './prints'

const {
  Break,
  Fn,
  If,
  Loop,
  abs,
  attribute,
  cameraPosition,
  clamp,
  cos,
  dot,
  float,
  floor,
  length,
  log2,
  max,
  min,
  mix,
  normalWorldGeometry,
  normalize,
  positionGeometry,
  positionWorld,
  select,
  sin,
  smoothstep,
  texture,
  uniform,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} = TSL as unknown as Record<string, N>

interface Wood {
  color: THREE.Texture
  relief: Relief
}
/** 打ちたてのコンクリートの区画。at は床の上のまん中、size は x と z の長さ（m）。 */
export interface SlabDef {
  at: [number, number, number]
  size: [number, number]
}

/** 残しておく足あとの数。超えると、古い物から埋もれて消える。 */
const ROOM = 280,
  /** 消える前に、だんだん浅くなる数。 */
  FADE = 60
/** 足あと 1 つの絵の、半分の大きさ（m）と画素数。猫の足より広いのは、やわらかい所で押し広がるため。 */
const HALF = 0.037,
  SIDE = 192,
  SPREAD = 1.5
/** 高さの絵に書ける範囲（mm）。いちばん深い所と、盛り上がりの上限。 */
const DEEP = 10,
  HIGH = 3,
  SPAN = DEEP + HIGH
/** 高さの絵の、横の画素数。 */
const WIDE = 1536
/** 視線がくぼみのどこに当たるかを探す、刻みの数の上限と、1 刻みで横へ進む長さ（m）。見下ろすほど、少ない刻みで足りる。 */
const STEPS = 14,
  STRIDE = 0.0022
/** まわりの古いコンクリートへ、のろがはみ出す幅（m）。 */
const SMEAR = 0.12
/** 型の木枠の、太さと、床からの高さ（m）。 */
const RAIL = 0.028,
  RISE = 0.024
const KEY = 'roji-neko-cement'

/** やわらかいコンクリートに沈んだ跡（mm、上が正）。壁は切り立ち、押しのけられた分が縁に盛り上がる。 */
function sunk(x: number, y: number): number {
  const [pad, toes] = pawShape(x / SPREAD, y / SPREAD),
    press = (e: number, deep: number) => -deep * ramp(1.08, 0.74, e),
    rim = Math.min(pad, toes)
  return press(pad, 8.8) + press(toes, 8) + 2.3 * ramp(1.0, 1.2, rim) * ramp(2.0, 1.25, rim)
}

/** 足あと 1 つの絵。R は高さ（0 が DEEP だけ沈んだ所、1 が HIGH だけ盛り上がった所）、G は面が荒れた度合い、A は塗り替える度合い。 */
function picture(): THREE.DataTexture {
  const mm = (HALF * 2000) / SIDE,
    d = new Uint8Array(SIDE * SIDE * 4)
  for (let j = 0; j < SIDE; j++)
    for (let i = 0; i < SIDE; i++) {
      const x = (i + 0.5) * mm - HALF * 1000,
        y = (j + 0.5) * mm - HALF * 1000,
        e = Math.min(...pawShape(x / SPREAD, y / SPREAD)),
        k = (j * SIDE + i) * 4
      d[k] = (255 * (sunk(x, y) + DEEP)) / SPAN
      d[k + 1] = 255 * ramp(2.7, 1.3, e)
      d[k + 3] = 255 * ramp(1, 0.86, Math.hypot(x, y) / (HALF * 1000))
    }
  const t = new THREE.DataTexture(d, SIDE, SIDE)
  t.magFilter = THREE.LinearFilter
  t.minFilter = THREE.LinearMipmapLinearFilter
  t.generateMipmaps = true
  t.needsUpdate = true
  return t
}

/**
 * 打ちたてで、こてで平らにならしたコンクリート。踏むと肉球の跡が沈み、二度と消えない。次に開いたときも残っている。
 * 足あとは、区画の高さを表す 1 枚の絵に書き込んでおき、面を描くときに読む。いくつ重なっても、描く手間は変わらない。
 */
export class Cement {
  readonly group = new THREE.Group()
  /** 足あとの、位置と向き・深さ。古い順。 */
  readonly kept: Kept[]
  private readonly geo = new THREE.InstancedBufferGeometry()
  private readonly place = new THREE.InstancedBufferAttribute(new Float32Array(ROOM * 4), 4)
  private readonly order = new THREE.InstancedBufferAttribute(new Float32Array(ROOM), 1)
  private readonly count = uniform(0)
  /** 区画の高さの絵と、そこに足あとを書き込む場面。 */
  private readonly relief: THREE.RenderTarget
  private readonly stage = new THREE.Scene()
  private readonly lens = new THREE.OrthographicCamera(-0.5, 0.5, 0.5, -0.5, -1, 1)
  /** 足あとが増えて、絵を描き直す。 */
  private stale = true
  /** はじめの絵を描くまでに待つコマ数。 */
  private wait = 8
  /** まだ保存していない時間（秒）。0 なら保存ずみ。 */
  private unsaved = 0

  static async load(assets: Assets, town: Town, def: SlabDef): Promise<Cement> {
    const [color, relief] = await Promise.all([assets.color('planks_brown'), assets.relief('planks_brown')])
    return new Cement(town, def, { color, relief })
  }

  private constructor(
    private readonly town: Town,
    private readonly def: SlabDef,
    wood: Wood,
  ) {
    const { size } = def
    this.kept = unpack(store.read(KEY), ROOM, [size[0] / 2, size[1] / 2])
    this.relief = new THREE.RenderTarget(WIDE, Math.round((WIDE * size[1]) / size[0]), {
      depthBuffer: false,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
    })
    this.dents()
    this.lay()
    this.group.add(this.slab(), this.smear(), this.gloom(), this.rails(wood))
    town.early.push((r) => this.write(r))
    // 画面を閉じるときに、まだ保存していない分を残す
    addEventListener('pagehide', () => this.save())
  }

  /** 生乾きの面の、色・粗さ・こての筋（傾き）と、浮いた水。q は区画のまん中からの位置（m）。 */
  private paste(S: Shading, q: N): { albedo: N; rough: N; slope: N; water: N } {
    const big = S.noise(q.mul(0.33).add(0.4)).toVar(),
      fine = S.noise(q.mul(3.1)).toVar(),
      slope = vec2(0).toVar(),
      sheen = float(0).toVar()
    // こては、腕の長さで弧を描く。円をひと回りはしないので、弧ごとに、向きの決まった片側だけに筋を付ける
    for (const [cell, dx, dz, seed] of [
      [0.86, 0.1, 0.55, 0.13],
      [1.07, 0.42, 0.2, 0.61],
    ]) {
      const c = floor(q.div(cell).add(vec2(dx, dz))),
        jit = S.noise(c.mul(0.173).add(seed)),
        from = q.sub(c.add(0.5).sub(vec2(dx, dz)).add(jit.xy.sub(0.5).mul(0.24)).mul(cell)),
        r = length(from),
        way = from.div(max(r, 0.01)),
        turn = jit.z.mul(19),
        line = S.noise(vec2(r.mul(5.2).add(jit.z.mul(7)), way.x.mul(0.11).add(jit.w))),
        // 弧は、ますの境目までに消す（途中で切れると、継ぎ目が光って見える）
        fade = smoothstep(cell * 0.4, cell * 0.25, r)
          .mul(smoothstep(cell * 0.09, cell * 0.2, r))
          .mul(smoothstep(-0.35, 0.55, dot(way, vec2(cos(turn), sin(turn)))))
      slope.addAssign(way.mul(line.x.sub(0.5)).mul(fade).mul(0.16))
      sheen.addAssign(line.y.sub(0.5).mul(fade).mul(0.5))
    }
    // 重い砂利が沈むと、水が浮いてくる。低い所にたまり、面を鏡のように光らせる
    const damp = big.x.mul(0.6).add(fine.x.mul(0.22)).add(sheen.mul(0.4)).toVar(),
      grit = S.grain(q, true, 0.3).toVar()
    return {
      albedo: mix(vec3(0.058, 0.06, 0.058), vec3(0.036, 0.039, 0.039), smoothstep(0.25, 0.6, damp))
        .mul(fine.y.mul(0.14).add(0.93))
        .mul(grit.x),
      rough: clamp(float(0.5).sub(damp.mul(0.22)).add(fine.z.sub(0.5).mul(0.1)), 0.25, 0.7),
      slope: slope.add(grit.yz.mul(0.1)),
      water: smoothstep(0.545, 0.6, damp.add(fine.w.sub(0.5).mul(0.07))),
    }
  }

  /** ならした面。 */
  private slab(): THREE.Mesh {
    const { at, size } = this.def,
      S = this.town.shading,
      bed = faceAt(this.town, 'concrete', new THREE.Vector3(...at), UP),
      g = new THREE.PlaneGeometry(size[0], size[1]).rotateX(-Math.PI / 2).translate(at[0], at[1] + 0.003, at[2]),
      m = still(new THREE.MeshBasicNodeMaterial({ polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 })),
      center = vec2(at[0], at[2]),
      scale = vec2(...size),
      map = this.relief.texture,
      W = varying(positionGeometry)
    m.name = 'cement'
    m.colorNode = Fn(() => {
      const q = W.xz.sub(center).toVar(),
        eye = cameraPosition.sub(W).toVar(),
        away = length(eye).toVar(),
        look = eye.div(away).toVar(),
        lod = clamp(log2(away.mul(0.0011).div(size[0] / WIDE)), 0, 6).toVar(),
        /** 区画の中の位置 p の、面の高さ（mm）。 */
        high = (p: N, l: N = lod) => texture(map, p.div(scale).add(0.5)).level(l).x.mul(SPAN).sub(DEEP),
        torn3 = (p: N) => texture(map, p.div(scale).add(0.5)).level(3).y,
        /** 高さが 1 mm 変わる間に、視線や日ざしが横へ進む長さ（m）。 */
        run = (v: N) => v.xz.div(max(v.y, 0.1)).mul(0.001),
        go = run(look).toVar(),
        /** 視線が当たる所と、その高さ（mm）。 */
        spot = q.toVar(),
        h = float(0).toVar(),
        lit = float(1).toVar(),
        n = vec3(0, 1, 0).toVar(),
        open = float(1).toVar(),
        torn = float(0).toVar(),
        /** 足あとの近くか。荒い絵で、視線の通り道をまとめて調べる。 */
        near = max(torn3(q), max(torn3(q.sub(go.mul(DEEP * 0.5))), torn3(q.sub(go.mul(DEEP)))))
      If(near.greaterThan(0.004), () => {
        // 盛り上がりの高さから下り始め、面に当たる所を探す
        const down = float(SPAN)
          .div(
            clamp(
              length(go)
                .mul(SPAN / STRIDE)
                .ceil(),
              3,
              STEPS,
            ),
          )
          .toVar()
        h.assign(HIGH)
        spot.assign(q.add(go.mul(HIGH)))
        Loop(STEPS, () => {
          If(high(spot).greaterThanEqual(h), () => {
            Break()
          })
          h.subAssign(down)
          spot.subAssign(go.mul(down))
        })
        const back = down.mul(0.5).toVar()
        for (let i = 0; i < 4; i++) {
          const by = back.mul(high(spot).greaterThan(h).select(1, -1)).toVar()
          h.addAssign(by)
          spot.addAssign(go.mul(by))
          back.mulAssign(0.5)
        }
        const e = max(size[0] / WIDE, away.mul(0.0011)).toVar(),
          dx = high(spot.add(vec2(e, 0))).sub(high(spot.sub(vec2(e, 0)))),
          dz = high(spot.add(vec2(0, e))).sub(high(spot.sub(vec2(0, e))))
        n.assign(vec3(dx.negate().mul(0.0005).div(e), 1, dz.negate().mul(0.0005).div(e)))
        torn.assign(texture(map, spot.div(scale).add(0.5)).level(lod).y)
        // まわりの平均より低いほど、空が狭い
        open.assign(clamp(float(1).sub(high(spot, float(4)).sub(h).mul(0.085)), 0.3, 1))
        // 日の来る方へたどり、壁に当たれば影
        const sun = run(S.sunDir).toVar(),
          skip = S.ign(5).toVar(),
          top = float(HIGH).sub(h).toVar()
        Loop(5, ({ i }: N) => {
          const up = top.mul(float(i).add(skip).div(5))
          lit.assign(min(lit, smoothstep(0.7, -0.1, high(spot.add(sun.mul(up))).sub(h.add(up)))))
        })
      })
      const { albedo, rough, slope, water } = this.paste(S, spot),
        n2 = S.noise(q.mul(7.3)).toVar(),
        // 踏んだ所は、水が切れてつやがなくなり、少し白っぽく荒れる。深い底には、また水がたまる
        pool = max(water.mul(float(1).sub(torn)), smoothstep(-6.4, -7.2, h)).toVar(),
        flat = normalize(vec3(slope.x, 1, slope.y)),
        ripple = vec3(n2.z.sub(0.5).mul(0.012), 0, n2.w.sub(0.5).mul(0.012))
      return S.shade({
        albedo: albedo.mul(mix(float(1), n2.x.mul(0.5).add(1.35), torn.mul(smoothstep(-3, 0.6, h)))).mul(mix(float(1), float(0.72), pool)),
        rough: mix(mix(rough, float(0.72), torn), float(0.09), pool),
        normal: normalize(mix(n.add(vec3(flat.x, 0, flat.z)), vec3(0, 1, 0).add(ripple), pool.mul(0.92))),
        geo: vec3(0, 1, 0),
        ao: open,
        // のろのつやは、水のつやより鈍い
        reflect: mix(float(0.6), float(1), pool),
        uv1: bed?.baked(W),
        sun: max(lit, 0.06).mul(this.shade(S, spot)),
      })
    })()
    const o = new THREE.Mesh(g, m)
    // 下の床より先に描いて、隠れる床の計算を省く
    o.userData.d = 0
    o.matrixAutoUpdate = false
    return o
  }

  /**
   * 型枠の板が落とす影（日なた 1、影 0）。q は区画のまん中からの位置（m）。
   * 板は低く、町の影の地図の細かさ（7 mm）では縁がぎざぎざになるので、板を箱とみなして、日の来る方へたどって求める。
   */
  private shade(S: Shading, q: N): N {
    const L = S.sunDir,
      way = L.xz.div(L.y),
      out = float(1).toVar()
    for (const [x, z, w, d] of this.boards()) {
      // 高さ 1 m あたりの進みで測った、箱に入る高さと、出る高さ
      const a = vec2(x - w, z - d)
          .sub(q)
          .div(way),
        b = vec2(x + w, z + d)
          .sub(q)
          .div(way),
        near = min(a, b),
        far = max(a, b),
        into = max(max(near.x, near.y), 0),
        off = min(far.x, far.y)
      out.mulAssign(select(off.greaterThan(into), smoothstep(RISE - 0.0012, RISE + 0.0012, into), 1))
    }
    return out
  }
  /** 型枠の板。区画のまん中から見た、まん中の位置と、半分の大きさ（m）。角では、片方の板が少し突き出す。 */
  private boards(): [x: number, z: number, w: number, d: number][] {
    const [w, d] = this.def.size.map((v) => v / 2),
      t = RAIL / 2
    return [
      [0.03, -d - t, w + 0.095, t],
      [-0.02, d + t, w + 0.065, t],
      [-w - t, 0, t, d - 0.001],
      [w + t, 0, t, d - 0.001],
    ]
  }

  /** 板の影を、まわりの古い床に落とす。下の色に、影の分の明るさの比を掛ける。 */
  private gloom(): THREE.Mesh {
    const { at } = this.def,
      S = this.town.shading,
      m = still(
        new THREE.MeshBasicNodeMaterial({
          transparent: true,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -4,
        }),
      ),
      W = varying(positionGeometry)
    m.name = 'formwork-shade'
    m.blending = THREE.CustomBlending
    m.blendSrc = THREE.ZeroFactor
    m.blendDst = THREE.SrcColorFactor
    m.blendSrcAlpha = THREE.ZeroFactor
    m.blendDstAlpha = THREE.OneFactor
    m.colorNode = Fn(() => {
      const q = W.xz.sub(vec2(at[0], at[2])).toVar(),
        up = vec3(0, 1, 0),
        amb = S.probe(W, up).toVar(),
        lit = this.shade(S, q).toVar(),
        sun = S.sunE
          .mul(S.sunDir.y.div(Math.PI))
          .mul(select(lit.lessThan(0.99), S.sunVisible(W, up), 1))
          .toVar(),
        // 板のすぐ脇は、空も少し狭い
        [w, d] = this.def.size.map((v) => v / 2 + RAIL),
        side = max(abs(q.x).sub(w), abs(q.y).sub(d)),
        ao = smoothstep(0, 0.03, side).mul(0.35).add(0.65)
      return vec4(amb.mul(ao).add(sun.mul(lit)).div(amb.add(sun)), 1)
    })()
    const o = new THREE.Mesh(this.strips(0.1), m)
    o.renderOrder = 1.5
    o.matrixAutoUpdate = false
    return o
  }

  /** 区画のまわりを、幅 wide（m）でひと回りする帯。 */
  private strips(wide: number): THREE.BufferGeometry {
    const { at, size } = this.def,
      [w, d] = [size[0] / 2, size[1] / 2],
      strip = (x0: number, x1: number, z0: number, z1: number) =>
        new THREE.PlaneGeometry(x1 - x0, z1 - z0)
          .rotateX(-Math.PI / 2)
          .translate(at[0] + (x0 + x1) / 2, at[1] + 0.002, at[2] + (z0 + z1) / 2)
    return mergeGeometries([
      strip(-w - wide, w + wide, -d - wide, -d),
      strip(-w - wide, w + wide, d, d + wide),
      strip(-w - wide, -w, -d, d),
      strip(w, w + wide, -d, d),
    ])
  }

  /** 型枠の外へ、所々にはみ出して乾いた、薄いのろ。 */
  private smear(): THREE.Mesh {
    const { at, size } = this.def,
      S = this.town.shading,
      bed = faceAt(this.town, 'concrete', new THREE.Vector3(...at), UP),
      [w, d] = [size[0] / 2, size[1] / 2],
      m = still(
        new THREE.MeshBasicNodeMaterial({
          transparent: true,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -4,
        }),
      ),
      W = varying(positionGeometry)
    m.name = 'smear'
    m.colorNode = Fn(() => {
      const q = W.xz.sub(vec2(at[0], at[2])).toVar(),
        n1 = S.noise(q.mul(1.7)),
        n2 = S.noise(q.mul(7.3)).toVar(),
        edge = max(abs(q.x).sub(w), abs(q.y).sub(d)).toVar()
      return vec4(
        S.shade({
          albedo: vec3(0.23, 0.226, 0.212).mul(n2.x.mul(0.3).add(0.85)),
          rough: float(0.92),
          normal: vec3(0, 1, 0),
          geo: vec3(0, 1, 0),
          uv1: bed?.baked(W),
        }),
        smoothstep(0.42, 0.7, n1.x.mul(0.6).add(n2.y.mul(0.5)).sub(edge.mul(3)))
          .mul(smoothstep(SMEAR, SMEAR * 0.6, edge))
          .mul(0.7),
      )
    })()
    const o = new THREE.Mesh(this.strips(SMEAR), m)
    o.renderOrder = 1
    o.matrixAutoUpdate = false
    return o
  }

  /** 区画を囲む木の型枠。角では、片方の板が少し突き出す。 */
  private rails(wood: Wood): THREE.Mesh {
    const { at, size } = this.def,
      S = this.town.shading,
      [w, d] = [size[0] / 2, size[1] / 2],
      board = ([x, z, hx, hz]: [number, number, number, number], k: number) => {
        const across = hz > hx,
          g = new THREE.BoxGeometry(2 * Math.max(hx, hz), RISE + 0.01, RAIL),
          p = g.getAttribute('uv'),
          pos = g.getAttribute('position')
        // 木目は長い方へ。板ごとに、違う所の絵を使う
        for (let i = 0; i < p.count; i++) p.setXY(i, (pos.getZ(i) + pos.getY(i)) * 0.8 + k * 0.23, pos.getX(i) * 0.5 + k * 0.37)
        return g.rotateY(across ? Math.PI / 2 : 0).translate(at[0] + x, at[1] + (RISE - 0.01) / 2, at[2] + z)
      },
      geometry = mergeGeometries(this.boards().map(board)),
      m = still(new THREE.MeshBasicNodeMaterial()),
      n0 = normalize(normalWorldGeometry),
      t = texture(wood.color, uv()).bias(-0.5).toVar(),
      b = S.relief(wood.relief, uv(), -0.4).toVar(),
      spots = S.noise(positionWorld.xz.mul(4.7)),
      // 内側の縁と上の面に、のろが付いている
      inner = smoothstep(0.012, -0.004, max(abs(positionWorld.x.sub(at[0])).sub(w), abs(positionWorld.z.sub(at[2])).sub(d))),
      splash = smoothstep(0.5, 0.72, spots.x.add(inner.mul(0.4)))
    m.name = 'formwork'
    m.colorNode = S.shade({
      albedo: mix(t.rgb.mul(vec3(1.25, 1.12, 0.92)), vec3(0.17, 0.17, 0.162), splash.mul(0.85)),
      rough: float(0.85),
      normal: S.bump(n0, uv(), b, 0.9),
      geo: n0,
      ao: smoothstep(at[1] - 0.004, at[1] + 0.02, positionWorld.y)
        .mul(0.5)
        .add(0.5)
        .mul(b.z),
    })
    const o = new THREE.Mesh(geometry, m)
    o.matrixAutoUpdate = false
    return o
  }

  /** 高さの絵に、足あとを書き込む場面を作る。後に付いた物が、前の物を塗りつぶす。 */
  private dents(): void {
    const { geo, def } = this
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3))
    geo.setIndex([0, 1, 2, 0, 2, 3])
    geo.setAttribute('pa', this.place)
    geo.setAttribute('pb', this.order)
    geo.instanceCount = 0
    const a = attribute('pa', 'vec4'),
      q = positionGeometry.xy.mul(HALF),
      right = vec2(cos(a.z), sin(a.z).negate()),
      ahead = vec2(sin(a.z).negate(), cos(a.z).negate()),
      at = a.xy
        .add(right.mul(q.x))
        .add(ahead.mul(q.y))
        .div(vec2(...def.size)),
      // 古い物から浅くなり、のろに埋もれる
      power = varying(a.w.mul(smoothstep(ROOM, ROOM - FADE, this.count.sub(attribute('pb', 'float'))))),
      m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide })
    // 絵の下の端が、区画の z の小さい側
    m.vertexNode = vec4(at.x.mul(2), at.y.mul(-2), 0, 1)
    m.fragmentNode = Fn(() => {
      const t = texture(picture(), varying(positionGeometry.xy.mul(0.5).add(0.5)))
      return vec4(mix(float(DEEP / SPAN), t.x, power), t.y.mul(power), 0, t.w)
    })()
    const o = new THREE.Mesh(geo, m)
    o.frustumCulled = false
    this.stage.add(o)
    this.stage.background = new THREE.Color(DEEP / SPAN, 0, 0)
  }

  /** 足あとが増えたときだけ、高さの絵を描き直す。はじめの 1 回は、メニューを早く出すため、数コマ待ってからにする。 */
  private write(r: THREE.WebGPURenderer): void {
    if (!this.stale || this.wait-- > 0) return
    this.stale = false
    r.setRenderTarget(this.relief)
    r.render(this.stage, this.lens)
    r.setRenderTarget(null)
  }

  /** その場所が、生乾きの面の上か。 */
  on(p: THREE.Vector3): boolean {
    const { at, size } = this.def
    return Math.abs(p.x - at[0]) < size[0] / 2 - 0.015 && Math.abs(p.z - at[2]) < size[1] / 2 - 0.015 && Math.abs(p.y - at[1]) < 0.06
  }

  /** 前足が上がった所に、跡を残す。deep は踏む強さ（0〜1）。 */
  stamp(p: THREE.Vector3, yaw: number, deep: number): void {
    const { at } = this.def
    this.kept.push({ x: p.x - at[0], z: p.z - at[2], yaw, deep: Math.min(1, deep) })
    if (this.kept.length > ROOM) this.kept.shift()
    this.unsaved = Math.max(this.unsaved, 1e-3)
    this.lay()
  }

  /** 足あとを、描く並びに移す。 */
  private lay(): void {
    this.kept.forEach((k, i) => {
      this.place.setXYZW(i, k.x, k.z, k.yaw, k.deep)
      this.order.setX(i, i)
    })
    this.place.needsUpdate = this.order.needsUpdate = true
    this.count.value = this.geo.instanceCount = this.kept.length
    this.stale = true
  }

  private save(): void {
    if (!this.unsaved) return
    this.unsaved = 0
    store.write(KEY, pack(this.kept))
  }

  /** eye はカメラの位置。歩き終わって 1 秒たったら保存する。 */
  update(dt: number, eye: THREE.Vector3): void {
    if (this.unsaved && (this.unsaved += dt) > 1) this.save()
    const p = SPOT.set(...this.def.at)
    this.group.visible = p.distanceToSquared(eye) < 45 * 45 && this.town.sees(p)
  }
}
const SPOT = new THREE.Vector3(),
  UP = new THREE.Vector3(0, 1, 0)
