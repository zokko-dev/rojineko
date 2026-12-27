import { BufferAttribute, BufferGeometry, DoubleSide, Ray, Vector3 } from 'three'
import { MeshBVH } from 'three-mesh-bvh'
import type { Tag } from './ground'

export interface Hit {
  point: Vector3
  normal: Vector3
  distance: number
  tag: Tag
  /** 当たった三角形の番号。 */
  face: number
}

const ray = new Ray()
const tmp = new Vector3()
const tri = new Vector3()

/** 町の当たり判定。三角形ごとに素材の種類（足音に使う）を持つ。 */
export class Collider {
  readonly bvh: MeshBVH
  private readonly pos: Float32Array

  /** tagIds は三角形ごとの種類の番号、tags は番号から引く名前。 */
  constructor(
    positions: Float32Array,
    private readonly tagIds: Uint8Array,
    private readonly tags: Tag[],
  ) {
    this.pos = positions
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(positions, 3))
    this.bvh = new MeshBVH(g, { indirect: true })
  }

  raycast(origin: Vector3, dir: Vector3, far: number): Hit | null {
    ray.origin.copy(origin)
    ray.direction.copy(dir)
    const h = this.bvh.raycastFirst(ray, DoubleSide, 0, far)
    if (!h || h.faceIndex == null) return null
    const normal = this.normal(h.faceIndex, new Vector3())
    if (normal.dot(dir) > 0) normal.negate()
    return { point: h.point.clone(), normal, distance: h.distance, tag: this.tags[this.tagIds[h.faceIndex]], face: h.faceIndex }
  }

  /** 三角形の素材の種類。 */
  tagAt(face: number): Tag {
    return this.tags[this.tagIds[face]]
  }

  /**
   * p からいちばん近い面の点。近くに何もなければ null。
   * far は探す範囲の目安。範囲は箱で大まかに絞るだけなので、far より少し遠い面が返ることもある。厳しく比べる所では、distance を確かめること。
   */
  nearest(p: Vector3, far: number): { point: Vector3; distance: number; tag: Tag } | null {
    const h = this.bvh.closestPointToPoint(p, undefined, 0, far)
    return h ? { point: h.point.clone(), distance: h.distance, tag: this.tags[this.tagIds[h.faceIndex]] } : null
  }

  /** a から b までの間に何かあれば true。 */
  blocked(a: Vector3, b: Vector3): boolean {
    tmp.subVectors(b, a)
    const d = tmp.length()
    if (d < 1e-6) return false
    ray.origin.copy(a)
    ray.direction.copy(tmp).divideScalar(d)
    return this.bvh.raycastFirst(ray, DoubleSide, 0, d) !== null
  }

  /**
   * 三角形を、一時的に当たらないようにする。戻り値を呼ぶと、もとに戻る。
   * 探すための木（bvh）は作り直さず、三角形だけを遠くへ移す。木の箱は大きめのまま残るが、当たるかどうかは三角形で決まる。
   */
  drop(first: number, count: number): () => void {
    const part = this.pos.subarray(first * 9, (first + count) * 9),
      old = part.slice()
    part.fill(1e6)
    return () => part.set(old)
  }

  /** 縦に立つカプセル（下の球の中心 c、上へ h）を押し出す量を out に足し、触れた面の向きを返す。 */
  pushOut(c: Vector3, h: number, r: number, out: Vector3): Vector3 | null {
    let touched: Vector3 | null = null
    const a = new Vector3()
    const seg = new Vector3()
    const p = new Vector3()
    for (let k = 0; k < 3; k++) {
      a.copy(c).add(out)
      let best = 0
      const push = new Vector3()
      this.bvh.shapecast({
        intersectsBounds: (box) =>
          box.min.x < a.x + r &&
          box.max.x > a.x - r &&
          box.min.z < a.z + r &&
          box.max.z > a.z - r &&
          box.min.y < a.y + h + r &&
          box.max.y > a.y - r,
        intersectsTriangle: (t) => {
          // 線分と三角形の最近点を、線分上の数点で近似する（カプセルが短いので十分）
          for (let i = 0; i <= 2; i++) {
            seg.copy(a)
            seg.y += (h * i) / 2
            t.closestPointToPoint(seg, p)
            tri.subVectors(seg, p)
            const d = tri.length()
            if (d < r && d > 1e-6 && r - d > best) {
              best = r - d
              push.copy(tri).multiplyScalar((r - d) / d)
            }
          }
          return false
        },
      })
      if (best < 1e-5) break
      out.add(push)
      touched = push.clone().normalize()
    }
    return touched
  }

  private normal(face: number, out: Vector3): Vector3 {
    const i = face * 9
    const p = this.pos
    const ax = p[i + 3] - p[i],
      ay = p[i + 4] - p[i + 1],
      az = p[i + 5] - p[i + 2]
    const bx = p[i + 6] - p[i],
      by = p[i + 7] - p[i + 1],
      bz = p[i + 8] - p[i + 2]
    return out.set(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx).normalize()
  }
}
