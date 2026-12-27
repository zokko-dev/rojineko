import * as THREE from 'three/webgpu'
import { Rng } from '../core/rng'

/** 面を足していくだけの、小さな形づくり。 */
export class Build {
  readonly pos: number[] = []
  readonly nor: number[] = []
  readonly uv: number[] = []
  readonly idx: number[] = []
  /** 頂点ごとの印（缶の地金など）。 */
  readonly mark: number[] = []
  vert(p: number[], n: number[], u: number, v: number, m = 0): number {
    this.pos.push(p[0], p[1], p[2])
    this.nor.push(n[0], n[1], n[2])
    this.uv.push(u, v)
    this.mark.push(m)
    return this.mark.length - 1
  }
  quad(a: number, b: number, c: number, d: number): void {
    this.idx.push(a, b, c, a, c, d)
  }
  /** 4 点の平らな面。 */
  flat(p: THREE.Vector3[], uv: [number, number][], m = 0): void {
    const n = new THREE.Vector3()
        .crossVectors(new THREE.Vector3().subVectors(p[1], p[0]), new THREE.Vector3().subVectors(p[2], p[0]))
        .normalize()
        .toArray(),
      i = p.map((q, k) => this.vert(q.toArray(), n, uv[k][0], uv[k][1], m))
    this.quad(i[0], i[1], i[2], i[3])
  }
  /** 回転体。輪郭は [半径, 高さ, v, 印]。角は隣り合う点を重ねて分ける。 */
  lathe(prof: [number, number, number, number][], seg: number, warp: (a: number, y: number) => number = () => 0): void {
    const base = this.mark.length
    prof.forEach(([r, y, v, m], i) => {
      const a = prof[Math.max(0, i - 1)],
        b = prof[Math.min(prof.length - 1, i + 1)],
        same = (p: number[], q: number[]) => p[0] === q[0] && p[1] === q[1],
        s = same(a, prof[i]) ? prof[i] : a,
        e = same(b, prof[i]) ? prof[i] : b,
        dr = e[0] - s[0],
        dy = e[1] - s[1],
        l = Math.hypot(dr, dy) || 1
      for (let k = 0; k <= seg; k++) {
        const t = (k / seg) * Math.PI * 2,
          c = Math.cos(t),
          sn = Math.sin(t),
          R = r > 1e-6 ? r + warp(t, y) : r
        this.vert([c * R, y, sn * R], [(c * dy) / l, -dr / l, (sn * dy) / l], 1 - k / seg, v, m)
      }
    })
    for (let i = 0; i < prof.length - 1; i++) {
      if (prof[i][0] === prof[i + 1][0] && prof[i][1] === prof[i + 1][1]) continue
      for (let k = 0; k < seg; k++) {
        const a = base + i * (seg + 1) + k
        this.quad(a, a + seg + 1, a + seg + 2, a + 1)
      }
    }
  }
  done(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3))
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2))
    g.setAttribute('mark', new THREE.Float32BufferAttribute(this.mark, 1))
    g.setIndex(this.idx)
    g.computeBoundingSphere()
    return g
  }
}

// ---------------------------------------------------------------- 缶と玉
export const CAN = { r: 0.0265, h: 0.052 }
/** 飲み終えたコーヒーの缶。印 0 絵の部分、1 地金。 */
export function canGeometry(): THREE.BufferGeometry {
  const b = new Build(),
    { r, h } = CAN
  const dent = (a: number, y: number) =>
    -0.003 * Math.exp(-(((a - 2.1) / 0.34) ** 2) - ((y - 0.012) / 0.009) ** 2) -
    0.0014 * Math.exp(-(((a - 4.6) / 0.3) ** 2) - ((y + 0.02) / 0.01) ** 2)
  const wall: [number, number, number, number][] = []
  for (let i = 0; i <= 10; i++) {
    const t = i / 10
    wall.push([r - 0.0006, -h + 0.006 + t * (2 * h - 0.013), 1 - t, 0])
  }
  b.lathe(
    [
      [0, -h + 0.0045, 0, 1],
      [r - 0.0045, -h + 0.004, 0, 1],
      [r - 0.0035, -h + 0.0005, 0, 1],
      [r - 0.0018, -h, 0, 1],
      [r, -h + 0.001, 0, 1],
      [r, -h + 0.0045, 0, 1],
      [r - 0.0006, -h + 0.006, 1, 1],
    ],
    36,
  )
  b.lathe(wall, 36, dent)
  b.lathe(
    [
      [r - 0.0006, h - 0.007, 0, 1],
      [r - 0.0022, h - 0.0042, 0, 1],
      [r - 0.0014, h - 0.0028, 0, 1],
      [r - 0.0012, h - 0.0006, 0, 1],
      [r - 0.0022, h, 0, 1],
      [r - 0.0034, h - 0.0008, 0, 1],
      [r - 0.0042, h - 0.0052, 0, 1],
      [r - 0.006, h - 0.0048, 0, 1],
      [0, h - 0.0044, 0, 2],
    ],
    36,
  )
  // 引き起こした口金
  const y = h - 0.003
  for (let i = 0; i < 18; i++) {
    const a = (k: number) => {
        const t = (k / 18) * Math.PI * 2
        return [Math.cos(t), Math.sin(t)]
      },
      p = (k: number, q: number, up: number) => {
        const [c, s] = a(k)
        return new THREE.Vector3(-0.0062 + c * (0.0062 + q * 0.0013), y + up + (c < 0 ? -c * 0.0012 : 0), s * (0.0048 + q * 0.0013))
      }
    b.flat(
      [p(i + 1, 1, 0), p(i, 1, 0), p(i, -1, 0), p(i + 1, -1, 0)].reverse(),
      [
        [0, 0],
        [0, 0],
        [0, 0],
        [0, 0],
      ],
      1,
    )
    b.flat(
      [p(i, 1, 0), p(i + 1, 1, 0), p(i + 1, 1, -0.0009), p(i, 1, -0.0009)].reverse(),
      [
        [0, 0],
        [0, 0],
        [0, 0],
        [0, 0],
      ],
      1,
    )
    b.flat(
      [p(i, -1, 0), p(i + 1, -1, 0), p(i + 1, -1, -0.0009), p(i, -1, -0.0009)],
      [
        [0, 0],
        [0, 0],
        [0, 0],
        [0, 0],
      ],
      1,
    )
  }
  return b.done()
}
export const TIN = { r: 0.0415, h: 0.0155 }
/** 空になった猫の缶詰。 */
export function tinGeometry(): THREE.BufferGeometry {
  const b = new Build(),
    { r, h } = TIN
  b.lathe(
    [
      [0, -h + 0.002, 0, 1],
      [r - 0.006, -h + 0.002, 0, 1],
      [r - 0.004, -h, 0, 1],
      [r - 0.001, -h, 0, 1],
      [r, -h + 0.0015, 1, 1],
      [r, -h + 0.0015, 1, 0],
      [r - 0.0005, h - 0.0025, 0, 0],
      [r - 0.0005, h - 0.0025, 0, 1],
      [r + 0.0004, h - 0.0008, 0, 1],
      [r - 0.0002, h, 0, 1],
      [r - 0.0016, h - 0.001, 0, 1],
      [r - 0.0024, h - 0.003, 0, 3],
      [r - 0.0024, -h + 0.005, 0, 3],
      [r - 0.005, -h + 0.0028, 0, 3],
      [0, -h + 0.0028, 0, 3],
    ],
    44,
  )
  return b.done()
}
export function ballGeometry(r: number, fuzz = 0): THREE.BufferGeometry {
  const b = new Build(),
    N = 40,
    M = 24,
    dir = (u: number, v: number): [number, number, number] => {
      const a = u * Math.PI * 2,
        t = v * Math.PI
      return [Math.cos(a) * Math.sin(t), Math.cos(t), Math.sin(a) * Math.sin(t)]
    }
  for (let j = 0; j <= M; j++)
    for (let i = 0; i <= N; i++) {
      const d = dir(i / N, j / M)
      b.vert(
        d.map((q) => q * r),
        d,
        i / N,
        j / M,
      )
    }
  for (let j = 0; j < M; j++)
    for (let i = 0; i < N; i++) {
      const a = j * (N + 1) + i
      b.quad(a, a + 1, a + N + 2, a + N + 1)
    }
  const g = new Rng(3),
    A = new THREE.Vector3(),
    T = new THREE.Vector3(),
    S = new THREE.Vector3()
  for (let k = 0; k < fuzz; k++) {
    const y = g.span(-1, 1),
      a = g.next() * Math.PI * 2,
      s = Math.sqrt(1 - y * y),
      L = g.span(0.0006, 0.0017)
    A.set(Math.cos(a) * s, y, Math.sin(a) * s)
    T.set(g.span(-1, 1), g.span(-1, 1), g.span(-1, 1)).addScaledVector(A, -0.3).normalize()
    S.crossVectors(A, T).normalize()
    const n = A.toArray(),
      at = (t: number, e: number) =>
        A.clone()
          .multiplyScalar(r * 0.998 + L * 0.8 * t)
          .addScaledVector(T, L * t * 1.2)
          .addScaledVector(S, e * 0.00006)
          .toArray(),
      i = [b.vert(at(0, -1), n, 0, 0), b.vert(at(0, 1), n, 0, 0), b.vert(at(1, 0), n, 0, 0)]
    b.idx.push(...i)
  }
  return b.done()
}
