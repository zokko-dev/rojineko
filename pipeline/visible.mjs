// その場所から見える区画を、事前に視線を飛ばして調べる。 node pipeline/visible.mjs [点の数] [光線の数]   build/occluders.bin -> build/world/vis.bin
// 見る側を 2 m 角 × 高さ 4 段に区切り、それぞれから数万本の視線を出す。視線が通った区画と、当たった面の区画に印を付ける。
import { readFileSync, writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { fileURLToPath } from 'node:url'
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'
import { BufferAttribute, BufferGeometry, DoubleSide, Ray } from 'three'
import { MeshBVH } from 'three-mesh-bvh'

const root = new URL('../', import.meta.url),
  file = (p) => fileURLToPath(new URL(p, root))
const json = (p) => JSON.parse(readFileSync(file(p), 'utf8'))
/** 見る側の升目。d は一辺（m）、layers は高さの段の境目（m）。実行時の src/render/sight.ts も同じ物を読む。 */
const VIEW = json('src/render/sightgrid.json')

/** 遊べる範囲を覆う升目の数。 */
const gridOf = (L) => ({ nx: Math.ceil((L.x1 - L.x0) / VIEW.d), nz: Math.ceil((L.z1 - L.z0) / VIEW.d) })

/** 視線をさえぎる三角形と、それぞれが属する区画の番号。 */
function openOccluders() {
  const b = readFileSync(file('build/occluders.bin')),
    buf = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength),
    n = new Int32Array(buf, 0, 1)[0]
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(buf, 4, n * 9), 3))
  return { bvh: new MeshBVH(g, { indirect: true }), id: new Int32Array(buf, 4 + n * 36, n) }
}

/** from 番目から step おきに、見る升目を受け持つ。戻り値は [升目の番号, 見える区画のビット列] の一覧。L は遊べる範囲、C は区画の分け方。 */
function work({ from, step, total, L, C, points, rays }) {
  const { bvh, id } = openOccluders(),
    { nx, nz } = gridOf(L),
    ray = new Ray(),
    out = []
  let s = 1234567 + from
  const rnd = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
  for (let q = from; q < total; q += step) {
    const l = Math.floor(q / (nx * nz)),
      iz = Math.floor((q % (nx * nz)) / nx),
      ix = q % nx,
      y0 = VIEW.layers[l],
      y1 = VIEW.layers[l + 1]
    const bits = new Uint8Array(Math.ceil(C.n / 8)),
      mark = (i) => {
        bits[i >> 3] |= 1 << (i & 7)
      }
    const along = (v, n) => Math.min(Math.max(Math.floor(v / C.d), 0), n - 1)
    /** その点のある区画に印を付ける。上下の段の分け目の近くでは、両方の段に付ける。 */
    const markAt = (x, y, z) => {
      const k = (along(x - C.x0, C.nx) + along(-z - C.y0, C.ny) * C.nx) * 2
      if (y < C.split + 0.35) mark(k)
      if (y > C.split - 0.35) mark(k + 1)
    }
    for (let a = 0; a < points; a++) {
      const px = L.x0 + (ix - 0.25 + 1.5 * rnd()) * VIEW.d,
        pz = L.z0 + (iz - 0.25 + 1.5 * rnd()) * VIEW.d,
        py = a % 3 === 0 ? y0 + 0.22 : y0 + rnd() * (y1 - y0)
      ray.origin.set(px, py, pz)
      for (let i = 0; i < rays; i++) {
        // 水平に近い向きを多めに
        const u = rnd() * 2 - 1,
          sy = Math.sign(u) * Math.abs(u) ** 1.6 * 0.96,
          c = Math.sqrt(1 - sy * sy),
          f = rnd() * 6.2831853
        ray.direction.set(Math.cos(f) * c, sy, Math.sin(f) * c)
        const h = bvh.raycastFirst(ray, DoubleSide, 0, 400),
          far = h ? h.distance : 400
        // 通り道の区画。細い物（電線・手すりなど）は面としては当たらないので、通っただけで見えるとみなす
        for (let t = 0; t <= Math.min(far, 110); t += 3) {
          const y = py + sy * t
          if (y > 9.6) break
          markAt(px + ray.direction.x * t, y, pz + ray.direction.z * t)
        }
        if (h) {
          mark(id[h.faceIndex])
          markAt(h.point.x, h.point.y, h.point.z)
        }
      }
    }
    out.push([q, bits])
  }
  return out
}

if (isMainThread) {
  const { limit: L, cells: C } = json('build/world/world.json'),
    points = Number(process.argv[2] ?? 12),
    rays = Number(process.argv[3] ?? 1600),
    t0 = Date.now()
  const { nx, nz } = gridOf(L),
    total = nx * nz * (VIEW.layers.length - 1),
    bytes = Math.ceil(C.n / 8),
    n = Math.max(1, Math.min(12, availableParallelism() - 2)),
    all = new Uint8Array(total * bytes)
  await Promise.all(
    Array.from(
      { length: n },
      (_, from) =>
        new Promise((ok, ng) => {
          const w = new Worker(new URL(import.meta.url), { workerData: { from, step: n, total, L, C, points, rays } })
          w.on('message', (m) => {
            for (const [q, b] of m) all.set(b, q * bytes)
          })
          w.on('error', ng)
          w.on('exit', ok)
        }),
    ),
  )
  writeFileSync(file('build/world/vis.bin'), all)
  let on = 0
  for (const v of all) for (let i = 0; i < 8; i++) on += (v >> i) & 1
  console.log(
    '見る升目',
    total,
    '区画',
    C.n,
    '見える割合',
    (on / total / C.n).toFixed(3),
    'KB',
    (all.length / 1024).toFixed(0),
    `${((Date.now() - t0) / 1000).toFixed(0)} 秒`,
  )
} else parentPort.postMessage(work(workerData))
