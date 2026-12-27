import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import type { N } from '../render/shading'
import type { Cloth } from './cloth'
import type { Grime } from './feet'
import type { Piece } from './laundry'
import { pawPicture } from './stains'

const { Fn, abs, attribute, dot, max, positionGeometry, smoothstep, texture, uniform, varying, vec2, vec4 } = TSL as unknown as Record<
  string,
  N
>

/** 汚れの絵の一辺（画素）。縦横 2 つずつに分け、よごれた布 4 枚までを持つ。 */
const SIDE = 2048,
  CELLS = 4
/** 布の 1 m が、絵の座標でどれだけか。いちばん大きなシーツ（1.5 m）でも、隣の枠との間が空く。 */
export const SCALE = 0.3
/** 足あとの絵の、半分の大きさ（m）。布にしみて、少し太る。 */
const HALF = 0.026
/** 足あとを写し取るとき、真上から見た布の高さを描く絵の一辺（画素）と、写る深さ（m）。 */
const VIEW = 128,
  DEPTH = 0.4

/** 布の上の場所。x・y は、左上の角からの長さ（m）。ahead・right は、足の前と右が、布の上でどちらを向くか。 */
interface Spot {
  x: number
  y: number
  ahead: [number, number]
  right: [number, number]
}
/** 足の裏の汚れ。 */
interface Dirt {
  grime: Grime
  amount: number
}

const unit = (x: number, y: number): [number, number] => {
  const l = Math.hypot(x, y) || 1
  return [x / l, y / l]
}

/** at にいちばん近い点。slack（m）より遠ければ null。 */
export function nearest({ pos }: Cloth, at: THREE.Vector3, slack: number): number | null {
  let best = slack * slack,
    found: number | null = null
  for (let k = 0; k < pos.length / 3; k++) {
    const d = (pos[k * 3] - at.x) ** 2 + (pos[k * 3 + 1] - at.y) ** 2 + (pos[k * 3 + 2] - at.z) ** 2
    if (d < best) {
      best = d
      found = k
    }
  }
  return found
}

/** at に触れている布の、k 番目の点のまわりで、布の上の場所と向きを求める。ahead・right は、足の前と右の向き（世界の座標）。 */
export function spotOn(
  { nx, ny, pos, width, height }: Cloth,
  k: number,
  at: THREE.Vector3,
  ahead: THREE.Vector3,
  right: THREE.Vector3,
): Spot {
  const i = k % nx,
    j = Math.floor(k / nx),
    gx = width / (nx - 1),
    gy = height / (ny - 1),
    point = (a: number, b: number, out: THREE.Vector3) =>
      out.fromArray(pos, (Math.min(ny - 1, Math.max(0, b)) * nx + Math.min(nx - 1, Math.max(0, a))) * 3),
    // 布の横と縦に 1 m 進むと、世界でどれだけ動くか
    along = (a: THREE.Vector3, b: THREE.Vector3, gap: number) => a.sub(b).divideScalar(gap),
    U = along(
      point(i + 1, j, new THREE.Vector3()),
      point(i - 1, j, new THREE.Vector3()),
      gx * (Math.min(nx - 1, i + 1) - Math.max(0, i - 1)),
    ),
    V = along(
      point(i, j + 1, new THREE.Vector3()),
      point(i, j - 1, new THREE.Vector3()),
      gy * (Math.min(ny - 1, j + 1) - Math.max(0, j - 1)),
    ),
    uu = U.lengthSq() || 1,
    vv = V.lengthSq() || 1,
    off = at.clone().sub(point(i, j, new THREE.Vector3())),
    clamp = (v: number, most: number) => Math.min(most, Math.max(-most, v))
  return {
    x: Math.min(width, Math.max(0, i * gx + clamp(off.dot(U) / uu, gx * 0.6))),
    y: Math.min(height, Math.max(0, j * gy + clamp(off.dot(V) / vv, gy * 0.6))),
    ahead: unit(ahead.dot(U) / uu, ahead.dot(V) / vv),
    right: unit(right.dot(U) / uu, right.dot(V) / vv),
  }
}

/** 重なった所は、濃い方を残して描き足す。 */
function darker(m: THREE.MeshBasicNodeMaterial): THREE.MeshBasicNodeMaterial {
  m.transparent = true
  m.blending = THREE.CustomBlending
  m.blendEquation = m.blendEquationAlpha = THREE.MaxEquation
  m.blendSrc = m.blendDst = m.blendSrcAlpha = m.blendDstAlpha = THREE.OneFactor
  return m
}
const flat = () => new THREE.MeshBasicNodeMaterial({ depthTest: false, depthWrite: false, side: THREE.DoubleSide })

/**
 * 洗濯物に付いた、ペンキや泥の肉球の跡。
 * 跡は、布を広げたときの場所で 1 枚の絵に描き足す。布の材質（washing.ts）がそれを読むので、しわや、はためきに、そのままついていく。
 * 干してある布には、触れた所に足あとを 1 つ置く。床で丸まった布には、足の形を真上から写すので、折り目をまたいで付き、布が動くと割れる。
 */
export class Soiled {
  /** R がペンキ、G が泥。 */
  readonly target = new THREE.RenderTarget(SIDE, SIDE, {
    format: THREE.RGFormat,
    depthBuffer: false,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
  })
  /** 足の真上から見た、布の高さ。 */
  private readonly above = new THREE.RenderTarget(VIEW, VIEW, { format: THREE.RedFormat, type: THREE.HalfFloatType, depthBuffer: true })
  private readonly owners: (Piece | null)[] = Array.from({ length: CELLS }, () => null)
  /** 空きがないときに、次に明け渡す枠。 */
  private turn = 0
  /** まだ描いていない跡。順に描く。 */
  private readonly todo: ((r: THREE.WebGPURenderer) => void)[] = []
  private readonly stage = new THREE.Scene()
  private readonly lens = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  /** 絵の座標でのまん中と、右・前へどれだけ進むか。 */
  private readonly spot = { at: uniform(new THREE.Vector2()), right: uniform(new THREE.Vector2()), ahead: uniform(new THREE.Vector2()) }
  /** 世界での、足のまん中と向き。 */
  private readonly foot = { at: uniform(new THREE.Vector3()), right: uniform(new THREE.Vector3()), ahead: uniform(new THREE.Vector3()) }
  private readonly dirt = uniform(new THREE.Vector2())
  private readonly quad: THREE.Mesh
  private readonly skin: Record<'wipe' | 'print' | 'height' | 'stamp', THREE.Material>

  constructor() {
    const { spot, foot, dirt } = this,
      paint = (n: N) => vec4(n.mul(dirt), 0, 1),
      q = positionGeometry.xy,
      place = spot.at.add(spot.right.mul(q.x)).add(spot.ahead.mul(q.y)),
      onto = (at: N) => vec4(at.x.mul(2).sub(1), at.y.mul(-2).add(1), 0.5, 1),
      wipe = flat(),
      print = darker(flat()),
      height = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide }),
      stamp = darker(flat())
    wipe.vertexNode = print.vertexNode = onto(place)
    wipe.fragmentNode = vec4(0, 0, 0, 1)
    print.fragmentNode = paint(texture(pawPicture(), varying(q.mul(0.5).add(0.5))).x)

    // 足の座標。x が右、y が前、z が上（m）
    const off = positionGeometry.sub(foot.at),
      p = TSL.vec3(dot(off, foot.right), dot(off, foot.ahead), off.y) as N,
      here = varying(p)
    height.vertexNode = vec4(p.xy.div(HALF * 1.05), p.z.div(DEPTH).oneMinus().sub(0.5), 1)
    height.fragmentNode = vec4(here.z, 0, 0, 1)
    stamp.vertexNode = onto(attribute('soil', 'vec3').xy)
    stamp.fragmentNode = Fn(() => {
      const at = here.xy.div(HALF),
        top = texture(this.above.texture, at.div(1.05).mul(vec2(0.5, -0.5)).add(0.5)).x,
        // 上に別の布が重なっている所には、付かない
        bare = smoothstep(0.005, 0.0025, top.sub(here.z)),
        inside = smoothstep(1, 0.97, max(abs(at.x), abs(at.y)))
      return paint(texture(pawPicture(), at.mul(0.5).add(0.5)).level(0).x.mul(bare).mul(inside))
    })()
    this.skin = { wipe, print, height, stamp }
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), wipe)
    this.quad.frustumCulled = false
  }

  /** この布の左上の角が、絵のどこにあるか。よごれていない布は null。 */
  corner(p: Piece): [number, number] | null {
    const i = this.owners.indexOf(p)
    return i < 0 ? null : [0.02 + (i % 2) * 0.5, 0.02 + (i >> 1) * 0.5]
  }

  /** 布 p の枠を用意する。戻り値は、新しく枠を取ったか（布の材質が読む場所を、合わせ直す必要があるか）。 */
  claim(p: Piece): boolean {
    if (this.owners.includes(p)) return false
    // 空いた枠がなければ、いちばん前によごれた布の枠を使う
    let i = this.owners.indexOf(null)
    if (i < 0) {
      i = this.turn
      this.turn = (this.turn + 1) % CELLS
    }
    this.owners[i] = p
    this.todo.push((r) => {
      this.spot.at.value.set(0.25 + (i % 2) * 0.5, 0.25 + (i >> 1) * 0.5)
      this.spot.right.value.set(0.25, 0)
      this.spot.ahead.value.set(0, 0.25)
      this.draw(r, this.quad, this.skin.wipe, this.target)
    })
    return true
  }

  /** 干してある布に、足あとを 1 つ置く。claim の後に呼ぶ。 */
  print(p: Piece, { x, y, ahead, right }: Spot, dirt: Dirt): void {
    const [cx, cy] = this.corner(p)!
    this.todo.push((r) => {
      this.spot.at.value.set(cx + x * SCALE, cy + y * SCALE)
      this.spot.right.value.fromArray(right).multiplyScalar(HALF * SCALE)
      this.spot.ahead.value.fromArray(ahead).multiplyScalar(HALF * SCALE)
      this.soak(dirt)
      this.draw(r, this.quad, this.skin.print, this.target)
    })
  }

  /** 床で丸まった布に、at を踏んだ足の形を、真上から写す。mesh は布の形で、頂点は世界の座標。claim の後に呼ぶ。 */
  stamp(mesh: THREE.Mesh, at: THREE.Vector3, ahead: THREE.Vector3, right: THREE.Vector3, dirt: Dirt): void {
    const [a, f, s] = [at, ahead, right].map((v) => v.clone())
    this.todo.push((r) => {
      this.foot.at.value.copy(a)
      this.foot.ahead.value.copy(f)
      this.foot.right.value.copy(s)
      this.soak(dirt)
      const o = new THREE.Mesh(mesh.geometry)
      o.frustumCulled = false
      this.draw(r, o, this.skin.height, this.above, true)
      this.draw(r, o, this.skin.stamp, this.target)
    })
  }

  private soak({ grime, amount }: Dirt): void {
    this.dirt.value.set(grime === 'paint' ? amount : 0, grime === 'mud' ? amount : 0)
  }

  /** 洗いたてに戻す。 */
  wash(p: Piece): void {
    const i = this.owners.indexOf(p)
    if (i >= 0) this.owners[i] = null
  }

  private draw(r: THREE.WebGPURenderer, o: THREE.Mesh, skin: THREE.Material, to: THREE.RenderTarget, clear = false): void {
    const was = r.autoClear
    o.material = skin
    this.stage.add(o)
    r.autoClear = clear
    r.setRenderTarget(to)
    r.render(this.stage, this.lens)
    r.setRenderTarget(null)
    r.autoClear = was
    this.stage.remove(o)
  }

  /** 増えた跡を描き足す。町を描く前に、毎回呼ぶ。 */
  write(r: THREE.WebGPURenderer): void {
    for (const draw of this.todo.splice(0)) draw(r)
  }
}
