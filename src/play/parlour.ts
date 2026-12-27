import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import type { N, Shading } from '../render/shading'
import type { Town } from '../render/world'
import type { Body } from './body'
import { BOOK, type Books } from './books'
import { BOARD, BOWL, LINE, STONE, type Goban } from './goban'
import { PAIL, type Pails } from './pails'
import type { PropLook } from './potted'
import type { Caster } from './shadow'
import { solid } from './solid'
import { Swarm, swarmBefore, swarmNormal, swarmNow } from './swarm'

const {
  abs,
  atan,
  float,
  floor,
  fract,
  instanceIndex,
  length,
  max,
  mix,
  normalGeometry,
  normalize,
  positionGeometry,
  select,
  sin,
  smoothstep,
  step,
  varying,
  vec2,
  vec3,
} = TSL as unknown as Record<string, N>
const ONE = new THREE.Vector3(1, 1, 1)
const pose = (pos: THREE.Vector3, rot: THREE.Quaternion): THREE.Matrix4 => new THREE.Matrix4().compose(pos, rot, ONE)

/** 碁石。まん中がふくらんだ、平たい玉。 */
function stone(): THREE.BufferGeometry {
  return new THREE.SphereGeometry(STONE.r, 18, 10).scale(1, STONE.h / STONE.r, 1)
}
/** 碁笥。胴のふくらんだ、口の開いた木の器。原点は高さのまん中。 */
function bowl(): THREE.BufferGeometry {
  const { r0, r1, h } = BOWL
  return new THREE.LatheGeometry(
    [
      [0, -h],
      [r0 * 0.92, -h],
      [r0, -h * 0.94],
      [r1 * 1.02, -h * 0.35],
      [r1 * 1.05, h * 0.1],
      [r1 * 0.96, h * 0.72],
      [r1 * 0.88, h * 0.97],
      [r1 * 0.85, h],
      [r1 * 0.8, h * 0.95],
      [r1 * 0.86, h * 0.5],
      [r1 * 0.8, h * 0.2],
      [0, h * 0.1],
    ].map(([r, y]) => new THREE.Vector2(r, y)),
    40,
  )
}

/** 縁台の碁盤と、銭湯の桶と、棚から落ちた本を描く。同じ形はまとめて 1 回で描く。 */
export class Parlour {
  readonly group = new THREE.Group()
  private readonly sets: {
    swarm: Swarm
    owner: { dirty: boolean }
    show: () => [all: THREE.Matrix4[], still: THREE.Matrix4[], spots: THREE.Vector3[]]
    was: string
  }[] = []
  /** 影を落とす物。小さな碁石は入れない。本は、棚から落ちた物だけ。 */
  private solids: Body[] = []
  private books: Books['list'] = []
  private asleep = -1

  static async load(town: Town, look: PropLook, goban: Goban, pails: Pails, books: Books): Promise<Parlour> {
    const [{ geometry, skin }] = look.shape('tub'),
      p = new Parlour(town),
      S = town.shading,
      box = new THREE.Box3().setFromBufferAttribute(geometry.getAttribute('position') as THREE.BufferAttribute),
      size = box.getSize(new THREE.Vector3()),
      // 町の木桶を縮めて、伏せる
      pail = geometry
        .clone()
        .translate(0, -size.y / 2, 0)
        .scale((PAIL.r0 * 2) / size.x, (-PAIL.h * 2) / size.y, (-PAIL.r0 * 2) / size.z)
    const bodies = [goban.board],
      still = (l: { asleep: boolean; pos: THREE.Vector3; rot: THREE.Quaternion }[]) =>
        l.filter((b) => b.asleep).map((b) => pose(b.pos, b.rot))
    p.add(new Swarm(town, new THREE.BoxGeometry(BOARD.x * 2, BOARD.y * 2, BOARD.z * 2, 1, 1, 1), kaya(S), 1), goban, () => [
      bodies.map((b) => pose(b.pos, b.rot)),
      still(bodies),
      bodies.map((b) => b.pos),
    ])
    p.add(new Swarm(town, bowl(), chestnut(S), 2), goban, () => [
      goban.bowls.map((b) => pose(b.pos, b.rot)),
      still(goban.bowls),
      goban.bowls.map((b) => b.pos),
    ])
    for (const black of [true, false]) {
      const list = goban.stones.filter((s) => s.black === black)
      p.add(new Swarm(town, stone(), shell(S, black), list.length), goban, () => [
        list.map((s) => pose(s.pos, s.rot)),
        list.filter((s) => s.still && (!s.host || s.host.asleep)).map((s) => pose(s.pos, s.rot)),
        list.map((s) => s.pos),
      ])
    }
    const tubs = pails.list.map((q) => q.body)
    p.add(new Swarm(town, pail, await look.crowd(skin), tubs.length), pails, () => [
      tubs.map((b) => pose(b.pos, b.rot)),
      still(tubs),
      tubs.map((b) => b.pos),
    ])
    p.add(new Swarm(town, new THREE.BoxGeometry(BOOK.x * 2, BOOK.y * 2, BOOK.z * 2), bound(S), books.list.length), books, () => {
      const out = books.list.filter((b) => b.out).map((b) => b.body)
      return [out.map((b) => pose(b.pos, b.rot)), still(out), out.map((b) => b.pos)]
    })
    p.solids = [...bodies, ...goban.bowls, ...tubs]
    p.books = books.list
    p.update(new THREE.Vector3(0, -99, 0), new THREE.Frustum())
    for (const { swarm } of p.sets) swarm.mesh.userData.later = true
    return p
  }

  private constructor(private readonly town: Town) {}

  private add(swarm: Swarm, owner: { dirty: boolean }, show: Parlour['sets'][number]['show']): void {
    this.sets.push({ swarm, owner, show, was: '' })
    this.group.add(swarm.mesh)
  }

  /** eye はカメラの位置。 */
  update(eye: THREE.Vector3, frustum: THREE.Frustum): void {
    let asleep = 0
    for (const b of this.solids) if (b.asleep) asleep++
    for (const { out, body } of this.books) if (out && body.asleep) asleep++
    // 止まった知らせは持ち主から来ないので、止まっている数の変化で気づく
    if (asleep !== this.asleep) for (const s of this.sets) s.owner.dirty = true
    this.asleep = asleep
    for (const s of this.sets) {
      if (!s.owner.dirty) continue
      const [all, still, spots] = s.show()
      s.swarm.show(all, still)
      // 止まった・動き出したときだけ、影の地図を描き直す
      const now = `${still.length}/${all.length}`
      if (now === s.was && still.length === all.length && all.length) continue
      if (now !== s.was) for (const p of spots) this.town.shadow.refresh(p, 0.25)
      s.was = now
    }
    for (const s of this.sets) s.owner.dirty = false
    for (const { swarm } of this.sets) swarm.cull(eye, frustum)
  }

  /** eye はカメラの位置。 */
  casters(out: Caster[], eye: THREE.Vector3): void {
    const add = ({ pos, rot, reach, shape, asleep }: Body) => {
      // 止まった物は、影の地図に描いてあるので、近くで見る足もとの暗がりだけ
      if (shape.kind === 'hull' || (asleep && pos.distanceToSquared(eye) > 9)) return
      out.push({ pos, rot, reach, shape, dark: asleep ? 1.4 : 1.1, resting: asleep })
    }
    this.solids.forEach(add)
    for (const b of this.books) if (b.out) add(b.body)
  }
}

/** Swarm で描く材質の、共通の仕上げ。 */
function crowd(S: Shading, name: string, o: { albedo: N; rough: N; normal?: N }): THREE.Material {
  const n = normalize(swarmNormal),
    m = solid(name, S.shade({ albedo: o.albedo, rough: o.rough, normal: o.normal ? normalize(n.add(o.normal)) : n, geo: n, bias: 1.3 }))
  m.positionNode = S.place(swarmNow, swarmBefore)
  return m
}

/** 碁盤の板。上の面に、墨の線と星がある。 */
function kaya(S: Shading): THREE.Material {
  const p = varying(positionGeometry),
    n = varying(normalGeometry),
    grain = S.noise(vec2(p.x.mul(9), p.z.mul(0.55).add(p.y.mul(3)))),
    fine = S.noise(vec2(p.x.mul(34), p.z.mul(1.1))),
    wood = mix(vec3(0.58, 0.36, 0.145), vec3(0.42, 0.235, 0.08), smoothstep(0.35, 0.72, grain.x.mul(0.7).add(fine.y.mul(0.3)))),
    q = p.xz.div(vec2(LINE.x, LINE.z)),
    near = abs(q.sub(floor(q.add(0.5)))).mul(vec2(LINE.x, LINE.z)),
    inside = step(max(abs(q.x), abs(q.y)), 9.03),
    line = smoothstep(0.00075, 0.0003, near.x.min(near.y)).mul(inside),
    // 星は、天元と、隅から 4 つめ
    s = abs(abs(q).sub(select(abs(q).greaterThan(vec2(3, 3)), vec2(6, 6), vec2(0, 0)))).mul(vec2(LINE.x, LINE.z)),
    star = smoothstep(0.0023, 0.0018, length(s)).mul(inside)
  return crowd(S, 'goban', {
    albedo: mix(wood, vec3(0.02, 0.016, 0.012), max(line, star).mul(step(0.5, n.y)).mul(0.88)),
    rough: float(0.46).add(fine.x.mul(0.12)),
  })
}

/** 碁笥の、つやのある栗の木。 */
function chestnut(S: Shading): THREE.Material {
  const p = varying(positionGeometry),
    ring = S.noise(vec2(atan(p.z, p.x).mul(0.5), p.y.mul(16)))
  return crowd(S, 'goke', {
    albedo: mix(vec3(0.17, 0.066, 0.026), vec3(0.09, 0.032, 0.013), smoothstep(0.3, 0.7, ring.x)),
    rough: float(0.27),
  })
}

/** 黒石は那智黒、白石は蛤。白石には、うすい縞がある。 */
function shell(S: Shading, black: boolean): THREE.Material {
  const p = varying(positionGeometry),
    k = varying(instanceIndex.toFloat()),
    a = k.mul(2.39),
    stripe = sin(p.x.mul(a.cos()).add(p.z.mul(a.sin())).mul(2600))
      .mul(0.5)
      .add(0.5),
    fine = S.noise(p.xz.mul(21).add(k.mul(0.37)))
  return crowd(
    S,
    black ? 'slate' : 'clam',
    black
      ? { albedo: vec3(0.021, 0.022, 0.024).mul(fine.x.mul(0.6).add(0.7)), rough: float(0.36) }
      : { albedo: mix(vec3(0.8, 0.785, 0.735), vec3(0.72, 0.7, 0.64), stripe.mul(0.35)), rough: float(0.2) },
  )
}

/** 布張りの古本。1 冊ずつ表紙の色が違い、天と小口には紙の束が見える。 */
function bound(S: Shading): THREE.Material {
  const p = varying(positionGeometry),
    n = varying(normalGeometry),
    k = varying(fract(sin(instanceIndex.toFloat().mul(12.9).add(4.1)).mul(43758.5))),
    covers = [
      [0.3, 0.035, 0.032],
      [0.028, 0.06, 0.19],
      [0.035, 0.1, 0.06],
      [0.5, 0.42, 0.29],
      [0.17, 0.025, 0.045],
      [0.075, 0.07, 0.065],
    ],
    cloth = covers.reduce<N>((c, v, i) => mix(c, vec3(...v), step(i / covers.length, k)), vec3(...covers[0])),
    // 背は +z。紙の見える面では、表紙だけが 1.5 mm ずつ残る
    pages = max(step(0.5, abs(n.y)), step(0.5, n.z.negate())).mul(step(abs(p.x), BOOK.x - 0.0015)),
    leaves = sin(p.x.mul(9000)).mul(0.1).add(0.9),
    weave = S.noise(p.zy.add(p.xx).mul(13)),
    // 表紙に貼った、題字の紙と、その枠
    plate = max(abs(p.y.sub(0.035)).sub(0.034), abs(p.z).sub(0.021)),
    face = step(0.5, abs(n.x)),
    paper = step(plate, 0).mul(face),
    frame = smoothstep(0.0011, 0.0006, abs(plate.add(0.003))).mul(face),
    // 背の、2 本の筋
    band = smoothstep(0.0016, 0.001, abs(abs(p.y.sub(0.03)).sub(0.034))).mul(step(0.5, n.z))
  return crowd(S, 'book', {
    albedo: mix(
      mix(mix(cloth.mul(weave.x.mul(0.5).add(0.72)), vec3(0.6, 0.53, 0.38), paper), vec3(0.42, 0.3, 0.12), max(band, frame)),
      vec3(0.62, 0.55, 0.41).mul(leaves),
      pages,
    ),
    rough: mix(float(0.72), float(0.9), pages),
  })
}
