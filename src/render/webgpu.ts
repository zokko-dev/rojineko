import * as THREE from 'three/webgpu'

/** three.js の描画役。THREE.WebGPURenderer と同じ部品を組む。あちらは、使わない WebGL の予備まで持ってくるので、プログラムが大きくなる。 */
export function webgpu(options: THREE.WebGPURendererParameters & { canvas: HTMLCanvasElement }): THREE.WebGPURenderer {
  const renderer = new THREE.Renderer(new THREE.WebGPUBackend(options), options)
  return Object.assign(renderer, { library: new THREE.StandardNodeLibrary(), isWebGPURenderer: true as const })
}
