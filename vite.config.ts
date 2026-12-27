import { createHash } from 'node:crypto'
import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import type { Bundle } from 'virtual:bundles'

const ID = 'virtual:bundles'
/** 束ねずに、そのまま配る物。ファビコンと、SNS が直接読む画像。 */
const PLAIN = /^(?:favicon\.(?:ico|svg)|share\.jpg)$/
/**
 * public/ の素材の束ね方。上から順に、当てはまった組に入れる。count は束の数。並びは落とす順。front は、束のはじめに置いて先に届ける物。
 * 1 人が読むファイルの数（配信の枠はリクエストの数でも数える）を減らすため、数は少なくする。届いた所から順に使うので、束が大きくても起動は遅くならない。
 * どの束に入るかは、名前だけで決まる（seed は、大きさがそろう値を選んだもの）。素材を 1 つ直しても、変わる束は 1 つで済む。
 */
const GROUPS: { name: string; match: RegExp; count: number; seed: number; later: boolean; front?: RegExp }[] = [
  { name: 'town', match: /^(world|play|ui)\//, count: 1, seed: 0, later: false, front: /^world\/(town|world)\./ },
  { name: 'tex', match: /^tex\//, count: 3, seed: 21844, later: false },
  { name: 'later', match: /./, count: 1, seed: 0, later: true },
]
/** 束の番号を決めるための名前。同じ材質の絵（_c・_a・_n・_m など）は、1 つの束にそろえる。 */
const stem = (path: string) => path.replace(/_[a-z]\.(avif|webp|gz)$/, '')
const digest = (data: string | Uint8Array) => createHash('sha256').update(data)

/**
 * public/ の素材を、いくつかのファイルに束ねて dist/data/ に置く。読む側は src/core/files.ts。
 * 1 人が読むファイルの数を減らすため。中身はそのまま並べるだけで、どこに何があるかの一覧をプログラムに組み込む。
 * 束の名前には中身の印（ハッシュ）が付く。中身が変わると名前も変わるので、長く保存させておける。開発サーバーでは束ねない。
 */
function bundle(): Plugin {
  let folder = '',
    building = false
  const files = new Map<string, Uint8Array>()
  const list = async () =>
    (await readdir(folder, { recursive: true, withFileTypes: true }))
      .filter((f) => f.isFile() && !f.name.startsWith('.'))
      .map((f) =>
        join(f.parentPath, f.name)
          .slice(folder.length + 1)
          .replaceAll(sep, '/'),
      )
      .filter((f) => !PLAIN.test(f))
      .sort()

  const pack = async (paths: string[]): Promise<Bundle[]> => {
    const groups = GROUPS.map((g) => Array.from({ length: g.count }, () => [] as string[]))
    for (const p of paths) {
      const k = GROUPS.findIndex((g) => g.match.test(p)),
        { seed, count } = GROUPS[k]
      groups[k][
        digest(`${seed} ${stem(p)}`)
          .digest()
          .readUInt32LE() % count
      ].push(p)
    }
    for (const [k, { front }] of GROUPS.entries()) if (front) for (const g of groups[k]) g.sort((a, b) => +front.test(b) - +front.test(a))
    // 中身が同じ素材は 1 つだけ入れ、どの名前からも同じ所を読ませる
    const homes = new Map<string, { items: Bundle['items']; from: number }>()
    const made: Bundle[] = []
    for (const [k, g] of groups.entries())
      for (const [i, members] of g.entries()) {
        const items: Bundle['items'] = [],
          parts: Buffer[] = []
        let size = 0
        for (const path of members) {
          const data = await readFile(join(folder, path)),
            mark = digest(data).digest('hex'),
            home = homes.get(mark) ?? { items, from: size }
          home.items.push([path, home.from, data.length])
          if (homes.has(mark)) continue
          homes.set(mark, home)
          parts.push(data)
          size += data.length
        }
        const whole = Buffer.concat(parts),
          file = `${GROUPS[k].name}${i + 1}-${digest(whole).digest('base64url').slice(0, 8)}.bin`
        files.set(file, whole)
        made.push({ file, later: GROUPS[k].later, items })
      }
    return made
  }

  return {
    name: 'bundle',
    config: () => ({ build: { copyPublicDir: false } }),
    configResolved(c) {
      folder = c.publicDir
      building = c.command === 'build'
    },
    resolveId: (id) => (id === ID ? `\0${ID}` : undefined),
    async load(id) {
      if (id !== `\0${ID}`) return
      const paths = await list(),
        single: Bundle = { file: null, later: false, items: paths.map((p) => [p, 0, 0]) }
      return `export const bundles = ${JSON.stringify(building ? await pack(paths) : [single])}`
    },
    configureServer({ watcher, moduleGraph }) {
      const forget = (file: string) => {
        const m = moduleGraph.getModuleById(`\0${ID}`)
        if (m && file.startsWith(folder)) moduleGraph.invalidateModule(m)
      }
      watcher.on('add', forget).on('unlink', forget)
    },
    async writeBundle({ dir }) {
      await mkdir(join(dir!, 'data'), { recursive: true })
      for (const [name, data] of files) {
        await writeFile(join(dir!, 'data', name), data)
        console.log(`dist/data/${name}  ${(data.length / 1e6).toFixed(2)} MB`)
      }
      for (const f of (await readdir(folder)).filter((f) => PLAIN.test(f))) await copyFile(join(folder, f), join(dir!, f))
    },
  }
}

export default defineConfig({
  base: './',
  build: { target: 'esnext', chunkSizeWarningLimit: 3000 },
  server: { port: 5199, strictPort: true },
  plugins: [bundle()],
})
