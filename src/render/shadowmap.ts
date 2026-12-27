import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import { Patches, type Rect } from './patches'
import type { N } from './shading'
import { still } from './still'

const { positionGeometry, uniform, renderGroup, vec4 } = TSL as unknown as Record<string, N>

/** 影の地図の一辺（画素）と、そのなかを分けるタイル。タイル 1 枚が描き直しの単位になる。 */
const SIZE = 8192,
  TILE = 1024,
  N_TILE = SIZE / TILE
/** 近い影の細かさ（m/画素）。地図 1 枚で 60 m 四方。 */
export const NEAR_TEXEL = 60 / SIZE
/** 町の全体と遠景の地図の一辺（画素）。 */
const WIDE = 4096
/** 段の番号。 */
const NEAR = 0,
  TOWN = 1,
  FAR = 2
type Level = typeof NEAR | typeof TOWN | typeof FAR

export interface ShadowMapInfo {
  depth: THREE.DepthTexture
  size: number
  texel: number
}
/** 影を落とす物。rect は、太陽から見た平面での範囲（m）。描く範囲と重なるときだけ描く。farOnly の物は、遠景の地図にだけ描く。 */
export interface Caster {
  object: THREE.Object3D
  rect: Rect
  farOnly: boolean
}
/** 描く範囲が決まるたびに、置く物を選び直すもの（小物）。 */
export interface CasterSet {
  select: (test: (x: number, y: number, z: number, r: number) => boolean) => void
}

/** 奥行きは 16 ビットで持つ。150 m の範囲なら 1 段が 2.3 mm で、影のずらし幅より細かい。見た目は 32 ビットと変わらず、読み出しは半分で済む。 */
function target(size: number): { target: THREE.RenderTarget; depth: THREE.DepthTexture } {
  const depth = new THREE.DepthTexture(size, size, THREE.UnsignedShortType)
  depth.minFilter = depth.magFilter = THREE.NearestFilter
  return { depth, target: new THREE.RenderTarget(size, size, { count: 0, depthTexture: depth }) }
}

/**
 * 太陽の影。3 段の細かさを持つ。
 *   近く … 猫のまわり約 60 m 四方を 7.3 mm/画素で持つ。地図は太陽から見た平面に固定したタイルの敷きつめで、
 *          猫が動くと、はみ出した側のタイルを反対側の新しい場所に使い回す。描き直すのは 1 フレームに 1 枚だけなので、引っかからない。
 *   町   … 遊べる範囲の全体を 1 枚に。はじめに一度だけ描く。
 *   遠景 … まわりの家並みまで。はじめに一度だけ描く。
 */
export class SunShadow {
  readonly scene = new THREE.Scene()
  /** 世界 → 太陽から見た座標（m）。x 右、y 下、z 太陽からの奥行き。 */
  readonly right = new THREE.Vector3()
  readonly down = new THREE.Vector3()
  readonly near: ShadowMapInfo
  readonly town: ShadowMapInfo
  readonly far: ShadowMapInfo
  readonly depth0: number
  readonly range = 150
  readonly farDepth0: number
  readonly farRange = 520
  /** いま正しく描けている近い影の範囲（太陽から見た座標、m）。 */
  readonly valid = uniform(new THREE.Vector4(1, 1, 0, 0)).setGroup(renderGroup)
  readonly townRect: THREE.Vector4
  readonly farRect: THREE.Vector4
  private readonly casters: Caster[] = []
  private readonly sets: CasterSet[] = []
  private readonly camera = new THREE.OrthographicCamera()
  private readonly targets: THREE.RenderTarget[]
  private readonly wipe: THREE.Mesh
  private ox = 0
  private oy = 0
  private filled = false
  private queue: [number, number][] = []
  /** 物の置き場所が変わって、描き直しが要るタイル。 */
  private stale: [number, number][] = []
  /** いま動いている物のまわり。 */
  private readonly live = new Patches()

  constructor(
    private readonly sun: THREE.Vector3,
    box: THREE.Box3,
  ) {
    const up = new THREE.Vector3(0, 1, 0)
    this.right.crossVectors(up, sun).normalize()
    this.down.crossVectors(sun, this.right).normalize().negate()
    const near = target(SIZE),
      town = target(WIDE),
      far = target(WIDE)
    this.targets = [near.target, town.target, far.target]
    const r = this.rectOf(box),
      side = Math.max(r[2] - r[0], r[3] - r[1]) + 2,
      cx = (r[0] + r[2]) / 2,
      cy = (r[1] + r[3]) / 2
    this.townRect = new THREE.Vector4(cx - side / 2, cy - side / 2, cx + side / 2, cy + side / 2)
    this.farRect = new THREE.Vector4(cx - 185, cy - 185, cx + 185, cy + 185)
    this.near = { depth: near.depth, size: SIZE, texel: NEAR_TEXEL }
    this.town = { depth: town.depth, size: WIDE, texel: side / WIDE }
    this.far = { depth: far.depth, size: WIDE, texel: 370 / WIDE }
    const mid = box.getCenter(new THREE.Vector3()).dot(sun)
    this.depth0 = mid + this.range * 0.5
    this.farDepth0 = mid + this.farRange * 0.5
    this.camera.coordinateSystem = THREE.WebGPUCoordinateSystem
    this.camera.matrixAutoUpdate = false
    // タイルを塗り直す前に、奥行きを一番遠くへ戻す板
    const m = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, depthFunc: THREE.AlwaysDepth })
    m.vertexNode = vec4(positionGeometry.xy, 1, 1)
    m.colorNode = vec4(1)
    this.wipe = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), m)
    this.wipe.frustumCulled = false
    this.wipe.userData.d = -1 // 並べ替えで必ず先頭にする
    this.scene.add(this.wipe)
    this.scene.matrixWorldAutoUpdate = false
  }

  /** 箱を太陽から見た平面に写した範囲。 */
  rectOf(b: THREE.Box3): Rect {
    const c = b.getCenter(new THREE.Vector3()),
      h = b.getSize(new THREE.Vector3()).multiplyScalar(0.5),
      e = (a: THREE.Vector3) => Math.abs(a.x) * h.x + Math.abs(a.y) * h.y + Math.abs(a.z) * h.z
    const x = c.dot(this.right),
      y = c.dot(this.down),
      ex = e(this.right),
      ey = e(this.down)
    return [x - ex, y - ey, x + ex, y + ey]
  }

  add(object: THREE.Object3D, box: THREE.Box3, farOnly = false): void {
    object.frustumCulled = false
    object.updateMatrixWorld(true)
    this.casters.push({ object, rect: this.rectOf(box), farOnly })
    this.scene.add(object)
  }

  addSet(set: CasterSet): void {
    this.sets.push(set)
  }

  /** 1 つの段の地図の、左上が px, py で幅 w、高さ h の所（画素）に、area の範囲を描く。 */
  private draw(r: THREE.WebGPURenderer, level: Level, area: Rect, px: number, py: number, w: number, h = w): void {
    const [x0, y0, x1, y1] = area,
      far = level === FAR,
      d0 = far ? this.farDepth0 : this.depth0,
      range = far ? this.farRange : this.range
    const c = this.camera,
      s = this.sun,
      up = this.down.clone().negate()
    c.left = x0
    c.right = x1
    c.top = -y0
    c.bottom = -y1
    c.near = 0
    c.far = range
    c.matrix.makeBasis(this.right, up, s).setPosition(s.x * d0, s.y * d0, s.z * d0)
    c.matrixWorld.copy(c.matrix)
    c.matrixWorldInverse.copy(c.matrix).invert()
    c.updateProjectionMatrix()
    for (const { object, rect, farOnly } of this.casters)
      object.visible = (far || !farOnly) && rect[0] < x1 && rect[2] > x0 && rect[1] < y1 && rect[3] > y0
    const R = this.right,
      D = this.down
    for (const q of this.sets)
      q.select((x, y, z, rad) => {
        const a = x * R.x + y * R.y + z * R.z,
          b = x * D.x + y * D.y + z * D.z
        return a + rad > x0 && a - rad < x1 && b + rad > y0 && b - rad < y1
      })
    // 近くの地図は一部だけを描き直すので、全体は消さず、板でその場所だけを塗りつぶす
    const part = level === NEAR,
      t = this.targets[level],
      clear = r.autoClear
    this.wipe.visible = part
    t.viewport.set(px, py, w, h)
    r.autoClear = !part
    r.setRenderTarget(t)
    r.render(this.scene, c)
    r.setRenderTarget(null)
    r.autoClear = clear
  }

  /** 動かない 2 段を描く。 */
  bakeStatic(r: THREE.WebGPURenderer): void {
    this.draw(r, TOWN, this.townRect.toArray(), 0, 0, WIDE)
    this.draw(r, FAR, this.farRect.toArray(), 0, 0, WIDE)
  }

  /** 近い影の、x0, y0 から x1, y1 まで（太陽から見た平面の画素）を描く。地図は敷きつめなので、端をまたぐ所で分ける。 */
  private patch(r: THREE.WebGPURenderer, x0: number, y0: number, x1: number, y1: number): void {
    const e = NEAR_TEXEL,
      m = SIZE - 1
    for (let y = y0, yn = y0; y < y1; y = yn) {
      yn = Math.min(y1, (Math.floor(y / SIZE) + 1) * SIZE)
      for (let x = x0, xn = x0; x < x1; x = xn) {
        xn = Math.min(x1, (Math.floor(x / SIZE) + 1) * SIZE)
        this.draw(r, NEAR, [x * e, y * e, xn * e, yn * e], x & m, y & m, xn - x, yn - y)
      }
    }
  }
  private tile(r: THREE.WebGPURenderer, i: number, j: number): void {
    this.patch(r, i * TILE, j * TILE, (i + 1) * TILE, (j + 1) * TILE)
  }

  private window(x0: number, y0: number, x1: number, y1: number): void {
    const s = TILE * NEAR_TEXEL
    this.valid.value.set(x0 * s, y0 * s, x1 * s, y1 * s)
  }

  /** 影を落とす物が、p から半径 r の中で変わった。近い影のうち、そこに掛かるタイルを、あとで描き直す。 */
  refresh(p: THREE.Vector3, r: number): void {
    const s = TILE * NEAR_TEXEL,
      x = p.dot(this.right),
      y = p.dot(this.down)
    for (let j = Math.floor((y - r) / s); j <= Math.floor((y + r) / s); j++)
      for (let i = Math.floor((x - r) / s); i <= Math.floor((x + r) / s); i++)
        if (!this.stale.some(([a, b]) => a === i && b === j)) this.stale.push([i, j])
  }

  /** p から半径 r の中で、影を落とす物が動いている。動いている間、毎フレーム呼ぶ。次に描くときに、その場所だけを描き直す。 */
  track(p: THREE.Vector3, r: number): void {
    const x = p.dot(this.right),
      y = p.dot(this.down)
    this.live.add([x - r, y - r, x + r, y + r])
  }

  /** 毎フレーム呼ぶ。p は見ている位置。 */
  follow(r: THREE.WebGPURenderer, p: THREE.Vector3): void {
    this.scroll(r, p)
    const lo = (v: number, o: number) => Math.max(Math.floor(v / NEAR_TEXEL), o * TILE),
      hi = (v: number, o: number) => Math.min(Math.ceil(v / NEAR_TEXEL), (o + N_TILE) * TILE)
    for (const [x0, y0, x1, y1] of this.live.take()) this.patch(r, lo(x0, this.ox), lo(y0, this.oy), hi(x1, this.ox), hi(y1, this.oy))
  }

  /** 近い影の地図を、見ている位置に合わせてずらし、変わったタイルを 1 枚ずつ描き直す。 */
  private scroll(r: THREE.WebGPURenderer, p: THREE.Vector3): void {
    const s = TILE * NEAR_TEXEL,
      tx = p.dot(this.right) / s - N_TILE / 2,
      ty = p.dot(this.down) / s - N_TILE / 2
    if (!this.filled || Math.abs(tx - this.ox) > 2 || Math.abs(ty - this.oy) > 2) {
      // はじめと、遠くへ飛んだとき（試験や出直し）は、全部を描く
      this.ox = Math.round(tx)
      this.oy = Math.round(ty)
      this.queue = []
      this.stale = []
      this.live.clear()
      this.filled = true
      for (let j = 0; j < N_TILE; j++) for (let i = 0; i < N_TILE; i++) this.tile(r, this.ox + i, this.oy + j)
      this.window(this.ox, this.oy, this.ox + N_TILE, this.oy + N_TILE)
      return
    }
    if (!this.queue.length) {
      const dx = tx - this.ox > 0.6 ? 1 : tx - this.ox < -0.6 ? -1 : 0,
        dy = ty - this.oy > 0.6 ? 1 : ty - this.oy < -0.6 ? -1 : 0
      if (dx || dy) {
        const ox = this.ox,
          oy = this.oy,
          nx = ox + dx,
          ny = oy + dy
        for (let j = 0; j < N_TILE; j++)
          for (let i = 0; i < N_TILE; i++) {
            const x = nx + i,
              y = ny + j
            if (x < ox || x >= ox + N_TILE || y < oy || y >= oy + N_TILE) this.queue.push([x, y])
          }
        this.ox = nx
        this.oy = ny
        // 描き足しているあいだは、前と後の両方に入っている所だけを使う（外は町の 1 枚で補う）
        this.window(Math.max(ox, nx), Math.max(oy, ny), Math.min(ox, nx) + N_TILE, Math.min(oy, ny) + N_TILE)
      }
    }
    const q = this.queue.shift()
    if (q) {
      this.tile(r, q[0], q[1])
      if (!this.queue.length) this.window(this.ox, this.oy, this.ox + N_TILE, this.oy + N_TILE)
      return
    }
    // 地図から外れたタイルは、入り直すときに描かれるので飛ばす
    const old = this.stale.shift()
    if (old && old[0] >= this.ox && old[0] < this.ox + N_TILE && old[1] >= this.oy && old[1] < this.oy + N_TILE)
      this.tile(r, old[0], old[1])
  }
}

/** 動かない物を影の地図に描くための材質。葉は透過の形で抜く。はじめに送った行列と並びを使い続けるので、置き場所の変わる物には movingDepth を使う。 */
export function depthMaterial(alpha: N | null, position: N | null, side: THREE.Side = THREE.DoubleSide): THREE.MeshBasicNodeMaterial {
  const m = still(new THREE.MeshBasicNodeMaterial({ side }))
  m.colorNode = vec4(1, 1, 1, alpha ?? 1)
  if (alpha) m.alphaTest = 0.4
  if (position) m.positionNode = position
  return m
}

/** 置き場所や並びの変わる物を、影の地図に描くための材質。 */
export function movingDepth(position: N | null = null): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide })
  if (position) m.positionNode = position
  return m
}
