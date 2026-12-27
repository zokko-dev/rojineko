// 形・光・当たり判定のデータを、配る形（gzip）に荷造りする。 node pipeline/parcel.mjs [名前 …]   build/world/* -> public/world/*.gz
// 名前を付けなければ、いま配っている物（public/world/ に .gz がある物）を、選び抜いた形（CHOSEN）のほかはすべてやり直す。新しく配り始める物は、1 度だけ名前を付けて走らせる。
// 並べ替え方（src/core/parcel.ts）をひととおり試し、いちばん縮んだものを使う。Node.js 22.18 以降が要る（.ts をそのまま読むため）。
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { gzipSync } from 'node:zlib'
import { Order, pack, scatter } from '../src/core/parcel.ts'
import { packFolds } from '../src/play/folds.ts'

const FROM = new URL('../build/world/', import.meta.url),
  TO = new URL('../public/world/', import.meta.url)
/** 縮み方の見当を付けるための、速い圧縮。 */
const roughly = (b) => gzipSync(b, { level: 9, memLevel: 9 }).length
/** 仕上げの圧縮。時間をかけて詰めるだけで、形はふつうの gzip と同じ。 */
const gzip = (b) =>
  new Promise((done, fail) => {
    const code =
        'import sys, zopfli.gzip as z; sys.stdout.buffer.write(z.compress(sys.stdin.buffer.read(), numiterations=3, blocksplittingmax=0))',
      p = execFile('uv', ['run', '--with', 'zopfli', 'python', '-c', code], { encoding: 'buffer', maxBuffer: 2 ** 28 }, (e, out) =>
        e ? fail(e) : done(out),
      )
    p.stdin.end(b)
  })

/** 中身の並びが決まっていない .bin で試す、1 行のバイト数。 */
const WIDTHS = [4, 8, 12, 16]

/** いちばん縮む並べ替え方を選ぶ。widths は試す 1 行のバイト数、backs は差をとる相手までの行数、steps は差のとり方。 */
function best(bytes, widths, backs = [1], steps = [Order.ByteSteps]) {
  const tries = widths.flatMap((width) => [
    { bytes, order: Order.Planes, width },
    ...backs.flatMap((back) => steps.map((order) => ({ bytes, order, width, back }))),
  ])
  return [{ bytes, order: Order.AsIs, width: 1 }, ...tries]
    .map((s) => ({ s, size: roughly(scatter(s)) }))
    .reduce((a, b) => (b.size < a.size * 0.99 ? b : a))
}

/** 町の組み立ての手順は、見出しの後に、4 バイトの整数の列が並ぶ。列ごとに、並べ替え方を選ぶ。 */
function table(file) {
  let at = 4 + file.readUInt32LE(0)
  const head = file.subarray(0, at),
    { cols } = JSON.parse(head.subarray(4))
  return [
    { bytes: head, order: Order.AsIs, width: 1 },
    ...cols
      .flatMap(([, n, unit]) => (unit ? [n, n] : [n]))
      .map((n) => best(file.subarray(at, (at += n * 4)), [4], [1, 2, 3, 4, 6], [Order.LongSteps]).s),
  ]
}

/** 床に落ちた洗濯物の形は、専用の縮め方で縮める。 */
const folds = ({ buffer, byteOffset, length }) => [
  { bytes: packFolds(buffer.slice(byteOffset, byteOffset + length)), order: Order.AsIs, width: 1 },
]

/**
 * 光の格子は、使う点の表（どれも 0 か 1）から始まる。build/ は Git に入らないので、前の版の形のまま残っていることがある。
 * そのまま詰めると、配っている正しい物が、ゲームの読めない物に置き換わるので、書き込む前に止める。
 */
function probes(file) {
  const { n } = JSON.parse(readFileSync(new URL('light.json', TO))).probe
  if (file.subarray(0, n[0] * n[1] * n[2]).some((v) => v > 1))
    throw new Error('build/world/probe.bin が前の版の形のまま。pipeline/ で export.py light を走らせて作り直す（build.sh の avif light）')
  return [best(file, WIDTHS).s]
}

/** 中身に合わせた縮め方がある物。 */
const OWN = { 'town.bin': table, 'folds.bin': folds, 'probe.bin': probes }
/** 選び抜いた形なので、作り直しに巻き込まない物。名前を付けて走らせたときだけ、置き換える。 */
const CHOSEN = ['folds.bin']

const place = (name) => new URL(`${name}.gz`, TO),
  named = process.argv.slice(2),
  made = readdirSync(FROM)
// build/world/ には、前の版が置いて、もう配らない物が残っていることがある。拾うと、消したはずの物がまた配られてしまう
const old = named.length ? [] : made.filter((name) => !existsSync(place(name)))
if (old.length) console.log('配っていないので飛ばす:', old.join('、'))
const all = made.filter((name) => !old.includes(name) && !CHOSEN.includes(name))

await Promise.all(
  (named.length ? named : all).map(async (name) => {
    const file = readFileSync(new URL(name, FROM)),
      sections = OWN[name]?.(file) ?? [best(file, name.endsWith('.bin') ? WIDTHS : []).s],
      out = await gzip(pack(sections))
    writeFileSync(place(name), out)
    console.log(name, `${(file.length / 1e6).toFixed(2)} → ${(out.length / 1e6).toFixed(2)} MB`)
  }),
)
