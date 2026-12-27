import * as THREE from 'three/webgpu'
import { depthMaterial } from '../render/shadowmap'
import type { Town } from '../render/world'
import { CARTON, crumple, type Carton, type Cartons } from './cartons'
import { seedOf, type PropLook } from './potted'

interface Shown {
  mesh: THREE.Mesh
  cast: THREE.Mesh
  left: number
  late: boolean
}

/** へこんだ・つぶれた段ボール箱を描く。もとのままの箱は、町の側で描く。 */
export class Crates {
  readonly group = new THREE.Group()
  private readonly shown = new Map<Carton, Shown>()
  private readonly dark = depthMaterial(null, null)

  static async load(town: Town, look: PropLook, cartons: Cartons): Promise<Crates> {
    const [{ geometry, skin }] = look.shape('box')
    return new Crates(town, cartons, geometry, await look.skin(skin, false))
  }

  private constructor(
    private readonly town: Town,
    private readonly cartons: Cartons,
    private readonly shape: THREE.BufferGeometry,
    private readonly skin: THREE.Material,
  ) {}

  update(): void {
    for (const c of this.cartons.list) {
      let s = this.shown.get(c)
      if (!c.stage) {
        if (!s) continue
        this.group.remove(s.mesh)
        this.town.shadow.scene.remove(s.cast)
        s.mesh.geometry.dispose()
        this.shown.delete(c)
        this.town.hide(c.prop, false)
        continue
      }
      if (!s) {
        this.shown.set(c, (s = this.make(c)))
        this.town.hide(c.prop, true)
      }
      // 影の地図は、町を描く前に描く。新しい形が届くのは次のコマなので、動き終えた後にもう 1 コマ描き直す
      const moved = s.left !== c.left
      if (!moved && !s.late) continue
      s.late = moved
      if (moved) {
        s.left = c.left
        this.bend(s.mesh.geometry, c)
      }
      this.town.shadow.track(c.pos.clone().setY(c.pos.y + CARTON.h / 2), 0.55)
    }
  }

  private make(c: Carton): Shown {
    const geometry = this.shape.clone(),
      mesh = new THREE.Mesh(geometry, this.skin),
      cast = new THREE.Mesh(geometry, this.dark),
      m = new THREE.Matrix4().compose(
        c.pos,
        new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), c.prop.r),
        new THREE.Vector3(c.prop.s, c.prop.s, c.prop.s),
      )
    for (const o of [mesh, cast]) {
      o.matrixAutoUpdate = o.matrixWorldAutoUpdate = o.frustumCulled = false
      o.matrixWorld.copy(m)
    }
    // へこんだ箱にも爪あとを重ねられるよう、町の面と同じく跡より先に描く。
    mesh.renderOrder = 0.75
    mesh.userData.seed = seedOf(c.prop)
    this.group.add(mesh)
    this.town.shadow.scene.add(cast)
    return { mesh, cast, left: 1, late: false }
  }

  private bend(g: THREE.BufferGeometry, c: Carton): void {
    const from = this.shape.getAttribute('position'),
      to = g.getAttribute('position'),
      p = new THREE.Vector3(),
      seed = 1 + seedOf(c.prop) * 5
    for (let i = 0; i < from.count; i++) {
      crumple(p.fromBufferAttribute(from, i), c.left, seed)
      to.setXYZ(i, p.x, p.y, p.z)
    }
    to.needsUpdate = true
    g.computeVertexNormals()
  }
}
