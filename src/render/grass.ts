import * as THREE from 'three/webgpu'
import { Rng } from '../core/rng'

interface Area {
  x0: number
  x1: number
  z0: number
  z1: number
  y?: number
}

/** 草の葉を 1 枚ずつ作る。root = 根の位置と色の乱数、k = 根もと 0 → 先 1。 */
class Blades {
  readonly pos: number[] = []
  readonly nor: number[] = []
  readonly root: number[] = []
  readonly k: number[] = []
  readonly idx: number[] = []
  add(x: number, y: number, z: number, h: number, w: number, dir: number, lean: number, seed: number, seg = 3): void {
    const c = Math.cos(dir),
      s = Math.sin(dir),
      base = this.pos.length / 3
    for (let i = 0; i <= seg; i++) {
      const t = i / seg,
        r = lean * t * t * h,
        ww = w * (1 - t) ** 0.7,
        u = h * t * (1 - 0.25 * lean * t)
      const slope = 2 * lean * t,
        nl = 1 / Math.hypot(1, slope)
      for (const e of i === seg ? [0] : [-1, 1]) {
        this.pos.push(x + c * r - s * ww * e, y + u, z + s * r + c * ww * e)
        this.nor.push(c * nl, -slope * nl, s * nl)
        this.root.push(x, y, z, seed)
        this.k.push(t)
      }
    }
    for (let i = 0; i < seg - 1; i++) {
      const a = base + i * 2
      this.idx.push(a, a + 1, a + 3, a, a + 3, a + 2)
    }
    const a = base + (seg - 1) * 2
    this.idx.push(a, a + 1, a + 2)
  }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3))
    g.setAttribute('root', new THREE.Float32BufferAttribute(this.root, 4))
    g.setAttribute('k', new THREE.Float32BufferAttribute(this.k, 1))
    g.setIndex(this.idx)
    g.computeBoundingSphere()
    return g
  }
}

const wave = (x: number, z: number) =>
  0.5 + 0.25 * Math.sin(x * 0.9 + 1.3 * Math.sin(z * 0.5)) + 0.25 * Math.sin(z * 1.1 - 0.7 * Math.sin(x * 0.7))

/** 空き地の草。区画ごとに分け、見えない所は描かない。 */
export function grassGeometry(a: Area, seed: number): THREE.BufferGeometry[] {
  const out: THREE.BufferGeometry[] = [],
    R = new Rng(seed * 7919 + 13),
    nx = 4,
    nz = 3
  for (let i = 0; i < nx; i++)
    for (let j = 0; j < nz; j++) {
      const b = new Blades(),
        x0 = a.x0 + ((a.x1 - a.x0) * i) / nx,
        x1 = a.x0 + ((a.x1 - a.x0) * (i + 1)) / nx,
        z0 = a.z0 + ((a.z1 - a.z0) * j) / nz,
        z1 = a.z0 + ((a.z1 - a.z0) * (j + 1)) / nz
      for (let q = 0; q < 1500; q++) {
        const cx = R.span(x0, x1),
          cz = R.span(z0, z1),
          lush = wave(cx, cz)
        // よく踏まれる路地側と中央の通り道は薄い
        const path = Math.min(1, Math.abs(cz + 13 + (cx - 6) * 0.12) / 1.1) * Math.min(1, (cx - a.x0) / 1.2 + 0.2)
        if (R.next() > 0.25 + 0.75 * lush * path) continue
        const n = 7 + Math.floor(R.next() * 9),
          tall = (0.05 + 0.17 * lush ** 1.5) * (0.35 + 0.65 * path)
        for (let k = 0; k < n; k++) {
          const an = R.span(0, 6.283),
            r = R.next() ** 0.6 * 0.075
          b.add(
            cx + Math.cos(an) * r,
            0.018,
            cz + Math.sin(an) * r,
            tall * R.span(0.45, 1.25),
            R.span(0.0013, 0.0034),
            an + R.span(-0.7, 0.7),
            R.span(0.2, 1.05),
            R.next(),
          )
        }
      }
      out.push(b.build())
    }
  return out
}

/** 短い草の一区画（0.62 m 四方）を、位置と向きを変えて並べる。戻り値は区画ごとの束。 */
export function turfGeometry(a: Area): THREE.BufferGeometry[] {
  const R = new Rng(99),
    S = 0.62,
    b = new Blades(),
    out: THREE.BufferGeometry[] = []
  for (let i = 0; i < 520; i++) {
    const x = R.span(-S / 2, S / 2) * 1.08,
      z = R.span(-S / 2, S / 2) * 1.08
    b.add(x, 0.018, z, R.span(0.018, 0.062), R.span(0.0009, 0.002), R.span(0, 6.283), R.span(0.3, 1.3), R.next(), 2)
  }
  const patch = b.build(),
    nx = 4,
    nz = 3,
    bins: number[][] = Array.from({ length: nx * nz }, () => [])
  for (let x = a.x0 + S / 2; x < a.x1; x += S * 0.93)
    for (let z = a.z0 + S / 2; z < a.z1; z += S * 0.93) {
      const bin =
        Math.min(nx - 1, Math.floor(((x - a.x0) / (a.x1 - a.x0)) * nx)) * nz +
        Math.min(nz - 1, Math.floor(((z - a.z0) / (a.z1 - a.z0)) * nz))
      bins[bin].push(x, z, Math.floor(R.next() * 4) * 1.5708, 0.55 + 1.05 * wave(x, z))
    }
  for (const v of bins) {
    if (!v.length) continue
    for (let i = v.length / 4 - 1; i > 0; i--) {
      const j = Math.floor(R.next() * (i + 1))
      for (let k = 0; k < 4; k++) {
        const t = v[i * 4 + k]
        v[i * 4 + k] = v[j * 4 + k]
        v[j * 4 + k] = t
      }
    } // 間引いたときに片寄らないよう混ぜる
    const g = new THREE.InstancedBufferGeometry(),
      off = new Float32Array(v),
      box = new THREE.Box3()
    for (const k of ['position', 'normal', 'root', 'k']) g.setAttribute(k, patch.getAttribute(k))
    g.setIndex(patch.getIndex())
    g.setAttribute('offs', new THREE.InstancedBufferAttribute(off, 4))
    g.instanceCount = v.length / 4
    for (let i = 0; i < v.length; i += 4) box.expandByPoint(new THREE.Vector3(v[i], 0.05, v[i + 1]))
    g.userData.box = box.expandByScalar(S)
    g.boundingSphere = box.getBoundingSphere(new THREE.Sphere())
    out.push(g)
  }
  return out
}

/** 庭の下草。木や石の根もとに寄せる。 */
export function mossGeometry(a: Area, near: [number, number, number][]): THREE.BufferGeometry {
  const b = new Blades(),
    R = new Rng(4242),
    y0 = (a.y ?? 0) > 0 ? a.y! + 0.005 : 0.038
  for (const [x, , z] of near) {
    if (x < a.x0 - 0.5 || x > a.x1 + 0.5 || z < a.z0 - 0.5 || z > a.z1 + 0.5) continue
    for (let q = 0; q < 26; q++) {
      const an = R.span(0, 6.283),
        r = Math.sqrt(R.next()) * 0.75,
        cx = x + Math.cos(an) * r,
        cz = z + Math.sin(an) * r
      if (cx < a.x0 || cx > a.x1 || cz < a.z0 || cz > a.z1) continue
      for (let k = 0; k < 7; k++) {
        const t = R.span(0, 6.283),
          s = R.next() * 0.04
        b.add(cx + Math.cos(t) * s, y0, cz + Math.sin(t) * s, R.span(0.025, 0.085), R.span(0.001, 0.0022), t, R.span(0.3, 1.1), R.next(), 2)
      }
    }
  }
  return b.build()
}
