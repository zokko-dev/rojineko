// 元の素材（Grab3D、CC0）を読み、向きをそろえ、三角形を減らす。長さの単位は mm、+Y が上、+Z が鼻先。
import { NodeIO } from '@gltf-transform/core'
import { MeshoptSimplifier as S } from 'meshoptimizer'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { cross, unit } from './raster.mjs'

/** 位置の刻み（mm）。 */
const STEP = 0.08
/**
 * 元の素材と、作り方。子猫は、短毛の形を実行時に変えて作る（src/stray/rig.ts）。
 *   near・far … 近く用と遠く用の三角形の数
 *   shots … 写す向きの数、scale … 1 mm の画素数
 *   face … 正面から大きく写す顔。y と z がこれより大きい所
 *   pupils … 絵を写すときに描き足す、大きな丸い黒目。at は真ん中、round は横の半径（mm）。元の絵の瞳が小さく縦長なので、長毛だけに使う
 */
export const KINDS = {
  short: {
    file: 'cat.glb',
    sha: '1f6af2bf9d0cb49765c7fd681f9d94cef0f014ddb1a000a2cb5bcc8dd3a8140c',
    pose: turn,
    near: 20600,
    far: 6000,
    shots: 8,
    scale: 2.1,
    face: { y: 300, z: 205, scale: 3 },
  },
  long: {
    file: 'maine-rigged.glb',
    sha: '477bb68dc32066e0c85c8f0cf63afdb4dfd7cb0d197ff1c89a75264dc8d06ad6',
    pose: shrink,
    near: 33500,
    far: 9400,
    shots: 10,
    scale: 1.7,
    face: { y: 290, z: 185, scale: 2.5 },
    pupils: {
      at: [
        [-14.1, 349.9, 234.7],
        [23, 350.4, 225.3],
      ],
      round: 3.7,
    },
  },
}

const smooth = (a, b, x) => {
  const u = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return u * u * (3 - 2 * u)
}

/** 短毛: 正面へ向き直る。首の付け根から頭頂に向けて回転量を増やす。 */
function turn([px, py, pz]) {
  const c = Math.cos((41 * Math.PI) / 180),
    s = Math.sin((41 * Math.PI) / 180)
  let x = c * (px + 10) + s * (pz + 40),
    z = c * (pz + 40) - s * (px + 10)
  const y = py
  // 体軸を通す。胸の奥から首を回し、毎回、肩甲骨と頭との境を判定し直す
  x += smooth(-110, 26, z) * (1 - smooth(54, 170, z)) * 10 * smooth(85, 203, y)
  for (let i = 0; i < 16; i++) {
    const a = (-((60 / 16) * Math.PI) / 180) * smooth(211, 351, y + 0.6 * (z - 170)) * smooth(39, 166, z)
    ;[x, z] = [x * Math.cos(a) + (z - 173) * Math.sin(a), -x * Math.sin(a) + (z - 173) * Math.cos(a) + 173]
  }
  return [x, y, z]
}
/** 長毛: 大きさをそろえ、頭を体の真ん中に寄せる。 */
function shrink([px, py, pz]) {
  const x = (px + 5) * 0.65,
    y = py * 0.65,
    z = (pz - 100) * 0.65
  return [x - smooth(252, 316, y) * smooth(35, 136, z) * 11, y, z]
}

/** 点ごとの向き。まわりの三角形の向きを、面積で重みを付けて平均する。 */
export function normals(points, faces) {
  const n = new Float32Array(points.length)
  for (let i = 0; i < faces.length; i += 3) {
    const [a, b, c] = faces.subarray(i, i + 3),
      e = [0, 1, 2].map((k) => points[b * 3 + k] - points[a * 3 + k]),
      f = [0, 1, 2].map((k) => points[c * 3 + k] - points[a * 3 + k]),
      g = cross(e, f)
    for (const v of [a, b, c]) for (let k = 0; k < 3; k++) n[v * 3 + k] += g[k]
  }
  for (let i = 0; i < n.length; i += 3) n.set(unit([n[i], n[i + 1], n[i + 2]]), i)
  return n
}

/** 元の素材。points と faces は位置だけでまとめた形、uv は三角形の角ごと。 */
async function source({ file, sha, pose, pupils }, folder) {
  const bytes = readFileSync(join(folder, file))
  if (createHash('sha256').update(bytes).digest('hex') !== sha) throw Error(`元の素材が違います: ${file}`)
  const doc = await new NodeIO().readBinary(new Uint8Array(bytes)),
    prim = doc.getRoot().listMeshes()[0].listPrimitives()[0],
    p = prim.getAttribute('POSITION').getArray(),
    t = prim.getAttribute('TEXCOORD_0').getArray(),
    idx = prim.getIndices().getArray(),
    ids = new Map(),
    points = [],
    faces = new Uint32Array(idx.length),
    uv = new Float32Array(idx.length * 2)
  for (let i = 0; i < idx.length; i++) {
    const v = p.subarray(idx[i] * 3, idx[i] * 3 + 3),
      key = v.join()
    if (!ids.has(key)) {
      ids.set(key, ids.size)
      points.push(...pose([v[0] * 1000, v[1] * 1000, v[2] * 1000]))
    }
    faces[i] = ids.get(key)
    uv.set(t.subarray(idx[i] * 2, idx[i] * 2 + 2), i * 2)
  }
  const { data, info } = await sharp(prim.getMaterial().getBaseColorTexture().getImage())
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  return { points: Float32Array.from(points), faces, uv, image: { data, width: info.width, height: info.height }, pupils }
}

/** 元の素材と、軽くした形。遠く用は、近く用の点の一部だけを使う。 */
export async function body(kind, folder) {
  await S.ready
  const k = KINDS[kind],
    origin = await source(k, folder),
    fewer = (points, faces, count) =>
      S.simplifyWithAttributes(faces, points, 3, normals(points, faces), 3, [0.3, 0.3, 0.3], null, count * 3, 1, [])[0],
    near = fewer(origin.points, origin.faces, k.near).slice(),
    [remap, count] = S.compactMesh(near),
    exact = new Float32Array(count * 3)
  remap.forEach((to, i) => to < count && exact.set(origin.points.subarray(i * 3, i * 3 + 3), to * 3))
  const low = [0, 1, 2].map((c) => exact.reduce((m, v, i) => (i % 3 === c ? Math.min(m, v) : m), Infinity)),
    whole = Uint16Array.from(exact, (v, i) => Math.round((v - low[i % 3]) / STEP)),
    points = Float32Array.from(whole, (v, i) => low[i % 3] + STEP * v),
    far = fewer(points, near, k.far)
  console.log(kind, `三角形 ${origin.faces.length / 3} → ${near.length / 3} / ${far.length / 3}、点 ${count}`)
  return { source: origin, points, whole, low, step: STEP, near, far }
}
