// 町の猫を、元の素材から配る形まで作り直す。 node pipeline/cats/build.mjs [元の素材の置き場]
//   元の素材（cat.glb と maine-rigged.glb）→ public/play/cat-*.bin.gz（形）、public/tex/cat-*_c.avif（絵）
// 途中の絵と形は build/cats に残る。Node.js 22.18 以降（.ts をそのまま読むため）と uv が要る。
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { pack } from '../../src/core/parcel.ts'
import { write } from '../../src/stray/mesh.ts'
import { KINDS, body } from './body.mjs'
import { arrange, shoot } from './photo.mjs'
import { assign, choose, look } from './views.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url)),
  from = resolve(process.argv[2] ?? join(root, 'build/cat-review/grab3d')),
  work = join(root, 'build/cats')
/** 絵の幅（画素）。高さは、並べ終えたときに決まる。 */
const WIDTH = 2048
mkdirSync(work, { recursive: true })

for (const [kind, { shots, scale, face }] of Object.entries(KINDS)) {
  const { source, points, whole, low, step, near, far } = await body(kind, from),
    views = [...choose(points, near, shots).map((v) => ({ ...v, scale })), look([0, 0, 1], face.scale)],
    sheet = (faces) => {
      // 顔は、最後の、大きく写した 1 枚を使う。ほかの所には使わない
      const inFace = (f) =>
          [face.y, face.z].every((least, i) => [0, 1, 2].reduce((s, k) => s + points[faces[f * 3 + k] * 3 + 1 + i], 0) / 3 > least),
        favor = (k, f) => (k < shots ? 1 : inFace(f) ? 1.7 : 0)
      return { faces, views: assign(points, faces, views, favor) }
    },
    { tiles, sheets, size } = arrange(points, [near, far].map(sheet), views, WIDTH)
  await sharp(shoot(source, tiles, size), { raw: { width: size[0], height: size[1], channels: 3 } })
    .png()
    .toFile(join(work, `cat-${kind}.png`))
  writeFileSync(
    join(work, `cat-${kind}.bin`),
    pack(write({ points: whole, origin: low, step, near: sheets[0], far: sheets[1], views: tiles.map((t) => t.view), size })),
  )
}
execFileSync(
  'uv',
  [
    'run',
    '--with',
    'numpy',
    '--with',
    'scipy',
    '--with',
    'pillow>=13',
    '--with',
    'zopfli',
    'pipeline/cats/squeeze.py',
    ...Object.keys(KINDS),
  ],
  { cwd: root, stdio: 'inherit' },
)
