/** 1 匹ぶんの体。骨を組み、動作を混ぜて姿勢を作る。どの動作をいつ使うかは、使う側（strays.ts・self.ts）が決める。 */
import * as THREE from 'three/webgpu'
import type { Kit, Skins } from './kit'
import { ONCE, type Take } from './moves'
import type { Look } from './skins'

/** ひげを描く近さ（m）。これより遠いと、画素より細くて見えない。 */
const FINE = 2.6

export class Figure {
  readonly root = new THREE.Group()
  action?: THREE.AnimationAction
  take?: Take
  private readonly meshes: Record<keyof Skins, THREE.SkinnedMesh>
  private readonly mixer: THREE.AnimationMixer
  private readonly bones = new Map<string, THREE.Bone>()
  /** 動作を混ぜただけの姿勢。骨ごとの回転と位置。 */
  private readonly mixed: { bone: THREE.Bone; turn: THREE.Quaternion; at: THREE.Vector3 }[] = []
  private posed = false

  constructor(
    private readonly kit: Kit,
    skins: Skins,
    look: Look,
    size: number,
  ) {
    const { bones } = kit.model,
      holder = new THREE.Object3D(),
      list = bones.map(({ name, parent, at }) => {
        const bone = new THREE.Bone(),
          from = bones[parent]?.at ?? [0, 0, 0]
        bone.name = name
        bone.position.set(at[0] - from[0], at[1] - from[1], at[2] - from[2])
        this.bones.set(name, bone)
        ;(this.bones.get(bones[parent]?.name) ?? holder).add(bone)
        this.mixed.push({ bone, turn: new THREE.Quaternion(), at: new THREE.Vector3() })
        return bone
      }),
      skeleton = new THREE.Skeleton(
        list,
        bones.map(({ at }) => new THREE.Matrix4().makeTranslation(-at[0], -at[1], -at[2])),
      )
    holder.scale.setScalar(size)
    this.root.add(holder)
    // 頂点は使い回し、どこを描くか（近く用か遠く用か）だけを猫ごとに持つ
    const form = kit.forms.body,
      g = new THREE.BufferGeometry()
    for (const [name, a] of Object.entries(form.attributes)) g.setAttribute(name, a)
    g.setIndex(form.index)
    g.boundingSphere = form.boundingSphere
    const dress = (part: keyof Skins, shape: THREE.BufferGeometry, order: number) => {
      const m = new THREE.SkinnedMesh(shape, skins[part])
      m.renderOrder = order
      m.frustumCulled = false
      this.root.add(m)
      m.bind(skeleton, new THREE.Matrix4())
      return m
    }
    this.meshes = {
      body: dress('body', g, 6),
      eyes: dress('eyes', kit.forms.eyes, 6),
      whiskers: dress('whiskers', kit.forms.whiskers, 7),
    }
    this.look = look
    this.root.visible = false
    this.mixer = new THREE.AnimationMixer(this.root)
  }

  set look(look: Look) {
    for (const m of Object.values(this.meshes)) m.userData.look = look
  }
  bone(name: string): THREE.Bone {
    return this.bones.get(name)!
  }

  /** 見る遠さ d（m）と、近く用の形を使うかで、描く細かさを決める。 */
  detail(d: number, close: boolean): void {
    const { near } = this.kit.model
    this.meshes.body.geometry.setDrawRange(close ? 0 : near, close ? near : Infinity)
    this.meshes.whiskers.visible = d < FINE
  }

  /** 今の動作から、fade 秒かけて移る。at は始める所（0〜1）。 */
  play(take: Take, fade: number, at: number): void {
    const clip = this.kit.clips.get(take)!,
      next = this.mixer.clipAction(clip)
    next.reset()
    next.setLoop(ONCE.has(take) ? THREE.LoopOnce : THREE.LoopRepeat, Infinity)
    next.clampWhenFinished = true
    next.timeScale = 1
    next.play()
    next.time = at * clip.duration
    if (this.action && this.action !== next) this.action.crossFadeTo(next, fade, false)
    this.action = next
    this.take = take
  }

  /** 今の動作の、どこまで進んだか（0〜1）。 */
  get phase(): number {
    return this.action ? this.action.time / this.action.getClip().duration : 0
  }

  /** 動作を進めて姿勢を作り、adjust で直す（顔の向きや、足の位置）。直した分は、次に進める前に取り除く。 */
  pose(dt: number, adjust: () => void): void {
    // 値が変わらない骨には、ミキサーが書き直さない。前に直した分を、先に戻しておく
    if (this.posed)
      for (const { bone, turn, at } of this.mixed) {
        bone.quaternion.copy(turn)
        bone.position.copy(at)
      }
    this.mixer.update(dt)
    this.posed = true
    for (const { bone, turn, at } of this.mixed) {
      turn.copy(bone.quaternion)
      at.copy(bone.position)
    }
    adjust()
  }
}
