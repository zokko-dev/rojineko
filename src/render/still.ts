import * as THREE from 'three/webgpu'

interface Drawn {
  geometry: THREE.BufferGeometry
}
type Observer = new (builder: unknown) => { needsRefresh(o: Drawn, frame: { renderId: number }): number }
/** three.js の RenderObjectRefreshType と同じ値。 */
const NONE = 0,
  SHARED = 1,
  FULL = 2

/**
 * 動かない物の確認役。
 * three.js は、独自の計算をする材質の物すべてについて、行列や画像が変わっていないかを毎フレーム調べ直す。
 * 町の物は動かないので、はじめの 1 回と、小物の並びを入れ替えたときだけ全部を調べ、あとは材質ごとに 1 回、共通の値（カメラなど）だけを送る。
 */
class Still extends (THREE as unknown as { NodeMaterialObserver: Observer }).NodeMaterialObserver {
  private readonly seen = new WeakMap<Drawn, number>()
  private round = -1

  override needsRefresh(o: Drawn, frame: { renderId: number }): number {
    const v = (o.geometry.attributes.iAt as THREE.BufferAttribute | undefined)?.version ?? 0
    if (this.seen.get(o) !== v) {
      this.seen.set(o, v)
      this.round = frame.renderId
      return FULL
    }
    if (this.round !== frame.renderId) {
      this.round = frame.renderId
      return SHARED
    }
    return NONE
  }
}

/** 動かない物の材質に印を付ける。 */
export function still<T extends THREE.NodeMaterial>(m: T): T {
  ;(m as unknown as { setupObserver: (b: unknown) => unknown }).setupObserver = (b) => new Still(b)
  return m
}
