/** 町の猫の、描くための頂点。体は配った形から、目とひげは数値から作る。どれも同じ骨に付く。 */
import { BufferAttribute, BufferGeometry, Sphere, Vector3 } from 'three'
import type { Model } from './model'

/** 体のどの姿勢も収まる球。 */
const ROOM = new Sphere(new Vector3(0, 0.2, 0), 0.6)

export function body({ position, uv, joints, shares, index, near, count }: Model): BufferGeometry {
  // 絵の切れ目では、同じ場所に頂点が 2 つある。向きは場所ごとに 1 つにして、切れ目を見せない
  const spots = new Map<string, number>(),
    spot = Uint32Array.from({ length: count }, (_, i) => {
      const key = position.subarray(i * 3, i * 3 + 3).join(),
        at = spots.get(key) ?? i
      if (at === i) spots.set(key, i)
      return at
    }),
    sum = new Float32Array(count * 3),
    normal = new Int16Array(count * 4)
  for (let i = 0; i < near; i += 3) {
    const [a, b, c] = [spot[index[i]] * 3, spot[index[i + 1]] * 3, spot[index[i + 2]] * 3],
      ux = position[b] - position[a],
      uy = position[b + 1] - position[a + 1],
      uz = position[b + 2] - position[a + 2],
      vx = position[c] - position[a],
      vy = position[c + 1] - position[a + 1],
      vz = position[c + 2] - position[a + 2]
    for (const p of [a, b, c]) {
      sum[p] += uy * vz - uz * vy
      sum[p + 1] += uz * vx - ux * vz
      sum[p + 2] += ux * vy - uy * vx
    }
  }
  for (let i = 0; i < count; i++) {
    const p = spot[i] * 3,
      l = Math.hypot(sum[p], sum[p + 1], sum[p + 2]) || 1
    for (let k = 0; k < 3; k++) normal[i * 4 + k] = Math.round((sum[p + k] / l) * 32767)
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(position, 3))
  g.setAttribute('normal', new BufferAttribute(normal, 4, true))
  g.setAttribute('uv', new BufferAttribute(uv, 2))
  g.setAttribute('skinIndex', new BufferAttribute(joints, 4))
  g.setAttribute('skinWeight', new BufferAttribute(shares, 4, true))
  g.setIndex(new BufferAttribute(index, 1))
  g.boundingSphere = ROOM
  return g
}

/** 骨 1 本だけに付ける。 */
function hang(g: BufferGeometry, bones: number[]): BufferGeometry {
  g.setAttribute('skinIndex', new BufferAttribute(Uint8Array.from(bones.flatMap((b) => [b, 0, 0, 0])), 4))
  g.setAttribute('skinWeight', new BufferAttribute(Uint8Array.from(bones.flatMap(() => [255, 0, 0, 0])), 4, true))
  g.boundingSphere = ROOM
  return g
}

/** 眼球の、前の方の面。輪の数と、1 周の分け方。look は、眼球の中での位置（外・上・前。半径を 1 とする）。 */
const RINGS = 9,
  AROUND = 24
export function eyes({ bones, eye: { at, radius, axes } }: Model): BufferGeometry {
  const position: number[] = [],
    normal: number[] = [],
    look: number[] = [],
    index: number[] = [],
    hung: number[] = []
  for (const side of [1, -1]) {
    const bone = bones.findIndex((b) => b.name === (side > 0 ? 'eye_l' : 'eye_r')),
      first = hung.length,
      world = (v: number[]) => [0, 1, 2].map((k) => (k ? 1 : side) * axes.reduce((s, a, j) => s + a[k] * v[j], 0))
    for (let i = 0; i <= RINGS; i++)
      for (let j = 0; j < AROUND; j++) {
        const a = (i / RINGS) * 1.75,
          b = (j / AROUND) * 2 * Math.PI,
          r = Math.sin(a),
          // 角膜は、真ん中ほど前へふくらむ
          k = Math.min(1, r / 0.75),
          bulge = Math.cos(a) > 0 ? 0.063 * (1 - k * k * (3 - 2 * k)) : 0,
          slope = Math.cos(a) > 0 ? (k * (1 - k) * 6 * 0.063) / 0.75 : 0,
          p = [r * Math.cos(b), r * Math.sin(b), Math.cos(a)],
          n = [p[0] + Math.cos(b) * slope, p[1] + Math.sin(b) * slope, p[2]],
          l = Math.hypot(...n)
        position.push(...world(p.map((v) => v * (1 + bulge) * radius)).map((v, m) => v + (m ? at[m] : at[0] * side)))
        normal.push(...world(n.map((v) => v / l)))
        look.push(...p)
        hung.push(bone)
      }
    for (let i = 0; i < RINGS; i++)
      for (let j = 0; j < AROUND; j++) {
        const a = first + i * AROUND + j,
          b = first + i * AROUND + ((j + 1) % AROUND),
          tri = [a, a + AROUND, b, b, a + AROUND, b + AROUND]
        index.push(...(side > 0 ? tri : tri.reverse()))
      }
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(Float32Array.from(position), 3))
  g.setAttribute('normal', new BufferAttribute(Float32Array.from(normal), 3))
  g.setAttribute('look', new BufferAttribute(Float32Array.from(look), 3))
  g.setIndex(index)
  return hang(g, hung)
}

/** ひげ。帯の幅は描くときに決める。normal には、ひげの伸びる向きを入れて、骨と一緒に回す。edge の x は左右、y は根もと 0 → 先 1。 */
export function whiskers({ bones, whiskers: list }: Model): BufferGeometry {
  const position: number[] = [],
    normal: number[] = [],
    edge: number[] = [],
    index: number[] = []
  for (const line of list) {
    const count = line.length / 3,
      p = Array.from({ length: count }, (_, i) => line.slice(i * 3, i * 3 + 3).map((v) => v / 1e4))
    p.forEach((at, i) => {
      const a = p[Math.max(0, i - 1)],
        b = p[Math.min(count - 1, i + 1)],
        d = at.map((_, k) => b[k] - a[k]),
        l = Math.hypot(...d),
        base = position.length / 3
      for (const s of [-1, 1]) {
        position.push(...at)
        normal.push(...d.map((v) => v / l))
        edge.push(s, i / (count - 1))
      }
      if (i < count - 1) index.push(base, base + 1, base + 2, base + 1, base + 3, base + 2)
    })
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(Float32Array.from(position), 3))
  g.setAttribute('normal', new BufferAttribute(Float32Array.from(normal), 3))
  g.setAttribute('edge', new BufferAttribute(Float32Array.from(edge), 2))
  g.setIndex(index)
  return hang(
    g,
    Array.from({ length: position.length / 3 }, () => bones.findIndex((b) => b.name === 'head')),
  )
}
