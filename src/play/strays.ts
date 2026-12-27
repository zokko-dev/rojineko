import * as THREE from 'three/webgpu'
import { Fn, float, normalWorld, texture, vec4 } from 'three/tsl'
import type { Assets } from '../render/assets'
import type { Shading } from '../render/shading'
import { coat, coatOf } from '../stray/coat'
import { read, type Hide } from '../stray/mesh'
import { moves, type Motion } from '../stray/moves'
import { BONES, stand, weigh, type Build } from '../stray/rig'
import type { Caster } from './shadow'
import { solid } from './solid'
import type { Neighbor } from './neighbors'

const up = new THREE.Vector3(0, 1, 0)
/** 体つきごとの、もとの形と、大きさ。子猫は短毛の形から作る。 */
const BUILDS: Record<Build, { hide: 'short' | 'long'; scale: number }> = {
  adult: { hide: 'short', scale: 0.74 },
  kitten: { hide: 'short', scale: 0.455 },
  long: { hide: 'long', scale: 0.89 },
}
/** 近く用の形に替える近さと、遠く用に戻す遠さ（m）。 */
const NEAR = 4.5,
  FAR = 5.4

/** その体つきの頂点。同じ体つきの猫はみんなで使い回す。 */
function shape(hide: Hide, build: Build): THREE.BufferGeometry {
  const points = hide.points.slice()
  stand(points, build)
  // 点ごとの向き。まわりの三角形の向きを、面積で重みを付けて平均する
  const { of, index, near } = hide,
    turns = new Float32Array(points.length)
  for (let i = 0; i < near; i += 3) {
    const a = of[index[i]] * 3,
      b = of[index[i + 1]] * 3,
      c = of[index[i + 2]] * 3,
      ux = points[b] - points[a],
      uy = points[b + 1] - points[a + 1],
      uz = points[b + 2] - points[a + 2],
      vx = points[c] - points[a],
      vy = points[c + 1] - points[a + 1],
      vz = points[c + 2] - points[a + 2]
    for (let k = 0; k < 3; k++) {
      const p = k === 0 ? a : k === 1 ? b : c
      turns[p] += uy * vz - uz * vy
      turns[p + 1] += uz * vx - ux * vz
      turns[p + 2] += ux * vy - uy * vx
    }
  }
  const { bones, shares } = weigh(points, build),
    count = of.length,
    position = new Float32Array(count * 3),
    normal = new Int16Array(count * 4),
    skinIndex = new Uint8Array(count * 4),
    skinWeight = new Uint8Array(count * 4)
  for (let i = 0; i < count; i++) {
    const p = of[i] * 3,
      l = Math.hypot(turns[p], turns[p + 1], turns[p + 2]) || 1
    for (let k = 0; k < 3; k++) {
      position[i * 3 + k] = points[p + k] / 1000
      normal[i * 4 + k] = Math.round((turns[p + k] / l) * 32767)
    }
    for (let k = 0; k < 4; k++) {
      skinIndex[i * 4 + k] = bones[of[i] * 4 + k]
      skinWeight[i * 4 + k] = shares[of[i] * 4 + k]
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(position, 3))
  g.setAttribute('normal', new THREE.BufferAttribute(normal, 4, true))
  g.setAttribute('uv', new THREE.BufferAttribute(hide.uv, 2))
  g.setAttribute('skinIndex', new THREE.BufferAttribute(skinIndex, 4))
  g.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4, true))
  g.setIndex(new THREE.BufferAttribute(index, 1))
  return g
}

class Body {
  readonly root = new THREE.Group()
  private readonly mesh: THREE.SkinnedMesh
  private readonly mixer: THREE.AnimationMixer
  private readonly bones = new Map<string, THREE.Bone>()
  private readonly pose = new THREE.Quaternion()
  private action?: THREE.AnimationAction
  private close = false
  private delay = 0
  private motion = ''
  private readonly axis = new THREE.Vector3()
  private readonly a = new THREE.Vector3()
  private readonly b = new THREE.Vector3()
  private readonly shade: Caster[] = []

  constructor(
    readonly cat: Neighbor,
    form: THREE.BufferGeometry,
    private readonly near: number,
    material: THREE.Material,
    private readonly clips: Map<Motion, THREE.AnimationClip>,
    private readonly phase: number,
  ) {
    // 頂点は使い回し、どこまで描くか（近く用か遠く用か）だけを猫ごとに持つ
    const g = new THREE.BufferGeometry()
    for (const [name, a] of Object.entries(form.attributes)) g.setAttribute(name, a)
    g.setIndex(form.index)
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.25, 0), 0.7)
    const body = new THREE.Object3D(),
      list = BONES.map(({ name, parent, at }) => {
        const bone = new THREE.Bone(),
          from = BONES[parent]?.at ?? [0, 0, 0]
        bone.name = name
        bone.position.set(at[0] - from[0], at[1] - from[1], at[2] - from[2]).divideScalar(1000)
        this.bones.set(name, bone)
        ;(this.bones.get(BONES[parent]?.name) ?? body).add(bone)
        return bone
      }),
      rest = BONES.map(({ at }) => new THREE.Matrix4().makeTranslation(-at[0] / 1000, -at[1] / 1000, -at[2] / 1000))
    body.scale.setScalar(BUILDS[cat.build].scale)
    this.mesh = new THREE.SkinnedMesh(g, material)
    this.mesh.userData.coat = coatOf(cat.coat)
    this.mesh.renderOrder = 6
    this.mesh.frustumCulled = false
    this.root.add(body, this.mesh)
    this.mesh.bind(new THREE.Skeleton(list, rest), new THREE.Matrix4())
    this.root.visible = false
    this.mixer = new THREE.AnimationMixer(this.root)
  }

  /** 前の動作から、fade 秒かけて移る。 */
  private play(motion: Motion, fade: number): THREE.AnimationAction {
    const next = this.mixer.clipAction(this.clips.get(motion)!)
    next.reset().play()
    if (this.action) this.action.crossFadeTo(next, fade, false)
    return (this.action = next)
  }

  update(dt: number, camera: THREE.Camera, visible: boolean, casters: Caster[]) {
    const { cat, root } = this,
      d = camera.position.distanceTo(cat.pos)
    this.delay += dt
    const shown = root.visible
    root.visible = visible && d <= 24
    if (!root.visible) return
    this.close = d < (this.close ? FAR : NEAR)
    this.mesh.geometry.setDrawRange(this.close ? 0 : this.near, this.close ? this.near : Infinity)
    root.position.copy(cat.pos)
    // 瓦の当たり判定は波の山を通る。足先は山と谷の中ほどに置く。
    if (cat.ground === 'tile') root.position.y -= 0.025
    root.quaternion.setFromUnitVectors(up, cat.normal)
    root.rotateY(cat.yaw)
    root.rotateX(cat.pitch)
    const start = cat.motion !== this.motion,
      moving = cat.speed > 0 || cat.motion === 'Leap'
    if (start) {
      this.motion = cat.motion
      this.play(cat.motion, moving ? 0.11 : 0.36).time = this.phase * this.clips.get(cat.motion)!.duration
    }
    const action = this.action!
    if (cat.motion === 'Leap') {
      action.timeScale = 0
      action.time = cat.leap
    } else {
      const stride = (cat.motion === 'Run' ? 3.16 : 0.24) * (BUILDS[cat.build].scale / BUILDS.adult.scale)
      action.timeScale = moving ? cat.speed / stride : 1
    }
    if (!shown || start || moving || d < 6 || this.delay > 0.08) {
      const head = this.bones.get('Head')!
      // 同じ時刻ではミキサーが回転を書き直さない。前の視線を取り除いてから動作を進める
      if (this.pose.lengthSq()) head.quaternion.copy(this.pose)
      this.mixer.update(Math.min(0.15, this.delay))
      this.delay = 0
      this.pose.copy(head.quaternion)
      head.rotateY(cat.gaze)
    }
    if (d < 10) {
      root.updateMatrixWorld(true)
      this.shadows(d, casters)
    }
  }

  // 骨の両端を使って、足を上げた時も影を地面に残さない。
  private shadows(d: number, casters: Caster[]) {
    const k = this.cat.build === 'long' ? 1.2 : this.cat.build === 'kitten' ? 0.66 : 1
    let index = 0
    const capsule = (from: string, to: string, r: number, forward = 0) => {
      this.a.setFromMatrixPosition(this.bones.get(from)!.matrixWorld)
      this.b.setFromMatrixPosition(this.bones.get(to)!.matrixWorld)
      this.b.x += forward * k * Math.sin(this.cat.yaw)
      this.b.z += forward * k * Math.cos(this.cat.yaw)
      const h = this.axis.subVectors(this.b, this.a).length() / 2
      const c = (this.shade[index] ??= {
        pos: new THREE.Vector3(),
        rot: new THREE.Quaternion(),
        shape: { kind: 'capsule', h, r: r * k },
        reach: 0,
        dark: 1,
      })
      index++
      c.pos.lerpVectors(this.a, this.b, 0.5)
      c.rot.setFromUnitVectors(up, this.axis.normalize())
      c.reach = h + r * k
      if (c.shape.kind === 'capsule') c.shape.h = h
      casters.push(c)
    }
    capsule('Hips', 'Chest', 0.074)
    capsule('Neck', 'Head', 0.056, 0.036)
    if (d > 5) return
    capsule('Tail1', 'Tail5', this.cat.build === 'long' ? 0.035 : 0.016)
    for (const side of ['L', 'R']) {
      capsule('Shoulder' + side, 'FrontPaw' + side, 0.019)
      capsule('Thigh' + side, 'HindPaw' + side, 0.024)
    }
  }
}

export class Strays {
  private readonly sphere = new THREE.Sphere(new THREE.Vector3(), 0.7)
  private constructor(private readonly bodies: Body[]) {}

  static async load(cats: Neighbor[], scene: THREE.Scene, S: Shading, assets: Assets) {
    const clips = new Map(moves().map((c) => [c.name as Motion, c])),
      hides = Object.fromEntries(
        await Promise.all(
          (['short', 'long'] as const).map(async (name) => {
            const [data, photo] = await Promise.all([assets.bin(`play/cat-${name}.bin.gz`), assets.color(`cat-${name}`)])
            return [name, { hide: read(data), material: dress(photo, S) }] as const
          }),
        ),
      ),
      forms = new Map<Build, THREE.BufferGeometry>(),
      group = new THREE.Group()
    const bodies = cats.map((cat, i) => {
      const { hide, material } = hides[BUILDS[cat.build].hide]
      let form = forms.get(cat.build)
      if (!form) forms.set(cat.build, (form = shape(hide, cat.build)))
      return new Body(cat, form, hide.near, material, clips, (i * 0.381966) % 1)
    })
    group.add(...bodies.map((b) => b.root))
    scene.add(group)
    return new Strays(bodies)
  }

  update(dt: number, camera: THREE.Camera, frustum: THREE.Frustum, casters: Caster[]) {
    for (const b of this.bodies) {
      this.sphere.center.copy(b.cat.pos)
      b.update(dt, camera, frustum.intersectsSphere(this.sphere), casters)
    }
  }
}

/** 町の日陰・照り返し・露出を、動く猫にも使う。材質は形ごとに 1 つで、毛色は猫ごとに変わる。 */
function dress(photo: THREE.Texture, S: Shading): THREE.Material {
  const color = Fn(() => {
      const albedo = coat(texture(photo).rgb).toVar(),
        n = normalWorld.normalize()
      return S.shade({ albedo, rough: float(0.85), normal: n, geo: n, bias: 1.2, translucency: albedo.mul(0.06) })
    })(),
    m = solid('neighbor', vec4(color, S.fadeNear(float(1), 0.055, 0.16)))
  m.alphaTest = 0.5
  m.side = THREE.FrontSide
  return m
}
