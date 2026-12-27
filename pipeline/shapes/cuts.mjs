// 葉の型ごとに、三角形 1 枚から何枚までの、いちばん良い形を探しておく。 node pipeline/shapes/cuts.mjs   build/shapes/sprigs.json -> build/shapes/cuts.json（数分）
// 何枚にするかは、build.mjs が、使う回数と大きさを見て割り当てる。
import { readFileSync, writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { isMainThread, parentPort, Worker } from 'node:worker_threads'
import { Cutter, split } from './pieces.ts'

const FROM = new URL('../../build/shapes/', import.meta.url),
  sprigs = JSON.parse(readFileSync(new URL('sprigs.json', FROM))),
  /** 木ごとの、いちばん多い枚数。 */
  MOST = { tree: 10, kusu: 6, zelk: 5 }

if (isMainThread) {
  const jobs = Object.keys(MOST).flatMap((name) => sprigs[name].pieces.map((_, i) => [name, i])),
    out = Object.fromEntries(Object.keys(MOST).map((name) => [name, []]))
  await Promise.all(
    Array.from({ length: Math.min(+(process.env.THREADS ?? 99), availableParallelism(), jobs.length) }, async () => {
      const w = new Worker(new URL(import.meta.url))
      let next = () => {}
      w.on('message', (v) => next(v)).on('error', (e) => {
        throw e
      })
      for (let job = jobs.pop(); job; job = jobs.pop()) {
        w.postMessage(job)
        out[job[0]][job[1]] = await new Promise((done) => (next = done))
      }
      await w.terminate()
    }),
  )
  writeFileSync(new URL('cuts.json', FROM), JSON.stringify(out))
  console.log('小葉と軸', Object.values(out).flat(2).length)
} else {
  const masks = Object.fromEntries(
      Object.keys(MOST).map((name) => {
        const seen = readFileSync(new URL(`${name}.alpha`, FROM))
        return [name, { n: Math.sqrt(seen.length), seen }]
      }),
    ),
    short = (a, n) => Array.from(a, (v) => +v.toFixed(n))
  parentPort.on('message', ([name, i]) =>
    parentPort.postMessage(
      split(sprigs[name].pieces[i]).map((leaf) => {
        const c = new Cutter(leaf, masks[name])
        return {
          area: c.area,
          hole: c.hole,
          stalk: c.stalk,
          cuts: [...c.cuts(MOST[name], 3, 1200)]
            .sort((a, b) => a[0] - b[0])
            .map(([faces, { cost, pos, nor, uv, tris }]) => ({
              faces,
              cost,
              pos: short(pos, 7),
              nor: short(nor, 4),
              uv: short(uv, 6),
              index: [...tris],
            })),
        }
      }),
    ),
  )
}
