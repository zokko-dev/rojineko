import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import type { N, Shading } from '../render/shading'
import { depthMaterial } from '../render/shadowmap'
import type { Town } from '../render/world'
import type { Grime } from './feet'
import type { Heap } from './heap'
import type { Laundry, Piece } from './laundry'
import { PAINT } from './paint'
import { SCALE, Soiled, nearest, spotOn } from './soiled'
import { MUD } from './stains'

const {
  attribute,
  abs,
  faceDirection,
  float,
  max,
  min,
  mix,
  normalWorldGeometry,
  normalize,
  positionGeometry,
  positionLocal,
  select,
  sin,
  smoothstep,
  texture,
  varying,
  vec3,
} = TSL as unknown as Record<string, N>

/** 干してある布の、升目の数。 */
const COLS = 16,
  ROWS = 14
/** 布 1 枚のまわり。視野に入っているかを調べるのに使う。 */
const AROUND = new THREE.Sphere()

/** 布の頂点の入れ物。tint は色と、風で揺れる度合い（負なら落ちた布で、大きさがしわの細かさ）。 */
class Sheet {
  readonly geo = new THREE.BufferGeometry()
  readonly pos: Float32Array
  readonly nor: Float32Array
  readonly tint: Float32Array
  /** 丸まった布の、表と裏の暗がりと、細かいしわの強さ（0〜1）。 */
  readonly fold: Float32Array
  /** 汚れの絵の座標と、汚れているか（0・1）。 */
  readonly soil: Float32Array
  /** 布の幅と丈（m）。縁までの距離を、画素ごとに求めるのに使う。 */
  readonly span: Float32Array

  /** heap を渡すと、その計算の結果をそのまま描く。 */
  constructor(verts: number, index: number[], heap?: Heap) {
    this.pos = heap?.pos ?? new Float32Array(verts * 3)
    this.nor = heap?.nor ?? new Float32Array(verts * 3)
    this.tint = new Float32Array(verts * 4)
    this.fold = heap?.shade ?? new Float32Array(verts * 3)
    this.span = new Float32Array(verts * 2)
    this.soil = new Float32Array(verts * 3)
    const uv = new Float32Array(verts * 2)
    for (const [k, a, n] of [
      ['position', this.pos, 3],
      ['normal', this.nor, 3],
      ['uv', uv, 2],
      ['tint', this.tint, 4],
      ['fold', this.fold, 3],
      ['span', this.span, 2],
      ['soil', this.soil, 3],
    ] as const)
      this.geo.setAttribute(k, new THREE.BufferAttribute(a, n))
    this.geo.setIndex(index)
  }
  /** k 番目の頂点の、布の上での場所（m）。 */
  lay(k: number, x: number, y: number, { width, height }: Piece): void {
    ;(this.geo.getAttribute('uv') as THREE.BufferAttribute).setXY(k, x, y)
    this.span.set([width, height], k * 2)
  }
  /** from 番目から count 個の頂点が、汚れの絵のどこを読むか。corner は布の左上の角で、null なら汚れていない。 */
  stain(corner: [number, number] | null, from = 0, count = this.soil.length / 3): void {
    const uv = this.geo.getAttribute('uv')
    for (let k = from; k < from + count; k++)
      this.soil.set(corner ? [corner[0] + uv.getX(k) * SCALE, corner[1] + uv.getY(k) * SCALE, 1] : [0, 0, 0], k * 3)
    this.geo.getAttribute('soil').needsUpdate = true
  }
  /** 位置を書き終えた升目（from 番目の頂点から、cols × rows 個）の、向きを求める。 */
  face(from: number, cols: number, rows: number): void {
    const { pos, nor } = this,
      at = (i: number, j: number, c: number) =>
        pos[(from + Math.min(rows - 1, Math.max(0, j)) * cols + Math.min(cols - 1, Math.max(0, i))) * 3 + c]
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < cols; i++) {
        const [ax, ay, az] = [0, 1, 2].map((c) => at(i + 1, j, c) - at(i - 1, j, c)),
          [bx, by, bz] = [0, 1, 2].map((c) => at(i, j + 1, c) - at(i, j - 1, c)),
          x = by * az - bz * ay,
          y = bz * ax - bx * az,
          z = bx * ay - by * ax,
          l = Math.hypot(x, y, z) || 1,
          o = (from + j * cols + i) * 3
        nor[o] = x / l
        nor[o + 1] = y / l
        nor[o + 2] = z / l
      }
  }
  /** 書き換えた値を送り直す。 */
  sent(keys: string[]): void {
    for (const k of keys) this.geo.getAttribute(k).needsUpdate = true
  }
}

/** 升目の三角形。 */
const cells = (cols: number, rows: number, from = 0): number[] => {
  const out: number[] = []
  for (let j = 0; j < rows - 1; j++)
    for (let i = 0; i < cols - 1; i++) {
      const a = from + j * cols + i
      out.push(a, a + cols, a + cols + 1, a, a + cols + 1, a + 1)
    }
  return out
}

/** 4 点を通るなめらかな曲線の、まん中の 2 点の間の値。 */
const between = (a: number, b: number, c: number, d: number): number => (9 * (b + c) - a - d) / 16

/** 触られた布 1 枚。done は、止まった形を描き終えたか、off は、洗濯ばさみが外れたことがあるか。 */
interface Loose {
  sheet: Sheet
  mesh: THREE.Mesh
  cast: THREE.Mesh
  heap: Heap | null
  done: boolean
  off: boolean
}

/** 洗濯物を描く。触られていない布は、まとめて 1 回で描く。 */
export class Washing {
  readonly group = new THREE.Group()
  private readonly hung: Sheet
  private readonly hungMesh: THREE.Mesh
  private readonly hungCast: THREE.Mesh
  private readonly material: THREE.Material
  private readonly dark: THREE.Material
  private readonly loose = new Map<Piece, Loose>()
  private taken = ''
  /** 布に付いた、ペンキや泥の跡。 */
  private readonly soiled = new Soiled()

  constructor(
    private readonly town: Town,
    private readonly laundry: Laundry,
  ) {
    const n = COLS * ROWS,
      p = new THREE.Vector3()
    town.early.push((r) => this.soiled.write(r))
    this.material = this.cloth(town.shading)
    this.dark = depthMaterial(null, null)
    this.hung = new Sheet(
      laundry.list.length * n,
      laundry.list.flatMap((_, k) => cells(COLS, ROWS, k * n)),
    )
    laundry.list.forEach((w, k) => {
      for (let j = 0; j < ROWS; j++)
        for (let i = 0; i < COLS; i++) {
          const o = k * n + j * COLS + i,
            v = j / (ROWS - 1)
          w.rest(i / (COLS - 1), v, p).toArray(this.hung.pos, o * 3)
          this.hung.tint.set([...w.def.color, v], o * 4)
          this.hung.lay(o, (i / (COLS - 1)) * w.width, v * w.height, w)
        }
      this.hung.face(k * n, COLS, ROWS)
    })
    this.hungMesh = this.mesh(this.hung.geo, this.material)
    this.hungCast = this.mesh(this.hung.geo, this.dark)
    this.group.add(this.hungMesh)
    town.shadow.scene.add(this.hungCast)
    town.shadow.addSet({ select: () => {} })
    this.hang()
  }

  private mesh(g: THREE.BufferGeometry, m: THREE.Material): THREE.Mesh {
    const o = new THREE.Mesh(g, m)
    o.frustumCulled = o.matrixAutoUpdate = false
    return o
  }

  private cloth(S: Shading): THREE.Material {
    const tint = varying(attribute('tint', 'vec4')),
      sway = attribute('tint', 'vec4').w,
      fold = varying(attribute('fold', 'vec3')),
      span = varying(attribute('span', 'vec2')),
      m = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide }),
      q = S.uv0,
      n0 = normalize(normalWorldGeometry).mul(faceDirection).toVar(),
      // 丸まった布で 1
      rumple = fold.z,
      hollow = select(faceDirection.greaterThan(0), fold.x, fold.y),
      behind = select(faceDirection.greaterThan(0), fold.y, fold.x),
      // 織り目と、指の幅ほどの細かいしわ
      weave = sin(q.x.mul(900))
        .mul(sin(q.y.mul(900)))
        .mul(0.03)
        .add(1),
      crease = S.noise(q.mul(1.9).add(tint.x)).xyz.sub(0.5),
      fine = S.noise(q.mul(6.1)).xyz.sub(0.5),
      // 縁を 2 cm 折り返した、縫い目の筋
      edge = min(min(q.x, span.x.sub(q.x)), min(q.y, span.y.sub(q.y))),
      seam = smoothstep(0.0035, 0.0005, abs(edge.sub(0.02))),
      stitch = sin(q.x.add(q.y).mul(1500)).mul(0.5).add(0.5),
      // 丸まった布には、平らな面どうしが鋭く折れ合う、細かい折りじわが重なる
      facet = (k: number, seed: number) => smoothstep(0.45, 0.55, S.noise(q.mul(k).add(tint.x.mul(3).add(seed))).xyz).sub(0.5),
      creased = facet(1.7, 0).mul(0.07).add(facet(4.3, 0.4).mul(0.07)),
      normal = normalize(n0.add(mix(crease.mul(0.12).add(fine.mul(0.05)), creased, rumple))),
      soil = varying(attribute('soil', 'vec3')),
      dirt = texture(this.soiled.target.texture, soil.xy).xy.mul(soil.z),
      // まわりへしみた湿り気。粗く縮めた絵を読むと、跡より少し広い
      damp = texture(this.soiled.target.texture, soil.xy).level(4).xy.mul(soil.z),
      // 糸の目としわでかすれ、薄い汚れほど、かすれた所が多く、色も浅い
      rag = fine.x.mul(0.3).add(crease.y.mul(0.16)).add(0.15),
      stained = (d: N) =>
        smoothstep(rag, rag.add(0.18), d)
          .mul(smoothstep(0.03, 0.12, d))
          .mul(d.mul(0.5).add(0.5)),
      paint = stained(dirt.x),
      mud = stained(dirt.y).mul(0.86),
      clean = tint.xyz
        .mul(weave)
        // 地面の土ぼこりが付いて、干してあるときより少しくすむ
        .mul(mix(vec3(1), vec3(0.74, 0.725, 0.69), rumple))
        .mul(seam.mul(stitch.mul(0.3).add(0.12)).oneMinus())
        .mul(damp.x.mul(0.22).add(damp.y.mul(0.3)).oneMinus()),
      albedo = mix(mix(clean, vec3(...MUD).mul(2.4), mud), vec3(...PAINT.color).mul(weave.mul(0.46)), paint).toVar()
    m.name = 'washing'
    m.positionNode = S.offset(S.sway(positionLocal, max(sway, 0).mul(max(sway, 0)).mul(0.09), 0.9))
    m.colorNode = S.shade({
      albedo,
      rough: float(0.9),
      normal,
      geo: n0,
      ao: smoothstep(0.3, 1, hollow).mul(0.82).oneMinus(),
      // 折り目の奥には、日が入りにくい
      sun: smoothstep(0.62, 0.98, hollow).mul(0.6).oneMinus(),
      // 裏が開けている所ほど、日が透ける。汚れの付いた所は、ほとんど通さない
      translucency: albedo.mul(mix(float(0.55), behind.oneMinus().mul(0.5), rumple)).mul(max(paint, mud).mul(0.8).oneMinus()),
      bias: 2.5,
      // 丸まった布では、すぐ下の重なりの影を拾って斑にならないよう、日の側へ少し離れた所で調べる
      sunAt: varying(positionGeometry).add(S.sunDir.mul(rumple.mul(0.02))),
    })
    return m
  }

  /** 触られていない布だけの、三角形の並びを作り直す。 */
  private hang(): void {
    const idx: number[] = []
    this.laundry.list.forEach((p, k) => {
      if (!p.cloth) idx.push(...cells(COLS, ROWS, k * COLS * ROWS))
    })
    // 並びの入れ物は使い回し、使う長さだけを変える
    const index = this.hung.geo.index!
    ;(index.array as Uint16Array).set(idx)
    index.needsUpdate = true
    this.hung.geo.setDrawRange(0, idx.length)
    this.hungMesh.visible = this.hungCast.visible = idx.length > 0
  }

  /** 布 p のまわりの影を描き直す。moving は、動いている間、毎コマ描き直すときに true。 */
  private near(p: Piece, moving = false): void {
    const c = new THREE.Vector3(),
      r = Math.max(p.width, p.height) * 0.75
    if (p.body) p.body.middle(c)
    else
      c.copy(p.top)
        .addScaledVector(p.along, p.width / 2)
        .setY(p.top.y - p.height / 2)
    if (moving) this.town.shadow.track(c, r)
    else this.town.shadow.refresh(c, r)
  }

  /** eye はカメラの位置。 */
  update(eye: THREE.Vector3, frustum: THREE.Frustum): void {
    // 画面の外か、塀や家に隠れていれば描かない
    this.hungMesh.visible =
      this.hungCast.visible &&
      this.laundry.list.some(
        (p) => !p.cloth && p.top.distanceTo(eye) < 75 && frustum.intersectsSphere(AROUND.set(p.top, 2.5)) && this.town.sees(p.top),
      )
    const { list } = this.laundry,
      now = list.map((p) => (p.heap ? 2 : p.cloth ? 1 : 0)).join('')
    if (now !== this.taken) {
      list.forEach((p, i) => {
        const l = this.loose.get(p)
        if (l && (!p.cloth || l.heap !== p.heap)) {
          this.group.remove(l.mesh)
          this.town.shadow.scene.remove(l.cast)
          l.sheet.geo.dispose()
          this.loose.delete(p)
          if (!p.cloth) {
            // 外れた布は、誰も見ていない間に、洗って干し直される。はためいただけなら、跡は残る
            if (l.off) this.soiled.wash(p)
            this.hung.stain(this.soiled.corner(p), i * COLS * ROWS, COLS * ROWS)
          }
          this.near(p)
        }
        if (p.cloth && !this.loose.has(p)) this.loose.set(p, this.make(p))
      })
      this.taken = now
      this.hang()
      this.cover()
    }
    for (const [p, l] of this.loose) {
      const at = l.heap?.mid ?? p.top
      l.mesh.visible = at.distanceTo(eye) < 75 && frustum.intersectsSphere(AROUND.set(at, l.heap ? 1.3 : 2.5)) && this.town.sees(at)
      l.off ||= this.laundry.off(p)
      const moving = this.laundry.moving(p)
      if (!moving && l.done) continue
      if (l.heap) l.sheet.sent(['position', 'normal', 'fold'])
      else this.write(p, l.sheet)
      this.near(p, moving)
      l.done = !moving
      this.cover()
    }
  }

  /** 丸まった布の下の草を寝かせる。 */
  private cover(): void {
    const { covers, covered } = this.town.shading,
      heaps = [...this.loose.values()].flatMap(({ heap }) => heap ?? []).slice(-covers.length / 3)
    for (const c of covers) c.w = 0
    heaps.forEach((h, i) => h.spread(covers.slice(i * 3, i * 3 + 3)))
    covered.value = heaps.length * 3
  }

  /** 足の下にある、床に落ちて丸まった布。なければ null。 */
  under(at: THREE.Vector3): Piece | null {
    for (const [p, { heap }] of this.loose) if (heap && heap.distance(at) < 0.2 && heap.over(at) !== null) return p
    return null
  }

  /** 丸まった布 p の、at の所を踏んだ跡を付ける。ahead・right は、足の前と右の向き。 */
  stamp(p: Piece, at: THREE.Vector3, ahead: THREE.Vector3, right: THREE.Vector3, grime: Grime, amount: number): void {
    const { heap, mesh } = this.loose.get(p)!
    if (!heap) return
    this.claim(p)
    // 白い布は、薄い汚れでもよく目立つ
    this.soiled.stamp(mesh, at.clone().setY(heap.over(at) ?? at.y), ahead, right, { grime, amount: amount ** 0.35 })
  }

  /** 布 p の、汚れの絵の枠を用意する。 */
  private claim(p: Piece): void {
    if (!this.soiled.claim(p)) return
    // 枠を明け渡した布があるかもしれないので、すべての布で読む所を合わせ直す
    this.laundry.list.forEach((q, i) => this.hung.stain(this.soiled.corner(q), i * COLS * ROWS, COLS * ROWS))
    for (const [q, l] of this.loose) l.sheet.stain(this.soiled.corner(q))
  }

  /** 前足ではたいた所に、足の裏の汚れを付ける。at は肩、dir は出した向き。 */
  slap(at: THREE.Vector3, dir: THREE.Vector3, reach: number, grime: Grime, amount: number): void {
    const end = at.clone().addScaledVector(dir, reach * 0.8),
      right = new THREE.Vector3(-dir.z, 0, dir.x).normalize()
    for (const [p, { heap }] of this.loose) {
      if (heap) {
        if (heap.distance(end) < 0.12) return this.stamp(p, end, new THREE.Vector3(dir.x, 0, dir.z).normalize(), right, grime, amount)
        continue
      }
      const k = nearest(p.cloth!, end, 0.17)
      if (k === null) continue
      this.claim(p)
      return this.soiled.print(p, spotOn(p.cloth!, k, end, UP, right), { grime, amount: amount ** 0.35 })
    }
  }

  private make(p: Piece): Loose {
    const { heap } = p,
      { nx, ny } = heap ?? p.cloth!,
      // 粗い布は、間に点を足して、倍の細かさの面にする
      cols = heap ? nx : nx * 2 - 1,
      rows = heap ? ny : ny * 2 - 1,
      sheet = new Sheet(cols * rows, cells(cols, rows), heap ?? undefined)
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < cols; i++) {
        const k = j * cols + i
        sheet.lay(k, (i / (cols - 1)) * p.width, (j / (rows - 1)) * p.height, p)
        sheet.tint.set(p.def.color, k * 4)
      }
    const mesh = this.mesh(sheet.geo, this.material),
      cast = this.mesh(sheet.geo, this.dark)
    this.group.add(mesh)
    this.town.shadow.scene.add(cast)
    sheet.stain(this.soiled.corner(p))
    return { sheet, mesh, cast, heap, done: false, off: heap !== null }
  }

  /** 計算した点の間をなめらかにつないで、倍の細かさの面にする。 */
  private write(p: Piece, s: Sheet): void {
    const { nx, ny, pos } = p.cloth!,
      cols = nx * 2 - 1,
      rows = ny * 2 - 1,
      P = s.pos
    for (let c = 0; c < 3; c++) {
      // 横の向きに、点と、点の間
      for (let j = 0; j < ny; j++) {
        const at = (i: number) => pos[(j * nx + Math.min(nx - 1, Math.max(0, i))) * 3 + c]
        for (let i = 0; i < nx; i++) {
          P[(j * 2 * cols + i * 2) * 3 + c] = at(i)
          if (i + 1 < nx) P[(j * 2 * cols + i * 2 + 1) * 3 + c] = between(at(i - 1), at(i), at(i + 1), at(i + 2))
        }
      }
      // 縦の向きの、間の段
      for (let i = 0; i < cols; i++) {
        const at = (j: number) => P[(Math.min(ny - 1, Math.max(0, j)) * 2 * cols + i) * 3 + c]
        for (let j = 0; j + 1 < ny; j++) P[((j * 2 + 1) * cols + i) * 3 + c] = between(at(j - 1), at(j), at(j + 1), at(j + 2))
      }
    }
    // 干してある間は、風で揺れる
    for (let k = 0; k < cols * rows; k++)
      s.tint[k * 4 + 3] = p.pegs.length ? (Math.floor(k / cols) / (rows - 1)) * (p.hits < 2 ? 1 : 0.35) : 0
    s.face(0, cols, rows)
    s.sent(['position', 'normal', 'tint'])
  }
}
const UP = new THREE.Vector3(0, 1, 0)
