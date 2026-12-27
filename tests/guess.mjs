// 色と凹凸だけが届く材質が、GPU（src/render/guess.wgsl）・CPU の控え（src/render/guesswork.ts）・pipeline/guess.py で同じ絵になっているかを確かめる。 node tests/guess.mjs [材質 …]
//   先に pipeline/guess.py を走らせ（出来上がりを build/guess/ に置く）、npm run dev を動かしておく
import { ok, open } from './browser.mjs'

const { b, p, log } = await open({ dpr: 1 })
const results = await p.evaluate(async (names) => {
  const { Guesser } = await import('/src/render/guesser.ts'),
    { guessOf, PARTS } = await import('/src/render/guess.ts'),
    { fill, pixels } = await import('/src/render/guesswork.ts'),
    { default: all } = await import('/src/render/guesses.json'),
    { hasFile } = await import('/src/core/files.ts'),
    { device } = window.__cat.renderer.backend,
    guesser = new Guesser(device),
    { STORAGE_BINDING, COPY_SRC, COPY_DST, RENDER_ATTACHMENT } = GPUTextureUsage,
    results = []
  for (const name of names.length ? names : Object.keys(all)) {
    const g = guessOf(name),
      load = async (path) =>
        createImageBitmap(await (await fetch(path)).blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }),
      picture = (size) =>
        device.createTexture({
          size: [size, size],
          format: 'rgba8unorm',
          usage: STORAGE_BINDING | COPY_SRC | COPY_DST | RENDER_ATTACHMENT,
        }),
      read = async (texture) => {
        const size = texture.width,
          buffer = device.createBuffer({ size: size * size * 4, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }),
          commands = device.createCommandEncoder()
        commands.copyTextureToBuffer({ texture }, { buffer, bytesPerRow: size * 4 }, [size, size])
        device.queue.submit([commands.finish()])
        await buffer.mapAsync(GPUMapMode.READ)
        return new Uint8Array(buffer.getMappedRange())
      },
      right = async (k) => {
        const source = await load(`/build/guess/${name}_${k}.png`),
          texture = picture(source.width)
        device.queue.copyExternalImageToTexture({ source }, { texture }, [source.width, source.height])
        return read(texture)
      },
      images = await Promise.all(PARTS.map((k) => (hasFile(`tex/${name}_${k}.avif`) ? load(`/tex/${name}_${k}.avif`) : undefined))),
      { size, relief, draw } = await guesser.prepare(g, ...images),
      tops = [size, relief, relief].map(picture),
      commands = device.createCommandEncoder()
    for (const kind of [1, 0, 2]) draw(commands, tops[kind].createView(), kind)
    device.queue.submit([commands.finish()])
    const [c, a, n, ...gpu] = await Promise.all([...[...'can'].map(right), ...tops.map(read)]),
      t0 = performance.now(),
      planes = fill(g, ...images.map((image, i) => image && pixels(image, i || g.tones ? 1 : 3))),
      seconds = (performance.now() - t0) / 1000,
      weave = (...planes) => {
        const out = new Uint8Array(planes[0].length * 4)
        planes.forEach((plane, i) => plane.forEach((v, q) => (out[q * 4 + i] = v)))
        return out
      },
      cpu = [weave(...planes.slice(0, 4)), weave(...planes.slice(4, 6)), weave(planes[6])],
      off = (a, i, b, j) => {
        let sum = 0
        for (let q = 0; q < a.length; q += 4) sum += (a[q + i] - b[q + j]) ** 2
        return Math.sqrt((sum * 4) / a.length)
      }
    for (const [where, [color, dent, mask]] of Object.entries({ GPU: gpu, [`CPU ${seconds.toFixed(1)} 秒`]: cpu }))
      results.push([
        `${name} ${where}`,
        [0, 1, 2].map((i) => off(color, i, c, i)),
        [off(color, 3, a, 0)],
        [0, 1].map((i) => off(dent, i, n, i)),
        [off(mask, 0, n, 2)],
      ])
  }
  return results
}, process.argv.slice(2))
for (const [name, ...kinds] of results)
  ok(
    name,
    kinds.flat().every((v) => v < 0.7),
    ['色', '粗さ', '凹凸', '陰'].map((k, i) => `${k} ${kinds[i].map((v) => v.toFixed(3))}`).join('  '),
  ) // 255 段階での誤差。10 ビットの絵を 8 ビットに直す丸め方が、ブラウザと pipeline で少し違う
if (log.length) console.log(log.slice(0, 8).join('\n'))
await b.close()
