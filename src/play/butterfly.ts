import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import { lerp, step } from '../core/math'
import type { N, Shading } from '../render/shading'
import type { Flit } from './flit'
import { drawLater } from './later'
import type { Caster } from './shadow'
import { Build } from './shapes'
import { solid } from './solid'

const { cameraPosition, dot, float, normalWorldGeometry, normalize, positionWorld, select, texture, uv, vec3, vec4 } =
  TSL as unknown as Record<string, N>
/** 片側の翼の大きさ（m）。画像の 1 辺にあたる。 */
const SPAN = 0.029
/** 翼の絵の一辺（画素）。 */
const WING = 160

/** モンシロチョウの翼。前翅と後翅の輪郭を曲線で描き、黒い先と点、粉っぽい付け根をのせる。x は体から外へ、y は後ろへ。 */
function wing(): Uint8Array {
  const S = WING,
    d = new Uint8Array(S * S * 4)
  const curve = (p: [number, number][], n = 10) => {
    const o: [number, number][] = []
    for (let i = 0; i < p.length; i++) {
      const at = (k: number) => p[(i + k + p.length) % p.length]
      for (let j = 0; j < n; j++) {
        const t = j / n,
          f = (k: 0 | 1) =>
            0.5 *
            (2 * at(0)[k] +
              (at(1)[k] - at(-1)[k]) * t +
              (2 * at(-1)[k] - 5 * at(0)[k] + 4 * at(1)[k] - at(2)[k]) * t * t +
              (3 * at(0)[k] - at(-1)[k] - 3 * at(1)[k] + at(2)[k]) * t ** 3)
        o.push([f(0), f(1)])
      }
    }
    return o
  }
  const fore = curve([
      [0, 0.4],
      [0.3, 0.2],
      [0.66, 0.05],
      [0.93, 0.045],
      [0.965, 0.14],
      [0.86, 0.36],
      [0.7, 0.54],
      [0.32, 0.55],
      [0.03, 0.5],
    ]),
    hind = curve([
      [0, 0.45],
      [0.34, 0.46],
      [0.62, 0.52],
      [0.735, 0.68],
      [0.68, 0.86],
      [0.48, 0.955],
      [0.24, 0.88],
      [0.07, 0.72],
    ])
  const dist = (p: [number, number][], x: number, y: number) => {
    let m = 9,
      inside = false
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
      const [ax, ay] = p[j],
        [bx, by] = p[i],
        t = Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2 || 1)))
      m = Math.min(m, Math.hypot(x - ax - (bx - ax) * t, y - ay - (by - ay) * t))
      if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside
    }
    return inside ? m : -m
  }
  for (let j = 0; j < S; j++)
    for (let i = 0; i < S; i++) {
      const x = (i + 0.5) / S,
        y = (j + 0.5) / S,
        a = dist(fore, x, y),
        b = dist(hind, x, y),
        front = a > 0,
        e = Math.max(a, b)
      let c = [0.86, 0.85, 0.78]
      const vein = Math.abs(Math.sin(Math.atan2(y - (front ? 0.42 : 0.5), x + 0.05) * (front ? 17 : 13))),
        dust = step(0.34, 0.02, Math.hypot(x, (y - 0.46) * 1.2)),
        grain = 0.96 + 0.08 * Math.abs((Math.sin(i * 12.9 + j * 78.2) * 43758.5) % 1)
      c = c.map((q, k) => q * lerp(0.86, 1, step(0, 0.16, vein)) * grain * lerp(1, [0.55, 0.56, 0.52][k], dust * 0.8))
      if (front) {
        const tip = step(0.155, 0.09, Math.hypot(x - 0.965, (y - 0.085) * 0.8) - 0.05 * Math.sin(y * 40)),
          s1 = step(0.05, 0.036, Math.hypot(x - 0.66, y - 0.285)),
          s2 = step(0.044, 0.03, Math.hypot(x - 0.6, y - 0.455))
        c = c.map((q) => lerp(q, 0.1, Math.max(tip * 0.94, s1 * 0.9, s2 * 0.8)))
      } else {
        c = [c[0], c[1] * 0.985, c[2] * 0.88]
        const s = step(0.045, 0.028, Math.hypot(x - 0.6, y - 0.53))
        c = c.map((q) => lerp(q, 0.12, s * 0.8))
      }
      d.set([...c.map((q) => Math.min(1, q) * 255), Math.min(1, Math.max(0, e * S * 0.6 + 0.5)) * 255], (j * S + i) * 4)
    }
  return d
}

/** 翼の絵。描き込まれるまでの間、蝶の翼は透けて見えない。 */
function wingTexture(): THREE.DataTexture {
  const t = drawLater(new THREE.DataTexture(new Uint8Array(WING * WING * 4), WING, WING, THREE.RGBAFormat), wing)
  t.colorSpace = THREE.SRGBColorSpace
  t.generateMipmaps = true
  t.minFilter = THREE.LinearMipmapLinearFilter
  t.magFilter = THREE.LinearFilter
  t.needsUpdate = true
  return t
}

/** 蝶を描く。 */
export class Butterflies {
  readonly group = new THREE.Group()
  private readonly parts: { flit: Flit; body: THREE.Mesh; wings: THREE.Mesh[] }[]

  constructor(
    S: Shading,
    private readonly flits: Flit[],
  ) {
    const t = texture(wingTexture(), uv()),
      n = normalize(normalWorldGeometry),
      side = select(dot(n, cameraPosition.sub(positionWorld)).lessThan(0), n.negate(), n)
    const wm = solid(
        'butterfly',
        vec4(
          S.shade({ albedo: t.rgb.mul(0.86), rough: float(0.7), normal: side, geo: side, translucency: t.rgb.mul(0.55), bias: 0.6 }),
          t.a,
        ),
      ),
      bm = solid('butterflybody', S.shade({ albedo: vec3(0.09, 0.085, 0.075), rough: float(0.8), normal: n, geo: n }))
    wm.alphaTest = 0.5
    // 翼は少し反った板
    const g = new Build(),
      M = 8
    for (let j = 0; j <= M; j++)
      for (let i = 0; i <= M; i++) {
        const u = i / M,
          w = j / M,
          bow = 0.09 * u * u - 0.05 * Math.sin(w * Math.PI) * u
        g.vert([u * SPAN, bow * SPAN, (0.45 - w) * SPAN], [-0.12 * u, 1, 0], u, w)
      }
    for (let j = 0; j < M; j++)
      for (let i = 0; i < M; i++) {
        const a = j * (M + 1) + i
        g.quad(a, a + 1, a + M + 2, a + M + 1)
      }
    const geo = g.done(),
      b = new Build(),
      k = SPAN / 0.026
    b.lathe(
      [
        [0, -0.0085, 0, 0],
        [0.0007, -0.0075, 0, 0],
        [0.001, -0.003, 0, 0],
        [0.0008, 0.0005, 0, 0],
        [0.0015, 0.0025, 0, 0],
        [0.0014, 0.0052, 0, 0],
        [0.0007, 0.0063, 0, 0],
        [0.001, 0.0073, 0, 0],
        [0, 0.0083, 0, 0],
      ],
      8,
    )
    for (const s of [-1, 1])
      for (let i = 0; i < 5; i++) {
        const at = (q: number) => {
            const f = q / 5
            return new THREE.Vector3(s * (0.0004 + f * 0.0042), 0.0078 + f * 0.0088 - f * f * 0.001, 0.0002 + f * 0.0016)
          },
          p = at(i),
          q = at(i + 1),
          r = i === 4 ? 0.00026 : 0.00009
        b.flat(
          [p.clone().setX(p.x - r), p.clone().setX(p.x + r), q.clone().setX(q.x + r), q.clone().setX(q.x - r)],
          [
            [0, 0],
            [0, 0],
            [0, 0],
            [0, 0],
          ],
        )
      }
    const body = b.done()
    body.rotateX(Math.PI / 2)
    body.scale(k, k, k)
    this.parts = flits.map((flit) => {
      const mk = (q: THREE.BufferGeometry, m: THREE.Material) => {
        const o = new THREE.Mesh(q, m)
        o.matrixAutoUpdate = o.matrixWorldAutoUpdate = false
        o.renderOrder = 6
        this.group.add(o)
        return o
      }
      return { flit, body: mk(body, bm), wings: [mk(geo, wm), mk(geo, wm)] }
    })
  }

  update(eye: THREE.Vector3): void {
    const m = new THREE.Matrix4(),
      r = new THREE.Matrix4()
    for (const { flit: f, body, wings } of this.parts) {
      const near = f.pos.distanceToSquared(eye) < 24 * 24
      body.visible = wings[0].visible = wings[1].visible = near
      if (!near) continue
      m.makeRotationY(f.yaw)
        .multiply(r.makeRotationX(-f.pitch))
        .setPosition(f.pos.x, f.pos.y + 0.004, f.pos.z)
      body.matrixWorld.copy(m)
      wings.forEach((w, i) => {
        w.matrixWorld.copy(m)
        if (i) w.matrixWorld.scale(new THREE.Vector3(-1, 1, 1))
        w.matrixWorld.multiply(r.makeRotationZ(f.wing))
      })
    }
  }

  casters(out: Caster[]): void {
    for (const f of this.flits)
      out.push({
        pos: f.pos,
        rot: ROT.setFromAxisAngle(UP, f.yaw).clone(),
        reach: SPAN * 1.05,
        dark: 0.8,
        shape: {
          kind: 'box',
          x: Math.max(0.002, SPAN * 0.72 * Math.abs(Math.cos(f.wing))),
          y: Math.max(0.0012, SPAN * 0.6 * Math.abs(Math.sin(f.wing))),
          z: SPAN * 0.38,
        },
      })
  }
}
const UP = new THREE.Vector3(0, 1, 0),
  ROT = new THREE.Quaternion()
