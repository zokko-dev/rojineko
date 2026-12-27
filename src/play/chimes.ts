import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Collider } from '../core/collider'
import { step } from '../core/math'
import type { Touch } from '../render/paws'
import type { N, Shading } from '../render/shading'
import type { Gadget, Gadgets, Struck } from './gadgets'
import { Build } from './shapes'
import { solid } from './solid'
import { pawPicture } from './stains'

const { attribute, faceDirection, float, mix, normalWorldGeometry, normalize, positionGeometry, smoothstep, texture, uv, vec2, vec3 } =
  TSL as unknown as Record<string, N>

/** 出発地点の右、ブロック塀の角。短冊の下端の中心。 */
const LOW = new THREE.Vector3(1.18, 0.21, 2.72)
/** 長押しで短冊をはじく間隔（秒）。 */
const BEAT = 0.76

/** 塀の金具に下げた鉄の風鈴。軒の風鈴と同じ風・前足の揺れを使い、金具から短冊までまとめて描く。 */
function windbell(S: Shading): THREE.Mesh {
  const b = new Build()
  // 鉤と吊りひも
  const arm = new THREE.BoxGeometry(0.247, 0.014, 0.012).translate(0.105, 0.61, 0)
  arm.setAttribute('mark', new THREE.Float32BufferAttribute(new Float32Array(arm.getAttribute('position').count), 1))
  b.lathe(
    [
      [0.0018, 0.38, 0, 1],
      [0.0018, 0.61, 0, 1],
    ],
    6,
  )
  // 外へ少し反った口と、その中に下がる舌
  b.lathe(
    [
      [0, 0.315, 0, 0],
      [0.024, 0.305, 0, 0],
      [0.036, 0.288, 0, 0],
      [0.041, 0.28, 0, 0],
      [0.048, 0.28, 0, 0],
      [0.049, 0.285, 0, 0],
      [0.045, 0.29, 0, 0],
      [0.042, 0.326, 0, 0],
      [0.034, 0.35, 0, 0],
      [0.015, 0.362, 0, 0],
      [0.007, 0.363, 0, 0],
      [0.006, 0.382, 0, 0],
      [0, 0.383, 0, 0],
    ],
    24,
  )
  b.lathe(
    [
      [0.0015, 0.192, 0, 1],
      [0.0015, 0.32, 0, 1],
    ],
    6,
  )
  b.lathe(
    [
      [0, 0.269, 0, 0],
      [0.012, 0.272, 0, 0],
      [0.012, 0.277, 0, 0],
      [0, 0.28, 0, 0],
    ],
    12,
  )
  // 赤い短冊を少しねじって、路地の入口からも肉球が見えるようにする
  for (let i = 0; i <= 12; i++) {
    const v = i / 12,
      a = 0.25 + 0.55 * (1 - v)
    for (const z of [-0.032, 0.032]) {
      const j = b.vert([z * Math.sin(a), v * 0.192, z * Math.cos(a)], [-Math.cos(a), 0, Math.sin(a)], z < 0 ? 0 : 1, v, 2)
      if (i && z > 0) b.quad(j - 3, j - 2, j, j - 1)
    }
  }
  // 縦に 3 つ並べる。小数部を取って繰り返すと、つなぎ目だけ粗い絵が選ばれ、白い点線が出る
  const paws = pawPicture()
  paws.wrapT = THREE.RepeatWrapping
  const geo = mergeGeometries([b.done(), arm]).translate(LOW.x, LOW.y, LOW.z),
    mark = attribute('mark', 'float'),
    paper = smoothstep(1.1, 1.9, mark),
    red = vec3(0.68, 0.042, 0.025),
    paw = texture(paws, vec2(uv().x, uv().y.mul(3))).r,
    base = mix(vec3(0.044, 0.102, 0.095), red, smoothstep(0, 0.9, mark)),
    albedo = mix(base, vec3(0.94, 0.85, 0.65), paw.mul(paper)),
    n = normalize(normalWorldGeometry).mul(faceDirection),
    skin = solid('windbell', S.shade({ albedo, rough: mix(float(0.36), float(0.74), paper), normal: n, geo: n })),
    k = smoothstep(LOW.y + 0.31, LOW.y, positionGeometry.y)
  skin.positionNode = S.offset(S.sway(positionGeometry, k.mul(0.028), 0.9, k.mul(0.126)))
  return new THREE.Mesh(geo, skin)
}

/** 風鈴。短押しはほかの仕掛けと同じ。長押しの間は、いったん足を引き、短冊が戻るたびにはじく。 */
export class Chimes {
  readonly group: THREE.Mesh
  touch: Touch | null = null
  private held: Struck | null = null
  private next = 0
  private last: Gadget | null = null
  private quiet = 0
  private count = 0
  private readonly gap = new THREE.Vector3()
  private readonly bell: Gadget
  /** 短冊に頭が触れている。 */
  private brushed = false

  constructor(
    S: Shading,
    private readonly gadgets: Gadgets,
  ) {
    this.group = windbell(S)
    this.bell = {
      kind: 'windbell',
      at: LOW.clone().setX(LOW.x - 0.03),
      out: new THREE.Vector3(-1, 0, 0),
      right: new THREE.Vector3(0, 0, 1),
      size: [0.09, 0.38, 0.06],
    }
    gadgets.list.push(this.bell)
  }

  begin(col: Collider, eye: THREE.Vector3, look: THREE.Vector3): boolean {
    if (look.y < -0.3) return false
    const s = this.gadgets.find(eye, look, 0.36)
    if (!s || s.gadget.kind !== 'windbell') return false
    const { gadget: g, point } = s
    point
      .copy(g.at)
      .addScaledVector(g.out, -0.03)
      .setY(g.at.y + 0.09)
    if (this.gap.subVectors(point, eye).setY(0).dot(look) <= 0 || col.blocked(eye, point)) return false
    this.held = s
    this.touch = { at: point.clone(), dir: look.clone().setY(0).normalize(), high: true, pitch: 1.2 }
    this.next = 0.14
    return true
  }

  /** はじいている所。顔が近すぎると、目を引く（Eyes）。 */
  get point(): THREE.Vector3 | undefined {
    return this.held?.point
  }

  end(): void {
    this.held = null
    this.touch = null
  }

  /** 同じ風鈴を立て続けに 3 回鳴らしたら、家の人に聞こえる。 */
  tap(g: Gadget): boolean {
    if (g !== this.last) this.count = 0
    this.last = g
    this.quiet = 0
    return ++this.count === 3
  }

  update(dt: number, cat: THREE.Vector3, look: THREE.Vector3, ring: (s: Struck, dir: THREE.Vector3) => void): void {
    this.group.visible = cat.distanceToSquared(LOW) < 18 ** 2
    if (this.last && (this.quiet += dt) > 1.6) this.last = null
    // 歩いて頭で押しのけたときも、揺れて鳴る
    const x = cat.x + 0.08 * look.x - LOW.x,
      z = cat.z + 0.08 * look.z - LOW.z,
      brushed = x * x + z * z < 0.1 ** 2 && Math.abs(cat.y + 0.25 - LOW.y - 0.09) < 0.17
    if (brushed && !this.brushed && !this.held)
      ring({ gadget: this.bell, point: LOW.clone().setY(LOW.y + 0.09) }, this.gap.copy(look).setY(0))
    this.brushed = brushed
    if (!this.held || !this.touch) return
    const { point } = this.held,
      d = this.gap.subVectors(point, cat),
      flat = Math.hypot(d.x, d.z)
    if (flat > 0.42 || d.y > 0.56 || d.y < 0.08 || look.y < -0.4 || look.x * d.x + look.z * d.z <= 0.55 * flat) return this.end()
    this.next -= dt
    if (this.next <= 0) {
      ring(this.held, look)
      this.next += BEAT
    }
    const back = step(0, 0.28, BEAT - this.next) * step(0, 0.16, this.next)
    this.touch.dir.copy(d).setY(0).normalize()
    this.touch.at.copy(point).addScaledVector(this.touch.dir, -0.01 - Math.min(flat * 0.42, 0.12) * back)
    this.touch.at.y -= 0.064 * back
  }
}
