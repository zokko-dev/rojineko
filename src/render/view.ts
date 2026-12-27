import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import { bloom } from 'three/addons/tsl/display/BloomNode.js'
import { traa } from 'three/addons/tsl/display/TRAANode.js'
import type { N } from './shading'
import type { Town } from './world'

const {
  Fn,
  Loop,
  clamp,
  dot,
  float,
  fract,
  length,
  max,
  min,
  mix,
  mrt,
  output,
  pass,
  pow,
  screenCoordinate,
  screenUV,
  select,
  smoothstep,
  uniform,
  vec2,
  vec3,
  vec4,
  velocity,
} = TSL as unknown as Record<string, N>

/** 画面づくり: 時間方向のアンチエイリアス → 動きのぼけ → にじみ → 露出 → 階調 → 粒子。 */
export class View {
  readonly exposure = uniform(1)
  readonly blur = uniform(0.5)
  readonly rush = uniform(0)
  readonly lid = uniform(0)
  /** 閉じたまぶたを透ける日の赤み（日なたの昼寝）。0〜1。 */
  readonly glow = uniform(0)
  readonly grain = uniform(0)
  private readonly scenePass: N
  private readonly pipeline: THREE.RenderPipeline
  /** 始めの画面に写る物の材質。 */
  private readonly first = new Set<THREE.Material>()

  constructor(
    private readonly renderer: THREE.WebGPURenderer,
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
    private readonly town: Pick<Town, 'before' | 'choose'>,
  ) {
    renderer.toneMapping = THREE.NoToneMapping
    const sp = (this.scenePass = pass(scene, camera, { samples: 0 }))
    sp.setMRT(mrt({ output, velocity }))
    const color = sp.getTextureNode('output'),
      depth = sp.getTextureNode('depth'),
      vel = sp.getTextureNode('velocity')
    const aa = traa(color, depth, vel, camera) as N
    aa.useSubpixelCorrection = false
    const src = aa.getTextureNode()
    const moved = Fn(() => {
      const uv0 = screenUV,
        v = vel.sample(uv0).xy.mul(vec2(0.5, -0.5)).mul(this.blur).toVar()
      const len = length(v),
        cap = float(0.045)
      v.mulAssign(min(float(1), cap.div(max(len, 1e-6))))
      const j = fract(float(52.9829189).mul(fract(dot(screenCoordinate.xy.add(this.grain.mul(7.13)), vec2(0.06711056, 0.00583715))))).sub(
        0.5,
      )
      const sum = vec3(0).toVar()
      Loop(9, ({ i }: N) => {
        sum.addAssign(min(src.sample(clamp(uv0.add(v.mul(float(i).add(j).div(8).sub(0.5))), 0.001, 0.999)).rgb, vec3(40)))
      })
      return vec4(sum.div(9), 1)
    })()
    const glow = bloom(moved, 0.055, 0.75, 1.6) as N
    const graded = Fn(() => {
      const c = moved.rgb.add(glow.rgb).toVar(),
        q = screenUV.sub(0.5),
        r2 = dot(q, q)
      c.mulAssign(this.exposure)
      c.mulAssign(float(1).sub(smoothstep(0.1, 0.62, r2).mul(mix(0.34, 0.6, this.rush))))
      // まぶた
      const edge = float(0.5).sub(q.x.mul(q.x).mul(0.55)).mul(float(1).sub(this.lid)).mul(1.35),
        y = q.y.abs()
      const open = select(this.lid.greaterThan(0.001), float(1).sub(smoothstep(edge.sub(0.05), edge.add(0.03), y)), 1)
      c.assign(c.mul(open).add(vec3(0.017, 0.0068, 0.004).mul(float(1).sub(open)).mul(this.glow)))
      // 階調: AgX で白飛びを抑えたあと、朝の光らしく締めて色をのせる
      const g = pow(clamp((TSL as N).agxToneMapping(c, float(1)), 0, 1), vec3(1 / 2.2)).toVar()
      g.assign(clamp(mix(g, g.mul(g).mul(float(3).sub(g.mul(2))), 0.42), 0, 1))
      const l = dot(g, vec3(0.2627, 0.678, 0.0593))
      g.assign(clamp(mix(vec3(l), g, 1.13), 0, 1))
      g.mulAssign(mix(vec3(0.985, 0.995, 1.02), vec3(1.015, 1.0, 0.972), smoothstep(0.15, 0.75, l)))
      const h = (s: number) =>
        fract(TSL.sin(dot(screenCoordinate.xy.add(this.grain.mul(61.7 + s)), vec2(12.9898, 78.233)) as never).mul(43758.5453) as N)
      g.mulAssign(h(0).add(h(3.1)).sub(1).mul(0.028).add(1))
      return vec4(pow(clamp(g, 0, 1), vec3(2.2)), 1)
    })()
    this.pipeline = new THREE.RenderPipeline(renderer, graded)
  }

  /**
   * 始めの画面に写る物の描き方のプログラムを、最初の 1 枚の前に並行して組み立てる。
   * これがないと、初めての起動で 1 つずつ順に組み立てることになり、10 秒以上待たせてしまう。
   * camera は、始めの目の位置に合わせておく。
   */
  prepare(): Promise<void> {
    const { camera, first } = this,
      cone = new THREE.Frustum()
    this.town.choose(camera)
    cone.setFromProjectionMatrix(
      new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
      THREE.WebGPUCoordinateSystem,
    )
    this.scene.traverseVisible((o) => {
      const m = o as THREE.Mesh
      if (m.isMesh && !m.userData.later && (!m.frustumCulled || cone.intersectsObject(m))) first.add(m.material as THREE.Material)
    })
    return this.compile((m) => first.has(m.material as THREE.Material) && !m.userData.later)
  }

  /**
   * 残りの物の分を、メニューが出た後に、画面を止めないよう 1 つずつ組み立てる。遊んでいる途中で、初めて見る物のために止まらずに済む。
   * 振り向けば見える物を先に済ませ、userData.later の付いた物（割れた後の破片や、離れた所の物）は、間を空けてゆっくり進める。
   */
  async prepareLater(): Promise<void> {
    const near = new Set<THREE.Material>(),
      far = new Set<THREE.Material>()
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh,
        skin = m.material as THREE.Material
      if (m.isMesh && !this.first.has(skin)) (m.userData.later ? far : near).add(skin)
    })
    for (const [set, rest] of [
      [near, 0],
      [far, 60],
    ] as const)
      for (const skin of set) {
        await this.compile((m) => m.material === skin)
        await new Promise((r) => setTimeout(r, rest))
      }
  }

  /** wanted の物だけを、見えているかどうかにかかわらず組み立てる。 */
  private compile(wanted: (o: THREE.Mesh) => boolean): Promise<void> {
    const was: [THREE.Object3D, boolean, boolean][] = []
    this.scene.traverse((o) => {
      was.push([o, o.visible, o.frustumCulled])
      o.visible = !(o as THREE.Mesh).isMesh || wanted(o as THREE.Mesh)
      o.frustumCulled = false
    })
    // 組み立てる物を選ぶ所までは、この呼び出しの中で終わる
    const done = this.scenePass.compileAsync(this.renderer) as Promise<void>
    for (const [o, visible, culled] of was) {
      o.visible = visible
      o.frustumCulled = culled
    }
    return done
  }

  render(): void {
    this.town.before(this.renderer, this.camera)
    this.pipeline.render()
  }
}
