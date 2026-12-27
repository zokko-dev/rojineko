import * as THREE from 'three/webgpu'
import { aside } from '../core/aside'
import type { Built, Spare } from '../town/build'
import type { Patch } from '../town/sort'

/** 組み立てた町。 */
export interface Raised extends Pick<Built, 'tiles' | 'collider'> {
  /** 描く単位。名前は「描画の組|L か V|まとまりと段|区画の番号」。 */
  patches: THREE.Mesh[]
  /** 動かせる自転車の形。 */
  bike: THREE.BufferGeometry
}

/** 組み立ての手順（town.bin.gz）から、裏の Worker で町を組み立てる。 */
export async function raise(file: Promise<Blob>): Promise<Raised> {
  const { patches, spare, tiles, collider } = await aside('town', file)
  return { patches: patches.map(patch), bike: bike(spare), tiles, collider }
}

/** 4 つずつ並んだ整数の、はじめの 3 つを使う列。 */
const three = (a: Int16Array | Int8Array) => new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(a, 4), 3, 0, true)

function patch({ name, pos, scale, at, nor, col, uv, uv1, index }: Patch): THREE.Mesh {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', three(pos))
  g.setAttribute('normal', three(nor))
  g.setAttribute('color', new THREE.BufferAttribute(col, 4, true))
  if (uv) g.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  if (uv1) g.setAttribute('uv1', new THREE.BufferAttribute(uv1, 2, true))
  g.setIndex(new THREE.BufferAttribute(index, 1))
  const m = new THREE.Mesh(g)
  m.name = name
  m.position.fromArray(at)
  m.scale.setScalar(scale)
  m.updateMatrixWorld()
  return m
}

function bike({ pos, nor, col, uv, index }: Spare): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3))
  g.setAttribute('color', new THREE.BufferAttribute(col, 4, true))
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  return g.setIndex(new THREE.BufferAttribute(index, 1))
}
