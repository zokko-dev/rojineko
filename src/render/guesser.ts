import { LEVELS, weigh, type Guess, type Net } from './guess'
import WGSL from './guess.wgsl?raw'

/** 送る前の、1 つの材質ぶんの計算。draw は、絵 top への計算を積む。kind は絵の種類（0 = 色と粗さ、1 = 凹凸、2 = 陰）で、1・0・2 の順に送る。 */
interface Drawing {
  size: number
  relief: number
  sources: { destroy(): void }[]
  draw: (commands: GPUCommandEncoder, top: GPUTextureView, kind: number) => void
}

const STEPS = ['spread', 'turn', 'gather_waves', 'stack_dent', 'copy_dent', 'pool', 'halve'],
  /** 回路の計算は、1 段の枚数（4 で割った数）ごとに組み立てておく。 */
  NETS = ['sense', 'finish_color', 'finish_mask'],
  LAYERS = [1, 2, 4]
/** 設定の値 1 組の大きさ（バイト）。GPU の決まりで 256 の倍数にする。 */
const SLOT = 256

/** 色と凹凸から残りを作る計算（guess.wgsl）を、GPU に頼む。 */
export class Guesser {
  /** 組み立てに時間が掛かるので、素材を落とす裏で先に始めておく。 */
  private readonly pipelines: Promise<Record<string, GPUComputePipeline>>
  /** 組み立てが済んだとき。失敗したときも進み、使う所（prepare）へ伝わる。 */
  readonly ready: Promise<unknown>

  constructor(private readonly device: GPUDevice) {
    const module = device.createShaderModule({ code: WGSL })
    const build = async (key: string, entryPoint: string, constants = {}) => [
      key,
      await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint, constants } }),
    ]
    this.pipelines = Promise.all([
      ...STEPS.map((name) => build(name, name)),
      ...NETS.flatMap((name) => LAYERS.map((n) => build(name + n, name, { LAYERS: n }))),
    ]).then(Object.fromEntries)
    this.ready = this.pipelines.catch(() => {})
  }

  /** dent は縦に積んだ絵。rough と mask は、見当から外れた分。 */
  async prepare(g: Guess, color: ImageBitmap, dent: ImageBitmap, rough?: ImageBitmap, mask?: ImageBitmap): Promise<Drawing> {
    const { device } = this,
      pipelines = await this.pipelines,
      size = color.width,
      relief = dent.width,
      sources: { destroy(): void }[] = [],
      keep = <T extends { destroy(): void }>(x: T): T => (sources.push(x), x),
      picture = (image?: ImageBitmap, format: GPUTextureFormat = 'r8unorm') => {
        const { width, height } = image ?? { width: 1, height: 1 },
          t = keep(
            device.createTexture({
              size: [width, height],
              format,
              usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
            }),
          )
        if (image) device.queue.copyExternalImageToTexture({ source: image }, { texture: t }, [width, height])
        return t.createView()
      },
      canvas = (width: number, format: GPUTextureFormat, mipLevelCount = 1, layers = 1) =>
        keep(
          device.createTexture({
            size: [width, width, layers],
            format,
            mipLevelCount,
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING,
          }),
        ),
      buffer = (data: Float32Array | ArrayBuffer, usage: GPUBufferUsageFlags) => {
        const b = keep(device.createBuffer({ size: data.byteLength, usage, mappedAtCreation: true }))
        new Uint8Array(b.getMappedRange()).set(new Uint8Array(data instanceof ArrayBuffer ? data : data.buffer))
        b.unmap()
        return { buffer: b }
      },
      level = (t: GPUTexture, i: number, dimension: GPUTextureViewDimension = '2d') =>
        t.createView({ baseMipLevel: i, mipLevelCount: 1, dimension }),
      tones = picture(color, g.tones ? 'r8unorm' : 'rgba8unorm'),
      raw = picture(dent),
      flat = canvas(relief, 'rgba8unorm').createView(),
      toneLevels = canvas(relief, 'rgba16float', LEVELS),
      dentLevels = canvas(relief, 'rgba16float', LEVELS),
      smooth = device.createSampler({ addressModeU: 'repeat', addressModeV: 'repeat', magFilter: 'linear', minFilter: 'linear' })

    /** 設定の値。並びは guess.wgsl の Params と同じ。 */
    const settings = (
        n: number,
        more: { planes?: number; start?: number; guessed?: boolean; rest?: boolean; tail?: number; out?: number[] } = {},
      ) => {
        const data = new ArrayBuffer(SLOT),
          whole = new Uint32Array(data),
          real = new Float32Array(data)
        whole.set([
          n,
          relief,
          Math.log2(relief),
          more.planes ?? 0,
          more.start ?? 0,
          Number(more.guessed ?? false),
          Number(more.rest ?? false),
        ])
        real.set([g.bend?.down ?? 0, ...(g.bend?.mean ?? [0, 0]), g.bend?.gain ?? 1], 7)
        whole[11] = more.tail ?? 0
        if (g.tones) {
          real.set([...g.tones.base, 1], 12)
          g.tones.back.forEach((row, y) => row.forEach((v, x) => (real[16 + x * 4 + y] = v)))
        }
        real.set(g.middle, 28)
        real.set(g.scale, 36)
        real.set(more.out ?? [], 44)
        return buffer(data, GPUBufferUsage.UNIFORM)
      },
      step = (pass: GPUComputePassEncoder, name: string, bindings: Record<number, GPUBindingResource>, x: number, y = x) => {
        const entries = Object.entries(bindings).map(([binding, resource]) => ({ binding: Number(binding), resource }))
        pass.setPipeline(pipelines[name])
        pass.setBindGroup(0, device.createBindGroup({ layout: pipelines[name].getBindGroupLayout(0), entries }))
        pass.dispatchWorkgroups(x, y)
      },
      whole = settings(relief)

    /** 見当を付け、外れた分を足して、絵にする。n は絵の一辺。 */
    const finish = (
      pass: GPUComputePassEncoder,
      name: string,
      n: number,
      net: Net | null,
      rest: ImageBitmap | undefined,
      top: GPUTextureView,
    ) => {
      const layers = (net?.step.length ?? 4) / 4,
        parts = net ? weigh(net, n, relief) : [],
        starts: number[] = []
      let end = 0
      for (const { weights } of parts) {
        starts.push(end)
        end += weights.length
      }
      const table = new Float32Array(end + layers * 8)
      parts.forEach(({ weights }, i) => table.set(weights, starts[i]))
      if (net) table.set([...net.bias, ...net.turn], end)
      const weights = buffer(table, GPUBufferUsage.STORAGE),
        // 段ごとの足し算の途中。いちばん粗い段の下に、何も入っていない（0 の）段を 1 つ置く
        sums = canvas(n / 2, 'rgba16float', LEVELS, layers),
        inputs = (i: number) => {
          const at = Math.log2(relief / (n >> i))
          return at < 0 ? { 8: level(toneLevels, 0), 9: level(dentLevels, 0) } : { 8: level(toneLevels, at), 9: level(dentLevels, at) }
        }
      for (let i = LEVELS - 1; i > 0 && net; i--)
        step(
          pass,
          `sense${layers}`,
          {
            0: settings(n >> i, { planes: parts[i].planes, start: starts[i] / 4 }),
            1: tones,
            ...inputs(i),
            10: weights,
            11: level(sums, i, '2d-array'),
            12: smooth,
            13: level(sums, i - 1, '2d-array'),
          },
          Math.ceil((n >> i) / 8),
        )
      step(
        pass,
        name + layers,
        {
          0: settings(n, { planes: parts[0]?.planes ?? 5, guessed: Boolean(net), rest: Boolean(rest), tail: end / 4, out: net?.out }),
          1: tones,
          4: top,
          ...inputs(0),
          10: weights,
          11: level(sums, 0, '2d-array'),
          12: smooth,
          14: picture(rest),
        },
        n / 8,
      )
    }

    return {
      size,
      relief,
      sources,
      draw: (commands, top, kind) => {
        const pass = commands.beginComputePass()
        if (kind === 1) {
          if (g.bend) {
            const waves = { buffer: keep(device.createBuffer({ size: relief * relief * 8, usage: GPUBufferUsage.STORAGE })) },
              turns = Float32Array.from({ length: relief }, (_, i) => {
                const a = (-2 * Math.PI * (i >> 1)) / relief
                return i & 1 ? Math.sin(a) : Math.cos(a)
              }),
              circle = buffer(turns, GPUBufferUsage.STORAGE)
            step(pass, 'spread', { 0: whole, 1: raw, 2: waves, 3: circle }, relief, 1)
            step(pass, 'turn', { 0: whole, 2: waves, 3: circle }, relief, 1)
            step(pass, 'gather_waves', { 0: whole, 2: waves, 3: circle, 4: flat }, relief, 1)
          } else step(pass, 'stack_dent', { 0: whole, 1: raw, 4: flat }, relief / 8)
          step(pass, 'copy_dent', { 0: whole, 4: top, 5: flat }, relief / 8)
          step(pass, 'pool', { 0: whole, 1: tones, 5: flat, 6: level(toneLevels, 0), 7: level(dentLevels, 0) }, relief / 8)
          for (let i = 1; i < LEVELS; i++)
            step(
              pass,
              'halve',
              { 6: level(toneLevels, i), 7: level(dentLevels, i), 8: level(toneLevels, i - 1), 9: level(dentLevels, i - 1) },
              Math.ceil((relief >> i) / 8),
            )
        } else if (kind === 0) finish(pass, 'finish_color', size, g.rough, rough, top)
        else finish(pass, 'finish_mask', relief, g.mask, mask, top)
        pass.end()
      },
    }
  }
}
