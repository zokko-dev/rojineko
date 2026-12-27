import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import type { N } from './shading'

const {
  Fn,
  If,
  abs,
  attribute,
  cos,
  cross,
  dot,
  float,
  floor,
  ivec2,
  max,
  mix,
  normalize,
  positionGeometry,
  select,
  sin,
  sqrt,
  textureLoad,
  uniform,
  renderGroup,
  vec2,
  vec3,
  vec4,
} = TSL as unknown as Record<string, N>

/** 影の地図の一辺（画素）と、そこに写す範囲（m）。 */
const SIDE = 512,
  WIDE = 1.3,
  TEXEL = WIDE / SIDE
/** 奥行きの範囲（m）。猫の体は、このまん中に来る。 */
const DEPTH = 3
/** 体を組み立てる棒の数。 */
const RODS = 28

/** 1 本の棒の形。z が長さの向きで、両端は半球。position.xyz は向き、t は根もと 0・先 1。 */
function rod(): THREE.InstancedBufferGeometry {
  const RING = 10,
    lat: [number, number][] = [
      [-90, 0],
      [-55, 0],
      [-15, 0],
      [15, 1],
      [55, 1],
      [90, 1],
    ],
    pos: number[] = [],
    end: number[] = [],
    idx: number[] = []
  for (const [d, e] of lat)
    for (let i = 0; i < RING; i++) {
      const a = (i / RING) * Math.PI * 2,
        p = (d * Math.PI) / 180
      pos.push(Math.cos(a) * Math.cos(p), Math.sin(a) * Math.cos(p), Math.sin(p))
      end.push(e)
    }
  for (let j = 0; j < lat.length - 1; j++)
    for (let i = 0; i < RING; i++) {
      const a = j * RING + i,
        b = j * RING + ((i + 1) % RING)
      idx.push(a, b, b + RING, a, b + RING, a + RING)
    }
  const g = new THREE.InstancedBufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('t', new THREE.Float32BufferAttribute(end, 1))
  g.setIndex(idx)
  return g
}

/**
 * 猫が地面や壁に落とす影。
 * 画面には出さない簡単な形（先の細い棒の集まり）を、太陽の側から小さな地図に毎フレーム描き、町の材質がそれを読む。
 */
export class CatShade {
  private readonly depth = new THREE.DepthTexture(SIDE, SIDE, THREE.UnsignedShortType)
  private readonly target: THREE.RenderTarget
  private readonly scene = new THREE.Scene()
  private readonly camera = new THREE.OrthographicCamera(-WIDE / 2, WIDE / 2, WIDE / 2, -WIDE / 2, 0, DEPTH)
  private readonly data = new THREE.InstancedInterleavedBuffer(new Float32Array(RODS * 8), 8).setUsage(THREE.DynamicDrawUsage)
  private n = 0
  /** 地図のまん中（世界の座標）。 */
  private readonly mid = uniform(new THREE.Vector3(0, -100, 0)).setGroup(renderGroup)

  /** sun は太陽の向き、right・down は太陽から見た地図の右と下。 */
  constructor(
    private readonly sun: THREE.Vector3,
    private readonly right: THREE.Vector3,
    private readonly down: THREE.Vector3,
  ) {
    this.depth.minFilter = this.depth.magFilter = THREE.NearestFilter
    this.target = new THREE.RenderTarget(SIDE, SIDE, { count: 0, depthTexture: this.depth })
    this.camera.coordinateSystem = THREE.WebGPUCoordinateSystem
    this.camera.matrixAutoUpdate = false
    this.camera.updateProjectionMatrix()
    const g = rod(),
      a = attribute('iA', 'vec4'),
      b = attribute('iB', 'vec4'),
      t = attribute('t', 'float')
    g.setAttribute('iA', new THREE.InterleavedBufferAttribute(this.data, 4, 0))
    g.setAttribute('iB', new THREE.InterleavedBufferAttribute(this.data, 4, 4))
    const m = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide })
    m.colorNode = vec4(1)
    m.positionNode = Fn(() => {
      const z = normalize(b.xyz.sub(a.xyz).add(vec3(1e-6, 0, 0))).toVar(),
        x = normalize(cross(z, select(abs(z.y).lessThan(0.8), vec3(0, 1, 0), vec3(1, 0, 0)))).toVar(),
        q = positionGeometry
      return mix(a.xyz, b.xyz, t).add(
        x
          .mul(q.x)
          .add(cross(z, x).mul(q.y))
          .add(z.mul(q.z))
          .mul(mix(a.w, b.w, t)),
      )
    })()
    const o = new THREE.Mesh(g, m)
    o.frustumCulled = false
    this.scene.add(o)
  }

  /** 棒を並べ直す。このあと rod を必要なだけ呼ぶ。mid は体のまん中。 */
  begin(mid: THREE.Vector3): void {
    this.n = 0
    this.mid.value.copy(mid)
  }
  /** a から b へ、太さ（半径）が ra から rb に変わる棒を 1 本足す。 */
  rod(a: THREE.Vector3, ra: number, b: THREE.Vector3, rb: number): void {
    if (this.n < RODS) (this.data.array as Float32Array).set([a.x, a.y, a.z, ra, b.x, b.y, b.z, rb], this.n++ * 8)
  }

  /** 並べた棒を、地図に描く。 */
  draw(r: THREE.WebGPURenderer): void {
    this.data.needsUpdate = true
    ;((this.scene.children[0] as THREE.Mesh).geometry as THREE.InstancedBufferGeometry).instanceCount = this.n
    const { sun, camera: c } = this
    c.matrix.makeBasis(this.right, this.down.clone().negate(), sun).setPosition(this.mid.value.clone().addScaledVector(sun, DEPTH / 2))
    c.matrixWorld.copy(c.matrix)
    c.matrixWorldInverse.copy(c.matrix).invert()
    r.setRenderTarget(this.target)
    r.render(this.scene, c)
    r.setRenderTarget(null)
  }

  /** 日なた 1、猫の影の中 0。p は面から少し浮かせた位置、sun は太陽の向き、turn は点の散らし方（0〜2π）。 */
  lit(p: N, sun: N, right: N, down: N, turn: N): N {
    return Fn(() => {
      const d = p.sub(this.mid).toVar(),
        at = vec2(dot(d, right), dot(d, down)).toVar(),
        out = float(1).toVar()
      If(max(abs(at.x), abs(at.y)).lessThan(WIDE / 2 - 0.01), () => {
        const px = at
            .div(TEXEL)
            .add(SIDE / 2)
            .toVar(),
          far = dot(d, sun).negate().toVar(),
          z = far
            .div(DEPTH)
            .add(0.5)
            .sub(0.003 / DEPTH)
            .toVar(),
          // 影は、体から離れるほど縁がぼける（太陽の見かけの大きさは 0.53 度）
          wide = max(far.add(0.2), 0)
            .mul(0.0052 / TEXEL)
            .add(0.85),
          sum = float(0).toVar()
        for (let i = 0; i < 8; i++) {
          const a = turn.add(i * 2.39996323),
            o = vec2(cos(a), sin(a))
              .mul(sqrt((i + 0.5) / 8))
              .mul(wide)
          sum.addAssign(select(textureLoad(this.depth, ivec2(floor(px.add(o)))).x.greaterThan(z), 1, 0))
        }
        out.assign(sum.div(8))
      })
      return out
    })()
  }
}
