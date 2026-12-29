/**
 * 光の計算。すべての材質がここを通る。
 *   直射日光  … 猫について動く高精細な影の地図（shadowmap.ts） + 半影のぼかし
 *   空と照り返し … Cycles で焼いたライトマップ（大きな面）と、プローブ格子（細い物・草木・猫）
 *   映り込み  … 空の環境画像を、その場所の明るさで弱めて使う
 * three のライトは使わない。
 */
import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import { CatShade } from './catshade'
import type { Relief } from './assets'
import { GRAIN_SIZE, grainTexture } from './grain'
import type { ShadowMapInfo, SunShadow } from './shadowmap'

// TSL の型は入れ子が深く、式の途中で壊れやすいのでノードは緩く扱う
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type N = any
const {
  Fn,
  If,
  Loop,
  attribute,
  cameraPosition,
  clamp,
  cross,
  dFdx,
  dFdy,
  dot,
  exp,
  float,
  fract,
  ivec2,
  length,
  max,
  min,
  mix,
  normalize,
  positionLocal,
  positionPrevious,
  positionWorld,
  pow,
  reflect,
  select,
  sin,
  smoothstep,
  sqrt,
  renderGroup,
  texture,
  texture3D,
  textureLoad,
  uniform,
  uniformArray,
  uv,
  vec2,
  vec3,
  vec4,
  screenCoordinate,
  abs,
  cos,
  step,
} = TSL as unknown as Record<string, N>

export interface LightData {
  lightmap: THREE.Texture
  lmScale: number
  probe: [THREE.Data3DTexture, THREE.Data3DTexture, THREE.Data3DTexture]
  probeOrigin: THREE.Vector3
  probeStep: number
  probeSize: THREE.Vector3
  env: THREE.Texture
  noise: THREE.Texture
  sunDir: THREE.Vector3
  sunE: THREE.Vector3
  skyUp: THREE.Vector3
}

/**
 * どの物でも同じ値。まとめて 1 回だけ GPU に送る。
 * three.js は、同じノードを使う材質どうしだけで送る先を共有する。材質の式の中で呼ぶと、材質の数だけ別々に送ることになるので、組み立ての初めに 1 回だけ作って使い回す。
 */
export const U = (v: unknown): N => uniform(v).setGroup(renderGroup)

/** 一度だけ描いた影の地図と、読むのに要る値。origin は地図の左上（太陽から見た座標、m）。 */
interface WideMap {
  map: ShadowMapInfo
  origin: N
  depth0: N
  range: number
}

/** 同時に揺れていられる、はたかれた所の数。 */
export const STIRS = 3
/** 床に落ちた布を囲む円の数。1 枚に 3 つずつ、2 枚分。 */
export const COVERS = 6
/** 同時に残せる、障子の破れの数。 */
export const TEARS = 28
export const CAPSULES = 14
/** はじめの 8 本は胴・頭・耳・尾・後ろ足。前足（自分の影で真っ暗になる所）はその後ろに置く。 */
export const BODY_CAPSULES = 8

export class Shading {
  readonly time = U(0)
  readonly wind = U(new THREE.Vector3(0.8, 0, 0.6))
  readonly catPos = U(new THREE.Vector3(0, -100, 0))
  readonly capsuleA: THREE.Vector4[] = Array.from({ length: CAPSULES }, () => new THREE.Vector4(0, -100, 0, 0.01))
  readonly capsuleB: THREE.Vector4[] = Array.from({ length: CAPSULES }, () => new THREE.Vector4(0, -100, 0, 0.01))
  readonly frame = U(0)
  /** 猫が地面や壁に落とす影。 */
  readonly cat: CatShade
  private readonly capA: N
  private readonly capB: N
  readonly sunDir: N
  readonly sunE: N
  /** 空の映り込み。向きと粗さから読む。 */
  readonly env: N
  private readonly lightRight: N
  private readonly lightDown: N
  private readonly probeOrigin: N
  private readonly probeSize: N
  private readonly skyUp: N
  private readonly townRect: N
  private readonly townMap: WideMap
  private readonly farMap: WideMap

  constructor(
    private readonly d: LightData,
    private readonly shadow: SunShadow,
  ) {
    this.capA = uniformArray(this.capsuleA).setGroup(renderGroup)
    this.capB = uniformArray(this.capsuleB).setGroup(renderGroup)
    this.sunDir = U(d.sunDir)
    this.cat = new CatShade(d.sunDir, shadow.right, shadow.down)
    this.lightRight = U(shadow.right)
    this.lightDown = U(shadow.down)
    this.sunE = U(d.sunE)
    this.probeOrigin = U(d.probeOrigin)
    this.probeSize = U(d.probeSize)
    this.skyUp = U(d.skyUp)
    this.townRect = U(shadow.townRect)
    const wide = (map: ShadowMapInfo, rect: THREE.Vector4, depth0: number, range: number): WideMap => ({
      map,
      origin: U(new THREE.Vector2(rect.x, rect.y)),
      depth0: U(depth0),
      range,
    })
    this.townMap = wide(shadow.town, shadow.townRect, shadow.depth0, shadow.range)
    this.farMap = wide(shadow.far, shadow.farRect, shadow.farDepth0, shadow.farRange)
    this.env = (dir: N, rough: N) => (TSL as N).pmremTexture(d.env, dir, rough)
  }

  // ------------------------------------------------------------ 影
  readonly ign = (seed: number): N =>
    fract(float(52.9829189).mul(fract(dot(screenCoordinate.xy.add(this.frame.mul(5.588238)).add(seed), vec2(0.06711056, 0.00583715)))))

  /** 太陽から見た座標（m）。x 右、y 下。 */
  private readonly sunSpace = (p: N): N => vec2(dot(p, this.lightRight), dot(p, this.lightDown))
  private readonly disk = (i: N, n: number, r: N, phi: N): N => {
    const a = float(i).mul(2.39996323).add(phi)
    return vec2((TSL as N).cos(a), sin(a)).mul(sqrt(float(i).add(0.5).div(n)).mul(r))
  }

  /** 猫の近く。半影のぼかしつき。地図はタイルの使い回しなので、番地を一辺で折り返して読む。 */
  private nearShadow(q: N, lp: N, turn?: N): N {
    const S = this.shadow,
      size = S.near.size,
      texel = S.near.texel,
      px = lp.div(texel)
    const load = (o: N) => textureLoad(S.near.depth, ivec2((TSL as N).floor(px.add(o))).bitAnd(size - 1)).x
    return Fn(() => {
      const phi = (turn ?? this.ign(0).mul(6.2831853)).toVar(),
        z = this.townMap.depth0.sub(dot(q, this.sunDir)).div(S.range).toVar() // 奥行きの測り方は、町の地図と同じ
      // 遮る物までの距離から、半影の幅を決める（太陽の見かけの大きさ 0.53 度）
      const blk = float(0).toVar(),
        cnt = float(0).toVar()
      Loop(10, ({ i }: N) => {
        const b = load(this.disk(i, 10, float(0.09 / texel), phi)).toVar()
        If(b.lessThan(z), () => {
          blk.addAssign(b)
          cnt.addAssign(1)
        })
      })
      const out = select(cnt.lessThan(0.5), 1, 0).toVar()
      // 全部が遮られていれば影のなか、全部が抜けていれば日なた。境目だけを細かく調べる
      If(cnt.greaterThan(0.5).and(cnt.lessThan(9.5)), () => {
        const gap = z.sub(blk.div(cnt)).mul(S.range),
          r = clamp(gap.mul(0.0052).div(texel), 0.9, 0.09 / texel),
          sum = float(0).toVar()
        Loop(14, ({ i }: N) => {
          sum.addAssign(select(load(this.disk(i, 14, r, phi)).greaterThan(z), 1, 0))
        })
        out.assign(sum.div(14))
      })
      return out
    })()
  }

  /** 猫から離れた所。一度だけ描いた地図を、数点で読む。 */
  private wideShadow(q: N, { map, origin, depth0, range }: WideMap): N {
    const px = this.sunSpace(q).sub(origin).div(map.texel),
      load = (o: N) => textureLoad(map.depth, ivec2(clamp(px.add(o), 0, map.size - 1))).x
    return Fn(() => {
      const phi = this.ign(0).mul(6.2831853).toVar(),
        z = depth0.sub(dot(q, this.sunDir)).div(range).toVar(),
        sum = float(0).toVar()
      Loop(6, ({ i }: N) => {
        sum.addAssign(select(load(this.disk(i, 6, float(1.6), phi)).greaterThan(z), 1, 0))
      })
      return sum.div(6)
    })()
  }

  /** 日なた 1、日かげ 0。猫自身の影も含む。caps を省くと体の影の全部、数を渡すと、その数のカプセルだけの影になる（猫の毛は、自分の腕の影で真っ黒にならないよう、胴や頭だけを使う）。 */
  sunVisible(p: N, n: N, bias = 1, caps = CAPSULES): N {
    const S = this.shadow,
      ndl = dot(n, this.sunDir)
    const slope = clamp(float(1).sub(ndl), 0.15, 1)
    const q = p.add(n.mul(slope.mul(0.014 * bias))).add(this.sunDir.mul(0.006 * bias))
    return Fn(() => {
      const lp = this.sunSpace(q).toVar(),
        v = S.valid,
        t = this.townRect,
        edge = min(min(lp.x.sub(v.x), lp.y.sub(v.y)), min(v.z.sub(lp.x), v.w.sub(lp.y)))
      const res = float(1).toVar()
      // 近い影の端の 1.5 m は、点描でなじませて次の段へつなぐ
      If(edge.greaterThan(this.ign(3).mul(1.5).add(0.12)), () => {
        res.assign(this.nearShadow(q, lp))
      }).Else(() => {
        If(min(min(lp.x.sub(t.x), lp.y.sub(t.y)), min(t.z.sub(lp.x), t.w.sub(lp.y))).greaterThan(0.3), () => {
          const w = p.add(n.mul(0.05)).add(this.sunDir.mul(0.03))
          res.assign(this.wideShadow(w, this.townMap))
        }).Else(() => {
          const w = p.add(n.mul(0.14))
          res.assign(this.wideShadow(w, this.farMap))
        })
      })
      If(length(p.sub(this.catPos)).lessThan(3.2), () => {
        res.mulAssign(
          caps === CAPSULES
            ? this.cat.lit(q, this.sunDir, this.lightRight, this.lightDown, this.ign(7).mul(6.2831853))
            : this.catShadow(q, caps),
        )
      })
      return res
    })()
  }

  /** 猫の体をカプセルの集まりとみなした、太陽の遮り。 */
  private catShadow(p: N, caps: number): N {
    return Fn(() => {
      const lit = float(1).toVar()
      const L = this.sunDir
      Loop(caps, ({ i }: N) => {
        const a = this.capA.element(i),
          b = this.capB.element(i)
        const ba = b.xyz.sub(a.xyz),
          oa = p.sub(a.xyz)
        const oad = dot(oa, L),
          dba = dot(L, ba),
          baba = max(dot(ba, ba), 1e-6),
          oaba = dot(oa, ba)
        const th = vec2(oad.negate().mul(baba).add(dba.mul(oaba)), oaba.sub(oad.mul(dba))).div(max(baba.sub(dba.mul(dba)), 1e-7))
        const t = max(th.x, 0.0001),
          h = clamp(oaba.add(t.mul(dba)).div(baba), 0, 1)
        const dist = length(oa.add(L.mul(t)).sub(ba.mul(h))),
          r = mix(a.w, b.w, h),
          w = t.mul(0.006).add(0.003)
        lit.mulAssign(select(oad.negate().add(dba.mul(h)).greaterThan(-0.02), smoothstep(r.sub(w), r.add(w), dist), 1))
      })
      return lit
    })()
  }

  /** 前足の、ひじから先の毛の中か。 */
  inPaw(p: N): N {
    return Fn(() => {
      const near = float(1).toVar()
      If(length(p.sub(this.catPos)).lessThan(0.7), () => {
        for (const i of [BODY_CAPSULES + 1, BODY_CAPSULES + 3, BODY_CAPSULES + 4, BODY_CAPSULES + 5]) {
          const a = this.capA.element(i),
            b = this.capB.element(i),
            ba = b.xyz.sub(a.xyz),
            h = clamp(dot(p.sub(a.xyz), ba).div(max(dot(ba, ba), 1e-6)), 0, 1)
          near.assign(min(near, length(a.xyz.add(ba.mul(h)).sub(p)).sub(mix(a.w, b.w, h))))
        }
      })
      return near.lessThan(0.009)
    })()
  }

  /** 猫の体が空の光をさえぎる分。 */
  catOcclusion(p: N, n: N): N {
    return Fn(() => {
      const o = float(1).toVar()
      If(length(p.sub(this.catPos)).lessThan(1.4), () => {
        Loop(CAPSULES, ({ i }: N) => {
          const a = this.capA.element(i),
            b = this.capB.element(i)
          const ba = b.xyz.sub(a.xyz),
            h = clamp(dot(p.sub(a.xyz), ba).div(max(dot(ba, ba), 1e-6)), 0, 1)
          const v = a.xyz.add(ba.mul(h)).sub(p),
            d2 = max(dot(v, v), 1e-5),
            r = mix(a.w, b.w, h)
          o.mulAssign(
            float(1).sub(
              clamp(
                max(dot(n, v), 0)
                  .div(sqrt(d2))
                  .mul(r.mul(r))
                  .div(d2.add(r.mul(r).mul(0.25))),
                0,
                0.82,
              ),
            ),
          )
        })
      })
      return o
    })()
  }

  // ------------------------------------------------------------ 空と照り返し
  private probeAt(p: N): N {
    return p.sub(this.probeOrigin).div(this.d.probeStep).add(0.5).div(this.probeSize)
  }
  /** 格子から読んだ値 v（平均の明るさと、明るい向き）から、向き n の面に届く明るさを求める。 */
  private sh(v: N, n: N): N {
    return max(v.x.add(dot(v.yzw, n)), v.x.mul(0.12))
  }
  probe(p: N, n: N, lift = 0.22): N {
    const c = this.probeAt(p.add(n.mul(lift))).toVar(),
      [r, g, b] = this.d.probe.map((t) => this.sh(texture3D(t, c, 0), n))
    return vec3(r, g, b)
  }
  /** ライトマップの明るさを、細かい凹凸の向きに合わせて変える。 */
  private lightmap(uv1: N, p: N, n: N, nd: N): N {
    const s = texture(this.d.lightmap, uv1).rgb
    const green = texture3D(this.d.probe[1], this.probeAt(p.add(n.mul(0.3))), 0).toVar()
    const k = clamp(this.sh(green, nd).div(this.sh(green, n)), 0.35, 2.2)
    return s.mul(s).mul(this.d.lmScale).mul(k)
  }

  // ------------------------------------------------------------ 質感
  noise(q: N): N {
    return texture(this.d.noise, q)
  }

  /** 凹凸の絵の組を読む。xy は面の傾き（bump に渡す）、z は陰か粗さ、w は金属。 */
  relief({ dent, mask }: Relief, q: N, bias: number): N {
    return vec4(texture(dent, q).bias(bias).xy, texture(mask, q).bias(bias).xy)
  }

  /** 接線なしで法線の画像を貼る。 */
  bump(nrm: N, q: N, map: N, strength: N): N {
    return Fn(() => {
      const p = positionWorld
      const n = nrm.toVar(),
        q0 = dFdx(p),
        q1 = dFdy(p),
        s0 = dFdx(q),
        s1 = dFdy(q)
      const a = cross(q1, n),
        b = cross(n, q0)
      const t = a.mul(s0.x).add(b.mul(s1.x)),
        u = a.mul(s0.y).add(b.mul(s1.y))
      const det = max(dot(t, t), dot(u, u)),
        k = select(det.lessThan(1e-20), 0, float(1).div(sqrt(max(det, 1e-20))))
      const m = map.xy.mul(2).sub(1).mul(vec2(1, -1).mul(strength)),
        z = sqrt(max(float(1).sub(dot(m, m)), 0.05))
      return normalize(
        t
          .mul(m.x.mul(k))
          .add(u.mul(m.y.mul(k)))
          .add(n.mul(z)),
      )
    })()
  }

  /**
   * 近づいたときの細かい粒。q は面の上の位置（m）。戻り値は x が明るさの倍率、yz が法線の画像へ足す量。
   * 粒の画像は縮小すると平らになるので、離れるほど自然に消える。距離を調べる計算は要らない。
   */
  grain(q: N, sandy: boolean, power: number): N {
    const g = texture(this.fine, vec2(q.x.mul(0.7986).sub(q.y.mul(0.6018)), q.x.mul(0.6018).add(q.y.mul(0.7986))).div(GRAIN_SIZE)).toVar()
    return vec3((sandy ? g.w : g.z).mul(2 * power).add(1 - power), g.xy.sub(0.5).mul(power))
  }
  private readonly fine = grainTexture()

  /** 最後の色。albedo などは線形。 */
  shade(o: {
    albedo: N
    rough: N
    metal?: N
    normal: N
    geo: N
    ao?: N
    uv1?: N
    translucency?: N
    bias?: number
    reflect?: N
    own?: boolean
    /** 影を落とす側に数える、猫の体の数（sunVisible の caps）。省くと、own なら胴と頭だけ、ほかは全部。 */
    caps?: number
    lift?: number
    /** くぼみの壁などが、直射日光をさえぎる分（1 で日なた、0 で日かげ）。 */
    sun?: N
    /** 日の当たり具合を調べる位置。省くと、描いている位置。風で揺れる布は、影の地図に描いた、揺れる前の位置を渡す（自分の影に入って縞が出るのを防ぐ）。 */
    sunAt?: N
  }): N {
    return Fn(() => {
      const p = positionWorld
      const v = normalize(cameraPosition.sub(p)).toVar(),
        n = o.normal.toVar(),
        g = o.geo
      const metal = o.metal ?? float(0),
        alb = o.albedo.toVar()
      const ao = (o.ao ?? float(1)).toVar()
      // 遠くの細かい凹凸で光がちらつかないよう、粗さに足す
      const dn = max(dot(dFdx(n), dFdx(n)), dot(dFdy(n), dFdy(n)))
      const r = clamp(sqrt(o.rough.mul(o.rough).add(min(dn.mul(0.5), 0.18))), 0.04, 1).toVar()
      const base = o.uv1 ? this.lightmap(o.uv1, p, g, n) : this.probe(p, n, o.lift)
      const irr = (o.own ? base : base.mul(this.catOcclusion(p, g))).toVar()
      const diff = alb.mul(float(1).sub(metal)),
        f0 = mix(vec3(0.04), alb, metal)
      const ndv = clamp(dot(n, v), 0.02, 1)
      // 空の映り込み（Karis の近似式）
      const c0 = vec4(-1, -0.0275, -0.572, 0.022),
        c1 = vec4(1, 0.0425, 1.04, -0.04),
        e = r.mul(c0).add(c1),
        a004 = min(e.x.mul(e.x), exp(ndv.mul(-9.28).mul(Math.LN2)))
          .mul(e.x)
          .add(e.y),
        ab = vec2(-1.04, 1.04).mul(a004).add(e.zw)
      const R = reflect(v.negate(), n)
      const open = clamp(dot(irr, vec3(0.3, 0.5, 0.2)).div(dot(this.skyUp, vec3(0.3, 0.5, 0.2))), 0, 1)
      const spec = this.env(R, r)
        .mul(o.reflect ?? 1)
        .mul(f0.mul(ab.x).add(ab.y))
        .mul(open)
        .mul(ao)
      const col = diff.mul(irr).mul(ao).add(spec).toVar()
      // 直射日光
      const L = this.sunDir,
        ndl = dot(n, L),
        gdl = dot(g, L)
      const back = o.translucency !== undefined
      If(back ? float(1).greaterThan(0) : gdl.greaterThan(0), () => {
        const vis = this.sunVisible(
          o.sunAt ?? p,
          back ? g.mul(select(gdl.greaterThan(0), 1, -1)) : g,
          o.bias ?? 1,
          o.caps ?? (o.own ? BODY_CAPSULES : CAPSULES),
        )
          .mul(o.sun ?? 1)
          .toVar()
        const h = normalize(L.add(v)),
          ndh = max(dot(n, h), 0),
          ldh = max(dot(L, h), 0),
          nl = max(ndl, 0)
        const a = r.mul(r),
          a2 = max(a.mul(a), 2e-5),
          q = ndh.mul(ndh).mul(a2.sub(1)).add(1),
          D = a2.div(q.mul(q).mul(Math.PI))
        const k = a.mul(0.5),
          G = float(0.25).div(max(mix(k, float(1), nl).mul(mix(k, float(1), ndv)), 0.02)),
          F = f0.add(
            vec3(1)
              .sub(f0)
              .mul(pow(float(1).sub(ldh), 5)),
          )
        const E = this.sunE.mul(vis)
        col.addAssign(E.mul(nl).mul(diff.div(Math.PI).add(min(D.mul(G), 60).mul(F))))
        if (back) col.addAssign(E.mul(max(ndl.negate(), 0).mul(0.75).add(0.12)).mul(o.translucency).div(Math.PI))
      })
      return this.haze(col, p)
    })()
  }

  /** 毛。T は毛の流れ、n は皮膚の向き、k は根もと 0 → 先 1。 */
  shadeHair(albedo: N, T: N, n: N, k: N, rnd: N): N {
    return Fn(() => {
      const p = positionWorld,
        v = normalize(cameraPosition.sub(p)),
        L = this.sunDir,
        t = normalize(T).toVar()
      const soft = normalize(mix(n, t, 0.35)),
        deep = k.mul(0.72).add(0.28)
      const col = albedo.mul(this.probe(p, soft)).mul(deep).mul(1.05).toVar()
      const vis = this.sunVisible(p, n, 1.2, BODY_CAPSULES).toVar()
      const tl = dot(t, L),
        sinTL = sqrt(max(float(1).sub(tl.mul(tl)), 0)),
        wrap = clamp(dot(n, L).mul(0.62).add(0.38), 0, 1)
      const h = normalize(L.add(v)),
        lobe = (shift: N, e: number) => {
          const q = dot(normalize(t.add(n.mul(shift))), h)
          return pow(max(sqrt(max(float(1).sub(q.mul(q)), 0)), 0.001), e)
        }
      const E = this.sunE.mul(vis)
      col.addAssign(E.mul(albedo).div(Math.PI).mul(sinTL.mul(0.45).add(0.55)).mul(wrap).mul(deep))
      col.addAssign(
        E.mul(wrap)
          .mul(
            lobe(rnd.mul(0.16).sub(0.14), 90)
              .mul(0.035)
              .add(lobe(rnd.mul(0.2).add(0.06), 18).mul(0.055).mul(albedo.mul(1.6))),
          )
          .mul(deep),
      )
      // 逆光で毛先が光る
      col.addAssign(
        E.mul(albedo)
          .mul(pow(max(dot(v.negate(), L), 0), 5))
          .mul(k.mul(k))
          .mul(0.55),
      )
      return col
    })()
  }

  /** 空気遠近。朝の湿った空気が、遠くをうっすら白くする。 */
  haze(col: N, p: N): N {
    const v = p.sub(cameraPosition),
      d = length(v),
      s = max(dot(v.div(max(d, 1e-4)), this.sunDir), 0)
    const f = float(1).sub(exp(d.mul(-0.0034)))
    return mix(col, this.hazeColour(s), f)
  }
  /** もやの色。s は太陽の方を見ている度合い（0〜1）で、太陽に近いほど黄色く光る。遠くの物と、地平線の空の両方に使う。 */
  hazeColour(s: N): N {
    return vec3(0.47, 0.54, 0.66)
      .mul(0.92)
      .add(vec3(0.9, 0.75, 0.5).mul(pow(s, 6)).mul(0.5))
  }

  /** 風。根もとは動かず、先ほど大きく揺れる。amount は風で動く幅（m）、give は前足ではたかれたときに動く幅（m）。 */
  sway(p: N, amount: N, freq = 1, give: N = amount.mul(3)): N {
    const t = this.time.mul(freq),
      a = sin(p.x.mul(0.9).add(p.z.mul(0.7)).add(t.mul(1.3))),
      b = sin(p.x.mul(3.1).sub(p.z.mul(2.3)).add(t.mul(3.7))),
      c = sin(p.y.mul(9).add(p.x.mul(11)).add(t.mul(7.9)))
    const breeze = this.wind.mul(a.mul(0.6).add(b.mul(0.3)).add(0.35)).add(vec3(c.mul(0.12), b.mul(0.1), c.mul(-0.1)))
    return Fn(() => {
      const moved = breeze.mul(amount).toVar()
      // 前足ではたかれた所のまわりだけ、余分に揺れる。何も揺れていなければ、この計算は飛ばす
      If(this.stirred.greaterThan(0), () => {
        Loop(STIRS, ({ i }: N) => {
          const at = this.stirAt.element(i),
            d = p.sub(at.xyz)
          moved.addAssign(
            this.stirBy
              .element(i)
              .xyz.mul(exp(dot(d, d).div(at.w.mul(at.w)).negate()))
              .mul(give),
          )
        })
      })
      return moved
    })()
  }
  /** はたかれて揺れている所。xyz が場所、w が広がり（m）。by は今の揺れの向きと大きさ、w ははたかれてからの秒数。src/play/stir.ts が書き込む。 */
  readonly stirs = {
    at: Array.from({ length: STIRS }, () => new THREE.Vector4(0, -100, 0, 0.1)),
    by: Array.from({ length: STIRS }, () => new THREE.Vector4()),
  }
  private readonly stirAt: N = uniformArray(this.stirs.at).setGroup(renderGroup)
  private readonly stirBy: N = uniformArray(this.stirs.by).setGroup(renderGroup)
  /** 揺れている所の数。 */
  readonly stirred = U(0)

  /** 床に落ちた布の広がりを囲む円。xyz がまん中、w が半径（m）。使わない分は半径 0。src/play/washing.ts が書き込む。 */
  readonly covers = Array.from({ length: COVERS }, () => new THREE.Vector4())
  private readonly coverAt: N = uniformArray(this.covers).setGroup(renderGroup)
  /** 使っている円の数。 */
  readonly covered = U(0)

  /** p に生えた草が、落ちた布の下で寝ている度合い（0〜1）。 */
  under(p: N): N {
    return Fn(() => {
      const most = float(0).toVar()
      If(this.covered.greaterThan(0), () => {
        Loop(COVERS, ({ i }: N) => {
          const c = this.coverAt.element(i)
          most.assign(
            max(
              most,
              smoothstep(c.w, c.w.mul(0.85), length(p.xz.sub(c.xz)))
                .mul(step(abs(p.y.sub(c.y)), 0.3))
                .mul(step(0.001, c.w)),
            ),
          )
        })
      })
      return most
    })()
  }

  /**
   * はたかれた所から輪になって広がる波の、面の傾き。シャッターの波打ちと、水の輪に使う。
   * squash は向きごとの縮め方で、小さい向きほど波が平たく横に広がる。dense は波の細かさ（ラジアン/m）、fast は広がる速さ（m/s）、last はおさまるまでのおよその秒数。
   */
  waves(p: N, dense: number, fast: number, last: number, squash: N = vec3(1)): N {
    return Fn(() => {
      const tilt = vec3(0).toVar()
      If(this.stirred.greaterThan(0), () => {
        Loop(STIRS, ({ i }: N) => {
          const at = this.stirAt.element(i),
            age = this.stirBy.element(i).w,
            d = p.sub(at.xyz).mul(squash),
            r = max(length(d), 0.002),
            front = smoothstep(age.mul(fast).add(0.03), age.mul(fast).sub(0.05), r),
            fade = exp(age.mul(-3 / last))
              .mul(exp(r.div(at.w).mul(-1.4)))
              .mul(step(0.0001, age))
          tilt.addAssign(
            d
              .div(r)
              .mul(cos(r.mul(dense).sub(age.mul(fast * dense))))
              .mul(front)
              .mul(fade),
          )
        })
      })
      return tilt
    })()
  }

  /** 障子の破れ。xyz が場所。w は、正なら穴の半径、負なら縦に裂けた長さの半分（m）。src/play/tears.ts が書き込む。 */
  readonly tears = Array.from({ length: TEARS }, () => new THREE.Vector4(0, -100, 0, 0.01))
  private readonly tearAt: N = uniformArray(this.tears).setGroup(renderGroup)
  /** 破れの数。 */
  readonly torn = U(0)
  /** 障子の面の p での、x: 破れて暗い奥が見える度合い、y: 破れ目の毛羽立ちの度合い。n は面の向き。 */
  tear(p: N, n: N): N {
    return Fn(() => {
      const out = vec2(0).toVar()
      If(this.torn.greaterThan(0), () => {
        const side = vec3(n.z.negate(), 0, n.x),
          rag = this.noise(vec2(dot(p, side), p.y).mul(5.3)).toVar(),
          fine = this.noise(vec2(dot(p, side), p.y).mul(23)).toVar()
        Loop({ start: 0, end: TSL.int(this.torn as never), type: 'int', condition: '<' } as never, ({ i }: N) => {
          const t = this.tearAt.element(i),
            d = p.sub(t.xyz),
            q = vec2(dot(d, side), d.y)
          // 紙は枠より奥にあるので、面の上での距離だけで比べる
          If(dot(q, q).lessThan(t.w.mul(t.w).mul(3).add(0.002)), () => {
            const gap = float(1).toVar(),
              flap = float(0).toVar()
            If(t.w.greaterThan(0), () => {
              // 突き破った穴。縁は紙のちぎれ方で不ぞろいになり、切れ端が奥へめくれて残る
              const way = q.div(max(length(q), 0.0004)),
                turn = this.noise(way.mul(0.085).add(t.xz.mul(3.7))).toVar(),
                bite = this.noise(way.mul(0.31).add(t.zy.mul(5.1))).toVar(),
                edge = t.w.mul(turn.x.mul(1.15).add(bite.y.mul(0.5)).add(0.12)).toVar(),
                r = length(q.mul(vec2(1, 0.8)))
              gap.assign(r.sub(edge))
              flap.assign(smoothstep(0.5, 0.56, bite.x).mul(smoothstep(edge.mul(0.42), edge.mul(0.52), r)))
            }).Else(() => {
              // 爪で縦に裂けた、3 本の筋。上は爪の掛かった所で広く、下へ細くなる
              const h = t.w.negate(),
                k = clamp(q.x.div(0.0155).add(0.5).floor(), -1, 1),
                x = q.x.sub(k.mul(0.0155)).add(rag.y.sub(0.5).mul(0.009)).add(q.y.mul(k).mul(0.05)),
                y = q.y.div(h).add(k.mul(k).mul(0.16)),
                w = smoothstep(-1, 0.75, y)
                  .mul(smoothstep(1, 0.86, y))
                  .mul(fine.x.mul(0.5).add(0.6))
                  .mul(k.mul(k).mul(-0.0022).add(0.0056))
              gap.assign(abs(x).sub(w))
            })
            out.x.assign(max(out.x, smoothstep(0.0007, -0.0007, gap).mul(flap.mul(0.62).oneMinus())))
            out.y.assign(max(out.y, smoothstep(0.006, 0.0004, gap.add(fine.y.sub(0.5).mul(0.004)))))
          })
        })
      })
      return out
    })()
  }

  /** 顔のすぐ前に来た葉を、点々と抜いて薄くする（near より近いと消え、far より遠いとそのまま）。 */
  fadeNear(alpha: N, near: number, far: number): N {
    return alpha.mul(select(smoothstep(near, far, length(positionWorld.sub(cameraPosition))).greaterThan(this.ign(3.7)), 1, 0))
  }

  /**
   * 頂点をずらす。1 コマ前の位置も同じだけずらしておく。
   * これを忘れると、ずらした分がそのまま「1 コマの間に動いた距離」とみなされ、止まっている葉までぼける。
   */
  offset(o: N): N {
    return Fn(() => {
      const d = o.toVar()
      positionPrevious.addAssign(d)
      return positionLocal.add(d)
    })()
  }

  /** 頂点の位置をまるごと決める。before は 1 コマ前の位置（省けば止まっているとみなす）。 */
  place(now: N, before?: N): N {
    return Fn(() => {
      const q = now.toVar()
      positionPrevious.assign(before ?? q)
      return q
    })()
  }

  readonly tint: N = attribute('color', 'vec4')
  readonly uv0: N = uv()
  readonly uv1: N = attribute('uv1', 'vec2')
}
