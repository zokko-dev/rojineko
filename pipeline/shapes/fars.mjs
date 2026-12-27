// 遠くで使う軽い形を選ぶ。 node pipeline/shapes/fars.mjs   build/props_*.glb -> build/shapes/fars.json（数分）
// 番号は、近くの形の角の、読む側での番号。替わる距離から描いて比べ、合格の線に届かない物には × を付けて記録に残す。
import { writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { isMainThread, parentPort, Worker } from 'node:worker_threads'
import { MeshoptSimplifier } from 'meshoptimizer/simplifier'
import { readNet } from '../../src/props/mesh.ts'
import { solid } from '../../src/props/shape.ts'
import { fine, woven } from './source.ts'
import { NearTeller } from './teller.ts'
import { passed, thin } from './thin.ts'
import { Writer } from './writer.ts'

const all = woven()
if (isMainThread) {
  const only = process.argv.slice(2),
    jobs = [...all].filter(([key, w]) => w.steps.length && (!only.length || only.includes(key.split(' ')[0]))).map(([key]) => key),
    out = {},
    pending = [...jobs]
  await Promise.all(
    Array.from({ length: Math.min(+(process.env.THREADS ?? 99), availableParallelism(), jobs.length) }, async () => {
      const w = new Worker(new URL(import.meta.url))
      let next = () => {}
      w.on('message', (v) => next(v)).on('error', (e) => {
        throw e
      })
      for (let job = pending.shift(); job; job = pending.shift()) {
        w.postMessage(job)
        out[job] = await new Promise((done) => (next = done))
      }
      await w.terminate()
    }),
  )
  for (const job of jobs)
    for (const [k, { index, gap }] of out[job].entries())
      console.log(
        passed(job, gap) ? '  ' : '× ',
        job.padEnd(44),
        String(all.get(job).steps[k].faces).padStart(5),
        '→',
        String(index.length / 3).padStart(5),
        '違い',
        gap.sore.toFixed(3),
        '面積',
        gap.area.toFixed(3),
        '穴',
        gap.hole.toFixed(3),
        '縮み',
        gap.pull.toFixed(3),
      )
  writeFileSync(
    new URL('../../build/shapes/fars.json', import.meta.url),
    JSON.stringify(Object.fromEntries(jobs.map((job) => [job, out[job].map((q) => [...q.index])]))),
  )
} else {
  await MeshoptSimplifier.ready
  parentPort.on('message', (key) => {
    const { piece, plant, steps } = all.get(key),
      shape = solid(readNet(new Writer(), new NearTeller(piece, fine(piece))))
    parentPort.postMessage(steps.map((step) => thin(shape, piece.mat, plant, step)))
  })
}
