import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import type { Assets, Relief } from '../render/assets'
import type { N, Shading } from '../render/shading'
import type { Town } from '../render/world'
import { faceAt, type Face } from './floor'
import { Mend } from './mend'
import { Furrows, type RakeDef } from './furrows'

const {
  Fn,
  If,
  Loop,
  Break,
  abs,
  cameraPosition,
  clamp,
  cos,
  float,
  length,
  max,
  min,
  mix,
  normalize,
  positionGeometry,
  select,
  sign,
  sin,
  smoothstep,
  texture,
  varying,
  vec2,
  vec3,
  vec4,
} = TSL as unknown as Record<string, N>

interface Stones {
  color: THREE.Texture
  relief: Relief
}

/** 筋の間隔と、高さの半分（m）。 */
const PITCH = 0.072,
  RISE = 0.0115
/** さざ波の、ゆれ幅と長さ（m）。向きが変わり続けるので、日に向いた面と陰の面が、どこから見ても入れ替わって見える。 */
const WAVE = 0.11,
  LONG = 1.15
/** 置いてある石のまわりに、輪の筋を付ける幅と、輪の角の丸み（m）。 */
const RING = 0.44,
  ROUND = 0.02
const TAU = Math.PI * 2

/**
 * ほうきで筋を付けた白い砂利。町の砂利の上に、同じ砂利の絵を、筋の高さと向きを付けて重ねて描く。
 * どこがどれだけ乱れたか（furrows.ts）は、粗い升目の小さな絵で持ち、踏むたびに書き直す。
 */
export class Rake {
  readonly mesh: THREE.Mesh
  readonly furrows: Furrows
  private readonly state: THREE.DataTexture
  private readonly mend = new Mend()
  private readonly mid: THREE.Vector3

  static async load(assets: Assets, town: Town, def: RakeDef): Promise<Rake> {
    const [color, relief] = await Promise.all([assets.color('gravel'), assets.relief('gravel')])
    return new Rake(town, def, { color, relief })
  }

  private constructor(
    private readonly town: Town,
    private readonly def: RakeDef,
    stones: Stones,
  ) {
    this.furrows = new Furrows(def)
    const { cols, rows, data } = this.furrows,
      [x0, x1, z0, z1] = def.rect
    this.mid = new THREE.Vector3((x0 + x1) / 2, def.y, (z0 + z1) / 2)
    this.state = new THREE.DataTexture(data as Uint8Array<ArrayBuffer>, cols, rows, THREE.RGFormat)
    this.state.minFilter = this.state.magFilter = THREE.LinearFilter
    this.state.needsUpdate = true
    const face = faceAt(town, 'gravel', this.mid, new THREE.Vector3(0, 1, 0))
    if (!face) console.warn('砂利の面が見つかりません')
    // 絵を書き直すので、still（動かない物の印）は付けない
    const m = new THREE.MeshBasicNodeMaterial({ polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 })
    m.name = 'rake'
    m.colorNode = this.look(town.shading, stones, face)
    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(x1 - x0, z1 - z0).rotateX(-Math.PI / 2).translate(this.mid.x, def.y + 0.003, this.mid.z),
      m,
    )
    this.mesh.matrixAutoUpdate = false
    this.mesh.userData.d = 0
  }

  /** p にいちばん近い石。xy がまん中、zw が半分の大きさ（角の丸みの分だけ小さくしたもの）。 */
  private stone(p: N): N {
    const [first, ...rest] = this.def.stones.map(([x, z, w, d]) => vec4(x, z, w - ROUND, d - ROUND)),
      gap = (s: N) => length(max(abs(p.sub(s.xy)).sub(s.zw), 0))
    return rest.reduce((a: N, b: N) => select(gap(b).lessThan(gap(a)), b, a), first)
  }

  /** 筋の位相の元になる長さ（m）と、その増え方（向きと速さ）。石 s のまわりでは輪、ほかは東西へ続くさざ波。 */
  private lay(p: N, s: N): { along: N; dir: N } {
    const turn = p.x.mul(TAU / LONG).add(sin(p.x.mul(1.7)).mul(0.6)),
      q = p.sub(s.xy),
      out = max(abs(q).sub(s.zw), 0),
      far = length(out),
      ring = far.lessThan(RING + ROUND)
    return {
      along: select(ring, far.sub(ROUND), p.y.add(sin(turn).mul(WAVE))),
      dir: select(ring, out.div(max(far, 1e-4)).mul(sign(q)), vec2(cos(turn).mul((WAVE * TAU) / LONG), 1)),
    }
  }

  private look(S: Shading, stones: Stones, face?: Face): N {
    const { rect } = this.def,
      [x0, x1, z0, z1] = rect,
      W = varying(positionGeometry),
      row = this.town.info.palette[face?.tint[3] ?? 0],
      [r, g, b, vary, rough0, rough1, , scale, dent] = row,
      tint = face ? (face.tint[0] * 2 - 1) * vary + 1 : 1
    return Fn(() => {
      const p = W.xz.toVar(),
        eye = cameraPosition.sub(W).toVar(),
        away = length(eye).toVar(),
        look = eye.div(away).toVar(),
        at = p.sub(vec2(x0, z0)).div(vec2(x1 - x0, z1 - z0)),
        // ほうきの筋は、手の動きでわずかにゆれる
        sway = S.noise(p.mul(0.37))
          .xy.sub(0.5)
          .mul(0.05)
          .add(S.noise(p.mul(1.9)).xy.sub(0.5).mul(0.012))
          .toVar(),
        edge = min(min(p.x.sub(x0), float(x1).sub(p.x)), min(p.y.sub(z0), float(z1).sub(p.y))),
        rag = S.noise(vec2(p.x.mul(2.3), p.y.mul(0.4))).x.mul(0.09),
        kept = texture(this.state, at).toVar(),
        // 端では、筋がまばらに消えて、もとの砂利になじむ
        order = kept.x.mul(smoothstep(rag, rag.add(0.07), edge)).toVar(),
        stone = this.stone(p.add(sway)).toVar(),
        high = (q: N) => cos(this.lay(q.add(sway), stone).along.mul(TAU / PITCH)),
        go = look.xz.div(max(look.y, 0.1)).mul(RISE).toVar(),
        spot = p.toVar(),
        h = float(0).toVar(),
        fade = smoothstep(14, 6, away)
      If(order.mul(fade).greaterThan(0.02), () => {
        // 視線が、手前の筋の山に当たるか、谷まで届くかを探す
        h.assign(1)
        spot.addAssign(go.mul(order))
        Loop(7, () => {
          If(high(spot).greaterThanEqual(h), () => {
            Break()
          })
          h.subAssign(2 / 7)
          spot.subAssign(go.mul(order).mul(2 / 7))
        })
        const back = float(1 / 7).toVar()
        for (let i = 0; i < 3; i++) {
          const by = back.mul(high(spot).greaterThan(h).select(1, -1)).toVar()
          h.addAssign(by)
          spot.addAssign(go.mul(order).mul(by))
          back.mulAssign(0.5)
        }
      })
      const { along, dir } = this.lay(spot.add(sway), stone),
        rise = sin(along.mul(TAU / PITCH))
          .mul((RISE * TAU) / PITCH)
          .mul(order)
          .toVar(),
        // 踏んで寄った砂利の、でこぼこ（G。0.5 が平ら）
        cell = 0.02,
        lift = (o: N) => texture(this.state, at.add(o)).y,
        px = vec2(cell / (x1 - x0), 0),
        pz = vec2(0, cell / (z1 - z0)),
        slope = dir.mul(rise).sub(vec2(lift(px).sub(lift(px.negate())), lift(pz).sub(lift(pz.negate()))).mul(0.7)),
        n0 = normalize(vec3(slope.x, 1, slope.y)).toVar(),
        at3 = vec3(spot.x, 0, spot.y),
        uvm = face ? face.uv(at3) : spot,
        q = uvm.div(scale),
        t = texture(stones.color, q).bias(-0.6).toVar(),
        k = S.relief(stones.relief, q, -0.6).toVar(),
        near = S.grain(uvm, false, 0.36).toVar()
      return S.shade({
        // 掘り返された所は、下の湿った砂利が出て、少し暗い
        albedo: t.rgb
          .mul(vec3(r, g, b).mul(tint))
          .mul(near.x)
          .mul(mix(float(0.5), float(1), smoothstep(0, 0.8, kept.x))),
        rough: clamp(t.a.mul(rough1).add(rough0), 0.08, 1),
        normal: S.bump(n0, q, k.xy.add(near.yz), dent),
        geo: vec3(0, 1, 0),
        // 谷は、両側の山で空が狭い
        ao: k.z
          .mul(0.7)
          .add(0.3)
          .mul(mix(float(1), h.mul(0.24).add(0.76), order))
          .mul(face?.tint[1] ?? 1),
        uv1: face?.baked(W),
      })
    })()
  }

  /** その場所が、筋を付けた砂利の上か。 */
  on(p: THREE.Vector3): boolean {
    const [x0, x1, z0, z1] = this.def.rect
    return p.x > x0 && p.x < x1 && p.z > z0 && p.z < z1 && Math.abs(p.y - this.def.y) < 0.08
  }

  /** 猫が砂利の上を進んだ。砂利を踏んだコマだけ、その場所と、蹴り上げた勢い（0〜1）を返す。 */
  pass(p: THREE.Vector3, yaw: number, speed: number): { at: THREE.Vector3; run: number } | null {
    const k = this.furrows.pass(p.x, p.z, yaw, speed)
    if (!k) return null
    this.state.needsUpdate = true
    return { at: new THREE.Vector3(k.x, this.def.y, k.z), run: k.run }
  }

  /** cat は猫の位置、eye はカメラの位置、seen はその場所が画面に写っているか。離れている間に、だれかがまた掃く。 */
  update(dt: number, cat: THREE.Vector3, eye: THREE.Vector3, seen: (p: THREE.Vector3) => boolean): void {
    this.mesh.visible = this.mid.distanceToSquared(eye) < 60 * 60 && this.town.sees(this.mid)
    if (this.furrows.messy && this.mend.due(dt, cat.distanceTo(this.mid), seen(this.mid))) {
      this.furrows.sweep()
      this.state.needsUpdate = true
    }
  }
}
