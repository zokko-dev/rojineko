// 起動時に作る材質が、GPU・CPU の控え・pipeline で同じ絵になっているかを確かめる。 node tests/made.mjs
//   計算だけで作る材質   … made.wgsl・handmade.ts・textures.py。先に python3 pipeline/textures.py cblock dohan kawara_far を走らせておく
//   写真の一部から作る材質 … quilt.wgsl・patchwork.ts・quilt.py。先に pipeline/quilt.py を走らせておく
// npm run dev も動かしておく
import { ok, open } from './browser.mjs'

const { b, p, log } = await open({ dpr: 1 })
const results = await p.evaluate(async () => {
  const { Maker, NAMES, madeOf } = await import('/src/render/maker.ts'),
    { compute } = await import('/src/render/handmade.ts'),
    { FILES, places, quiltOf } = await import('/src/render/quilt.ts'),
    { unpack } = await import('/src/core/parcel.ts'),
    { Quilter } = await import('/src/render/quilter.ts'),
    { read: pixels, sew } = await import('/src/render/patchwork.ts'),
    { default: quilts } = await import('/src/render/quilts.json'),
    { device } = window.__cat.renderer.backend,
    maker = new Maker(device),
    quilter = new Quilter(device),
    open = async (path) => createImageBitmap(await (await fetch(path)).blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }),
    /** 計算だけで作る材質。 */
    byMaker = async (name) => {
      const made = madeOf(name)
      return { sizes: Array(3).fill(made.size), folder: 'tex', drawing: await maker.prepare(made), planes: compute(made) }
    },
    /** 写真の一部から作る材質。 */
    byQuilter = async (name) => {
      const quilt = quiltOf(name),
        images = FILES.map((kind) => () => open(`/tex/${name}_${kind}.avif`)),
        map = places(await unpack(await (await fetch(`/tex/${name}_w.gz`)).arrayBuffer())),
        parts = await Promise.all(images.map(async (load) => pixels(await load())))
      return {
        sizes: [quilt.size, quilt.relief, quilt.relief],
        folder: 'quilt',
        drawing: await quilter.prepare(quilt, images, map),
        planes: [0, 1, 2].flatMap((kind) => sew(quilt, kind, parts, map)),
      }
    },
    { STORAGE_BINDING, COPY_SRC, COPY_DST, RENDER_ATTACHMENT } = GPUTextureUsage,
    results = []
  for (const [name, prepare] of [...NAMES.map((n) => [n, byMaker]), ...Object.keys(quilts).map((n) => [n, byQuilter])]) {
    const { sizes, folder, drawing, planes } = await prepare(name),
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
        const source = await open(`/build/${folder}/${name}_${k}.png`),
          texture = picture(source.width)
        device.queue.copyExternalImageToTexture({ source }, { texture }, [source.width, source.width])
        return read(texture)
      },
      tops = sizes.map(picture),
      commands = device.createCommandEncoder()
    tops.forEach((t, kind) => drawing.draw(commands, t.createView(), kind))
    device.queue.submit([commands.finish()])
    const [c, n, ...gpu] = await Promise.all([right('c'), right('n'), ...tops.map(read)]),
      /** 成分ごとの絵を、1 画素 4 バイトの絵にする。 */
      weave = (...planes) => {
        const out = new Uint8Array(planes[0].length * 4)
        planes.forEach((plane, i) => plane.forEach((v, q) => (out[q * 4 + i] = v)))
        return out
      },
      cpu = [weave(...planes.slice(0, 4)), weave(...planes.slice(4, 6)), weave(planes[6])],
      // 成分ごとの誤差。a の i 番目と、b の j 番目の成分を比べる
      off = (a, i, b, j) => {
        let sum = 0
        for (let q = 0; q < a.length; q += 4) sum += (a[q + i] - b[q + j]) ** 2
        return Math.sqrt((sum * 4) / a.length)
      }
    for (const [where, [color, dent, shade]] of Object.entries({ GPU: gpu, CPU: cpu }))
      results.push([
        `${name} ${where}`,
        [0, 1, 2, 3].map((i) => off(color, i, c, i)),
        [0, 1].map((i) => off(dent, i, n, i)),
        [off(shade, 0, n, 2)],
      ])
  }
  return results
})
// 縁の数画素だけは、textures.py の絵が反対側へつながっていないので違う
for (const [name, ...kinds] of results)
  ok(
    name,
    kinds.flat().every((v) => v < 0.5),
    ['色と粗さ', '凹凸', '陰'].map((k, i) => `${k} ${kinds[i].map((v) => v.toFixed(3))}`).join('  '),
  ) // 255 段階での誤差
if (log.length) console.log(log.slice(0, 8).join('\n'))
await b.close()
