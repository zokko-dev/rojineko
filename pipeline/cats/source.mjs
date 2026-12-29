// cat-3d（キジ白）のブラウザ版の素材を読む。長さは m、+Y が上、+Z が鼻先、+X が猫の左。
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'

const TYPES = { f4: Float32Array, u4: Uint32Array, u2: Uint16Array, u1: Uint8Array, i2: Int16Array }
const json = (path) => JSON.parse(readFileSync(path, 'utf8'))
/** ファイルの中身を、数の列として切り出せるようにする。 */
const open = (path) => {
  const file = readFileSync(path),
    bytes = file.buffer.slice(file.byteOffset, file.byteOffset + file.length)
  return (type, count, at) => new TYPES[type](bytes, at, count)
}

/** web は cat-3d/kijishiro/web の道。 */
export function source(web) {
  const cat = join(web, 'public/cat'),
    mesh = json(join(cat, 'mesh.json')),
    data = open(join(cat, 'mesh.bin')),
    clips = json(join(web, 'dev/clips.json')),
    poses = open(join(web, 'dev/clips.bin'))
  const skeleton = json(join(cat, 'skeleton.json'))
  return {
    skeleton,
    palette: json(join(cat, 'coat.json')),
    kinds: mesh.kinds,
    array(name) {
      const [type, size, count, at] = mesh.arrays[name]
      return data(type, size * count, at)
    },
    /** 絵を size 画素の正方形にして読む。値は 0〜1 で、赤・緑・青の順。 */
    async image(name, size) {
      const { data } = await sharp(join(cat, `${name}.avif`))
        .resize(size, size, { kernel: 'lanczos3' })
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true })
      return Float32Array.from(data, (v) => v / 255)
    },
    /** 焼き込んだ動き。turns は骨ごとの四元数、shifts は moving の骨の、親から見た位置。どちらもフレームの順。 */
    clip(name) {
      const c = clips.clips[name],
        n = skeleton.bones.length,
        { moving } = clips,
        wide = moving.length * 3 + 2
      return {
        ...c,
        fps: clips.fps,
        moving,
        wide,
        turns: poses('i2', c.frames * n * 4, c.offset),
        shifts: poses('f4', c.frames * wide, c.offset + c.frames * n * 8),
      }
    },
  }
}
