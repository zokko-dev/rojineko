// 町の猫を、cat-3d のキジ白から、配る形まで作り直す。 node pipeline/cats/build.mjs [cat-3d/kijishiro/web の道]
//   → public/play/cat.bin.gz（形・骨・動き）、public/tex/cat-*_c.avif（毛色ごとの絵）、public/tex/cat_g.avif（毛筋の絵）
// 途中の絵と形は build/cats に残る。Node.js 22.18 以降（.ts をそのまま読むため）と uv が要る。
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import sharp from 'sharp'
import { pack } from '../../src/core/parcel.ts'
import { UV_STEPS, write } from '../../src/stray/model.ts'
import { body, whiskers } from './body.mjs'
import { motions, reduce } from './clips.mjs'
import { FINE, SIZE, paint } from './coats.mjs'
import { source } from './source.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url)),
  web = resolve(process.argv[2] ?? join(root, '../cat-3d/kijishiro/web')),
  work = join(root, 'build/cats')
mkdirSync(work, { recursive: true })

const cat = source(web),
  { bones, eye } = cat.skeleton,
  frame = reduce(bones),
  shape = await body(cat, frame.to),
  { clips, poses } = motions(cat, frame),
  data = pack(
    write({
      ...shape,
      bones: frame.list,
      eye: { at: eye.c, radius: +eye.r.toFixed(6), limbus: +eye.limbus.toFixed(4), axes: [eye.side, eye.up, eye.axis] },
      whiskers: whiskers(cat),
      clips,
      poses,
    }),
  )
console.log(`骨 ${frame.list.length} 動き ${clips.map((c) => `${c.name} ${c.frames}×${c.turns.length}`).join('、')}`)
writeFileSync(join(work, 'cat.bin'), data)

const config = await import(pathToFileURL(join(web, 'src/cat/CatConfig.ts')).href),
  { colors, grain } = await paint(cat, config),
  save = (name, data, size, channels) =>
    sharp(data, { raw: { width: size, height: size, channels } })
      .png()
      .toFile(join(work, `${name}.png`))
await Promise.all(Object.entries(colors).map(([name, data]) => save(`cat-${name}`, data, SIZE, 3)))
await save('cat', grain, FINE, 1)
// 絵のうち、形が使う所
const at = (v) => [3, 4].map((k) => ((shape.points[v * 5 + k] / UV_STEPS) * SIZE).toFixed(2)).join(),
  outline = Array.from(
    { length: shape.near.length / 3 },
    (_, f) => `M${at(shape.near[f * 3])}L${at(shape.near[f * 3 + 1])} ${at(shape.near[f * 3 + 2])}Z`,
  )
await sharp(
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}"><rect width="100%" height="100%"/><path d="${outline.join('')}" fill="#fff" stroke="#fff"/></svg>`,
  ),
  { unlimited: true },
)
  .flatten()
  .greyscale()
  .png()
  .toFile(join(work, 'used.png'))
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
    ...Object.keys(colors),
  ],
  { cwd: root, stdio: 'inherit' },
)
