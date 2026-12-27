import * as THREE from 'three/webgpu'

/** 曲面に載せるために動かす量の上限（m）。玉ねぎの芽のような、玉でない所の形を崩さないため。 */
const MOVE = 0.004

/**
 * 角ばった玉（果物など）を、なめらかな形にする。三角形を n² 枚に分け、どの点も 1 つのなめらかな曲面へ寄せる。
 * 曲面は、中心からの向きごとの半径で表す。近くの頂点が接する平面までの距離を、近いほど重く混ぜて求める。
 * 同じ向きなら必ず同じ所になるので、模様の継ぎ目の両側で頂点の置き方が違っても、すき間が開かない。
 */
export function rounded(g: THREE.BufferGeometry, n: number): THREE.BufferGeometry {
  const P = g.getAttribute('position'),
    N = g.getAttribute('normal'),
    U = g.getAttribute('uv'),
    idx = g.index!,
    box = new THREE.Box3().setFromBufferAttribute(P as THREE.BufferAttribute),
    middle = box.getCenter(new THREE.Vector3()),
    knots = Array.from({ length: P.count }, (_, i) => {
      const p = new THREE.Vector3().fromBufferAttribute(P, i).sub(middle),
        way = new THREE.Vector3().fromBufferAttribute(N, i).normalize()
      return { p, way, dir: p.clone().normalize(), flat: p.dot(way) }
    }),
    // 頂点どうしの、およその開き（1 − cos）
    gap = 5 / knots.length,
    pos: number[] = [],
    nor: number[] = [],
    uv: number[] = [],
    out: number[] = [],
    made = new Map<string, [THREE.Vector3, THREE.Vector3]>()
  /** p（中心から）を曲面へ寄せた位置と、そこでの向き。 */
  const settle = (p: THREE.Vector3): [THREE.Vector3, THREE.Vector3] => {
    const key = `${p.x.toFixed(5)} ${p.y.toFixed(5)} ${p.z.toFixed(5)}`,
      done = made.get(key)
    if (done) return done
    const d = p.clone().normalize(),
      way = new THREE.Vector3()
    let sum = 0,
      far = 0
    for (const k of knots) {
      const w = Math.exp((d.dot(k.dir) - 1) / gap)
      if (w < 1e-4) continue
      const lean = d.dot(k.way)
      sum += w
      far += w * (lean > 0.35 ? k.flat / lean : k.p.length())
      way.addScaledVector(k.way, w)
    }
    const move = Math.max(-MOVE, Math.min(MOVE, far / sum - p.length())),
      r: [THREE.Vector3, THREE.Vector3] = [p.clone().addScaledVector(d, move).add(middle), way.normalize()]
    made.set(key, r)
    return r
  }
  for (let t = 0; t < idx.count; t += 3) {
    const k = [0, 1, 2].map((i) => idx.getX(t + i)),
      base = pos.length / 3
    for (let i = 0; i <= n; i++)
      for (let j = 0; j <= n - i; j++) {
        const w = [1 - (i + j) / n, i / n, j / n],
          p = new THREE.Vector3()
        k.forEach((q, h) => p.addScaledVector(knots[q].p, w[h]))
        const [q, way] = settle(p)
        pos.push(q.x, q.y, q.z)
        nor.push(way.x, way.y, way.z)
        uv.push(
          k.reduce((s, q, h) => s + w[h] * U.getX(q), 0),
          k.reduce((s, q, h) => s + w[h] * U.getY(q), 0),
        )
      }
    const at = (i: number, j: number) => base + i * (n + 1) - (i * (i - 1)) / 2 + j
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n - i; j++) {
        out.push(at(i, j), at(i + 1, j), at(i, j + 1))
        if (j < n - i - 1) out.push(at(i + 1, j), at(i + 1, j + 1), at(i, j + 1))
      }
  }
  const r = new THREE.BufferGeometry()
  r.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  r.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  r.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  r.setIndex(out)
  return r
}
