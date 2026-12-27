// 1 枚を描くのにかかる時間を測る。 node tests/perf.mjs 幅 高さ [倍率]
import { open } from './browser.mjs'
const [w = 1920, h = 1080, dpr = 1] = process.argv.slice(2).map(Number)
const { b, p } = await open({ width: w, height: h, dpr })
const spots = {
  路地を疾走: [0, -18, 0, 0, -5],
  庭: [-4, -5, 0, -50, 5],
  空き地の草: [4, 11.5, 0, 45, -4],
  大屋根から町を見渡す: [6.9, 4, 8.6, 200, -8],
  商店街を疾走: [25.7, -21, 0, 0, 0],
  境内: [0.6, 29.2, 1.4, 0, 5],
  商店街の屋根から: [32.4, 18, 7, 225, -8],
}
for (const [n, [x, y, z, yaw, pitch]] of Object.entries(spots)) {
  const r = await p.evaluate(
    async ({ x, y, z, yaw, pitch, run }) => {
      const g = window.__cat
      g.cat.place(x, z, -y, (-yaw * Math.PI) / 180)
      g.cat.pitch = (pitch * Math.PI) / 180
      g.run = true
      g.controls.script = run ? { y: 1, sprint: true } : {}
      await new Promise((r) => setTimeout(r, 700))
      // ゲームのループを止め、1 枚ずつ描いて GPU の完了を待つ（積み上がった命令の待ち時間や、CPU だけが先に進んだ見かけの速さを数えない）。
      // three.js は同じ画面更新のあいだシーンを描き直さないので、更新 1 回につき 1 枚だけ描く
      const queue = g.renderer.backend.device.queue,
        t = []
      g.renderer.setAnimationLoop(null)
      await queue.onSubmittedWorkDone()
      for (let i = 0; i < 70; i++) {
        await new Promise((r) => requestAnimationFrame(r))
        const a = performance.now()
        g.tick()
        await queue.onSubmittedWorkDone()
        t.push(performance.now() - a)
      }
      g.renderer.setAnimationLoop(g.tick)
      t.splice(0, 10)
      t.sort((a, b) => a - b)
      return { mean: t.reduce((a, b) => a + b, 0) / t.length, p95: t[Math.floor(t.length * 0.95)], p5: t[Math.floor(t.length * 0.05)] }
    },
    { x, y, z, yaw, pitch, run: n.endsWith('疾走') },
  )
  console.log(
    `${w}x${h}@${dpr}`,
    n,
    `平均 ${r.mean.toFixed(1)} ms (${Math.round(1000 / r.mean)} fps)`,
    `5〜95% ${r.p5.toFixed(1)}〜${r.p95.toFixed(1)} ms`,
  )
}
await b.close()
