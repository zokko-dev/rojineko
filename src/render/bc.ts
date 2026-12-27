import * as THREE from 'three/webgpu'
import { Trouble } from '../i18n'
import WGSL from './bc.wgsl?raw'
import type { Guess } from './guess'
import { Guesser } from './guesser'
import { guesswork } from './guesswork'
import { handmade } from './handmade'
import { Maker, type Made } from './maker'
import { patchwork } from './patchwork'
import type { Quilt } from './quilt'
import { Quilter } from './quilter'

/** GPU での置き方。encode は塊にする計算（bc.wgsl）、bytes は 4×4 画素の塊 1 つの大きさ、raw は圧縮できない端末での形式。 */
interface Kind {
  encode: string
  bytes: number
  bc: GPUTextureFormat
  raw: GPUTextureFormat
}
const COLOR: Kind = { encode: 'encode_color', bytes: 16, bc: 'bc7-rgba-unorm-srgb', raw: 'rgba8unorm-srgb' },
  LINEAR: Kind = { ...COLOR, bc: 'bc7-rgba-unorm', raw: 'rgba8unorm' },
  TWO: Kind = { encode: 'encode_two', bytes: 16, bc: 'bc5-rg-unorm', raw: 'rgba8unorm' },
  ONE: Kind = { encode: 'encode_one', bytes: 8, bc: 'bc4-r-unorm', raw: 'rgba8unorm' }

/** 見張る誤りの種類。計算の誤り、メモリ不足、機械の都合。 */
const FAULTS = ['validation', 'out-of-memory', 'internal'] as const

/** 大きな絵を分けて変えるときの、帯の高さ（画素）。 */
const STRIP = 512
/** バッファーの途中から使うときの、始まりの刻み（バイト）。GPU の決まり。 */
const ALIGN = 256

/** 圧縮した塊の 1 行の長さ。絵へ写すときの決まりで、刻みの倍数にそろえる。 */
const rowBytes = (width: number, bytes: number) => Math.ceil((Math.ceil(width / 4) * bytes) / ALIGN) * ALIGN
const whole = (n: number) => Math.ceil(n / 4) * 4

/** bc.wgsl の計算 1 回分。size は書き出す段の大きさ、cell は 1 回の計算が受け持つ画素の幅、row は塊の 1 行のバイト数。 */
interface Step {
  name: string
  size: readonly [number, number]
  bindings: Record<number, GPUBindingResource>
  cell?: number
  row?: number
}

/**
 * ほどいた絵を、GPU の上で圧縮形式（BC7・BC5・BC4）に変える。
 * 配るときは写真向けの AVIF で小さく、描くときは GPU がそのまま読める形にして、メモリと読み取りの時間を抑える。
 * BC を扱えない端末（多くのスマートフォン）では、縮小版だけを作り、圧縮せずに置く。
 */
export class BlockCompressor {
  private readonly module: GPUShaderModule
  private readonly quilter: Quilter
  private readonly maker: Maker
  private readonly guesser: Guesser
  private readonly pipelines = new Map<string, GPUComputePipeline>()
  private readonly compressed: boolean
  /** 途中で GPU が使えなくなったときの、その理由。 */
  private broken?: string

  constructor(private readonly device: GPUDevice) {
    this.module = device.createShaderModule({ code: WGSL })
    this.compressed = device.features.has('texture-compression-bc')
    this.quilter = new Quilter(device)
    this.maker = new Maker(device)
    this.guesser = new Guesser(device)
    device.lost.then(({ message }) => (this.broken = message || 'device lost'))
  }

  /**
   * GPU の誤りは、例外にならず、絵が真っ黒になって現れる。計算を積む前に watch、送った後に check を呼んで見つける。
   * あいだに待つ処理を挟むと、ほかの絵の誤りと混ざる。
   */
  private watch(): void {
    for (const fault of FAULTS) this.device.pushErrorScope(fault)
  }
  /** 送った計算が無事に終わるまで待つ。だめなら、読み込みの失敗として伝える。 */
  private async check(): Promise<void> {
    const { device } = this,
      found = FAULTS.map(() => device.popErrorScope())
    const error = await Promise.race([
      Promise.all([...found, device.queue.onSubmittedWorkDone()]).then((all) => all.find((e) => e)?.message),
      device.lost.then(({ message }) => message || 'device lost'),
    ]).catch((e: unknown) => String(e))
    if (error || this.broken) throw new Trouble('gpu', (error || this.broken)!.slice(0, 200))
  }

  /** 色の絵。alpha は、粗さや透過を入れた同じ大きさの灰色の絵。 */
  color(image: ImageBitmap, alpha?: ImageBitmap): Promise<THREE.Texture> {
    const size = [image.width, image.height] as const,
      sources = [this.upload(image, 'rgba8unorm'), ...(alpha ? [this.upload(alpha, 'r8unorm')] : [])],
      [color, rough] = sources.map((t) => t.createView()),
      bindings: Step['bindings'] = rough ? { 1: color, 2: rough } : { 1: color }
    return this.convert(COLOR, ...size, sources, (top) => [
      { name: rough ? 'gather_color' : 'gather_opaque', size, bindings: { ...bindings, 3: top } },
    ])
  }

  /** 1 成分の灰色の絵。正方形を縦に 2 枚積んだ絵なら、上を x、下を y に入れる。 */
  grey(image: ImageBitmap): Promise<THREE.Texture> {
    const { width, height } = image,
      two = height === width * 2,
      size = [width, two ? width : height] as const,
      source = this.upload(image, 'r8unorm')
    return this.convert(two ? TWO : ONE, ...size, [source], (top) => [
      { name: 'gather_stack', size, bindings: { 1: source.createView(), 3: top } },
    ])
  }

  /** 写真の一部から作る、1 つの材質の色・凹凸・陰。images は quilt.ts の FILES の順で、呼ぶとほどき始める。places は地図。GPU の計算に失敗したら、CPU で作る。 */
  async quilt(q: Quilt, images: (() => Promise<ImageBitmap>)[], places: Uint16Array<ArrayBuffer>): Promise<THREE.Texture[]> {
    try {
      const { sources, draw } = await this.quilter.prepare(q, images, places),
        textures = [COLOR, TWO, ONE].map((output, kind) => {
          const size = kind ? q.relief : q.size
          return this.convert(output, size, size, [], (top, commands) => (draw(commands, top, kind), []))
        })
      for (const s of sources) s.destroy() // 3 枚とも、もう送ってある
      return await Promise.all(textures)
    } catch (e) {
      if (this.broken) throw e
      console.warn('写真の一部からの組み立てを、CPU で行います', e)
      return this.finished(await patchwork(q, images, places))
    }
  }

  /** 色と凹凸だけが届く、1 つの材質の色・凹凸・陰。images は guess.ts の PARTS の順。GPU の計算に失敗したら、CPU で作る。 */
  async guess(g: Guess, images: (ImageBitmap | undefined)[]): Promise<THREE.Texture[]> {
    try {
      const [first, second, ...rest] = images,
        { size, relief, sources, draw } = await this.guesser.prepare(g, first!, second!, ...rest),
        // 粗さと陰の見当は、戻し終えた凹凸を読む
        [dent, color, mask] = [1, 0, 2].map((kind) => {
          const n = kind ? relief : size
          return this.convert([COLOR, TWO, ONE][kind], n, n, [], (top, commands) => (draw(commands, top, kind), []))
        })
      for (const s of sources) s.destroy() // 3 枚とも、もう送ってある
      return await Promise.all([color, dent, mask])
    } catch (e) {
      if (this.broken) throw e
      console.warn('粗さと陰の見当を CPU で付けます', e)
      return await this.finished(await guesswork(g, images))
    } finally {
      for (const image of images) image?.close()
    }
  }

  /** 計算だけで作る材質と、見当を付ける材質の、計算の組み立てが済むまで待つ。失敗しても進む（CPU で作る）。 */
  ready(): Promise<unknown> {
    return Promise.all([this.maker.ready, this.guesser.ready])
  }
  /** 計算だけで作る、1 つの材質の色・凹凸・陰。GPU の計算に失敗したら、CPU で作る。 */
  async make(made: Made): Promise<THREE.Texture[]> {
    try {
      const { size } = made,
        { sources, draw } = await this.maker.prepare(made),
        textures = [COLOR, TWO, ONE].map((output, kind) =>
          this.convert(output, size, size, [], (top, commands) => (draw(commands, top, kind), [])),
        )
      for (const s of sources) s.destroy() // 3 枚とも、もう送ってある
      return await Promise.all(textures)
    } catch (e) {
      if (this.broken) throw e
      console.warn('計算だけで作る材質を、CPU で作ります', e)
      return this.finished(await handmade(made))
    }
  }
  /** CPU で作った、色・粗さ・凹凸・陰の絵を GPU に置く。 */
  private finished([color, rough, dent, mask]: ImageBitmap[]): Promise<THREE.Texture[]> {
    return Promise.all([this.color(color, rough), this.grey(dent), this.grey(mask)])
  }

  /** 縮小版の要らない大きな絵（焼いた光）。帯に分けて変え、作業用のメモリを小さく保つ。BC を扱えない端末では null。 */
  async flat(image: ImageBitmap): Promise<THREE.Texture | null> {
    if (!this.compressed) return null
    this.watch()
    const { device } = this,
      { width, height } = image,
      row = rowBytes(width, LINEAR.bytes),
      strip = device.createTexture({
        size: [width, STRIP],
        format: 'rgba8unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
      }),
      blocks = device.createBuffer({ size: (row * STRIP) / 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC }),
      out = this.target(LINEAR.bc, width, height, 1)
    for (let y = 0; y < height; y += STRIP) {
      const h = Math.min(STRIP, height - y)
      device.queue.copyExternalImageToTexture({ source: image, origin: [0, y] }, { texture: strip }, [width, h])
      const commands = device.createCommandEncoder(),
        params = this.record(commands, [
          { name: LINEAR.encode, size: [width, h], bindings: { 1: strip.createView(), 4: { buffer: blocks } }, cell: 4, row },
        ])
      commands.copyBufferToTexture({ buffer: blocks, bytesPerRow: row }, { texture: out, origin: [0, y] }, [whole(width), whole(h)])
      device.queue.submit([commands.finish()])
      params.destroy()
    }
    image.close()
    strip.destroy()
    blocks.destroy()
    await this.check()
    return this.wrap(out, false)
  }

  /** 縮小版を作り、段ごとに圧縮する。gather は、いちばん細かい段 top を書く計算。sources は gather が使う絵や表で、使い終えたら手放す。 */
  private async convert(
    kind: Kind,
    width: number,
    height: number,
    sources: { destroy(): void }[],
    gather: (top: GPUTextureView, commands: GPUCommandEncoder) => Step[],
  ): Promise<THREE.Texture> {
    this.watch()
    const { device } = this,
      count = Math.floor(Math.log2(Math.max(width, height))) + 1,
      work = device.createTexture({
        size: [width, height],
        format: 'rgba8unorm',
        mipLevelCount: count,
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC,
      }),
      out = this.target(this.compressed ? kind.bc : kind.raw, width, height, count),
      used: { destroy(): void }[] = [...sources, work]
    let end = 0
    const levels = Array.from({ length: count }, (_, i) => {
      const size = [Math.max(1, width >> i), Math.max(1, height >> i)] as const,
        row = rowBytes(size[0], kind.bytes),
        from = end
      end += row * Math.ceil(size[1] / 4)
      return { size, row, from, view: work.createView({ baseMipLevel: i, mipLevelCount: 1 }) }
    })
    const commands = device.createCommandEncoder(),
      steps: Step[] = [
        ...gather(levels[0].view, commands),
        ...levels.slice(1).map(({ size, view }, i) => ({ name: 'shrink', size, bindings: { 1: levels[i].view, 3: view } })),
      ]
    if (this.compressed) {
      // 塊は、全部の段を 1 つのバッファーに並べる
      const buffer = device.createBuffer({ size: end, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC })
      for (const { size, row, from, view } of levels)
        steps.push({ name: kind.encode, size, bindings: { 1: view, 4: { buffer, offset: from } }, cell: 4, row })
      used.push(buffer, this.record(commands, steps, kind === COLOR))
      levels.forEach(({ size: [w, h], row, from }, mipLevel) =>
        commands.copyBufferToTexture({ buffer, offset: from, bytesPerRow: row }, { texture: out, mipLevel }, [whole(w), whole(h)]),
      )
    } else {
      used.push(this.record(commands, steps, kind === COLOR))
      levels.forEach(({ size }, mipLevel) => commands.copyTextureToTexture({ texture: work, mipLevel }, { texture: out, mipLevel }, size))
    }
    device.queue.submit([commands.finish()])
    for (const t of used) t.destroy() // 送った計算が終わるまでは、GPU の側で残る
    await this.check()
    return this.wrap(out, true)
  }

  /** 計算を順に積む。戻り値は設定の値を入れたバッファーで、送ったあとに手放す。 */
  private record(commands: GPUCommandEncoder, steps: Step[], color = false): GPUBuffer {
    const params = this.device.createBuffer({ size: steps.length * ALIGN, usage: GPUBufferUsage.UNIFORM, mappedAtCreation: true }),
      values = new Uint32Array(params.getMappedRange())
    steps.forEach(({ size, row = 0 }, i) => values.set([...size, Number(color), row / 4], (i * ALIGN) / 4))
    params.unmap()
    const pass = commands.beginComputePass()
    steps.forEach(({ name, size: [width, height], bindings, cell = 1 }, i) => {
      const pipeline = this.pipeline(name),
        entries = Object.entries({ 0: { buffer: params, offset: i * ALIGN, size: 16 }, ...bindings })
      pass.setPipeline(pipeline)
      pass.setBindGroup(
        0,
        this.device.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          entries: entries.map(([binding, resource]) => ({ binding: Number(binding), resource })),
        }),
      )
      pass.dispatchWorkgroups(Math.ceil(width / cell / 8), Math.ceil(height / cell / 8))
    })
    pass.end()
    return params
  }
  private pipeline(name: string): GPUComputePipeline {
    let p = this.pipelines.get(name)
    if (!p) {
      p = this.device.createComputePipeline({ layout: 'auto', compute: { module: this.module, entryPoint: name } })
      this.pipelines.set(name, p)
    }
    return p
  }

  private upload(image: ImageBitmap, format: GPUTextureFormat): GPUTexture {
    const size = [image.width, image.height],
      texture = this.device.createTexture({
        size,
        format,
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
      })
    this.device.queue.copyExternalImageToTexture({ source: image }, { texture }, size)
    image.close()
    return texture
  }

  private target(format: GPUTextureFormat, width: number, height: number, mipLevelCount: number): GPUTexture {
    return this.device.createTexture({
      size: [width, height],
      format,
      mipLevelCount,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    })
  }

  /** three.js の材質で使えるようにする。色の明るさの戻しは GPU の形式（-srgb）が行うので、three.js には何もさせない。 */
  private wrap(texture: GPUTexture, mips: boolean): THREE.Texture {
    const t = new THREE.ExternalTexture(texture as never)
    t.image = { width: texture.width, height: texture.height } as never
    t.minFilter = mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter
    t.magFilter = THREE.LinearFilter
    t.generateMipmaps = false
    t.colorSpace = THREE.NoColorSpace
    return t
  }
}
