import * as THREE from 'three/webgpu'
import type { N } from '../render/shading'

/**
 * 動く物と生き物の材質。
 * 不透明だが、影（shadow.ts）を町に落とした後で描くために、透ける物と同じ順番に並べる。
 */
export function solid(name: string, color: N): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, transparent: true, forceSinglePass: true })
  m.name = name
  m.blending = THREE.NoBlending
  m.depthWrite = true
  m.colorNode = color
  return m
}
