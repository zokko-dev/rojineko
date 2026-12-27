import MADE from './made.json'
import WGSL from './made.wgsl?raw'

/** 写真を使わず、計算だけで作る材質。式は made.wgsl、数は pipeline/made.py が書き出す made.json にある。 */
export interface Made {
  /** 出来上がった絵の一辺（画素）と、それが実物の何 m か。 */
  size: number
  span: number
  /** 乱数の列。how は値の作り方、cells は升目の数、low と high は 0〜1 に伸ばすときの両端、state と inc は始まりの状態（16 進数）。 */
  streams: { how: number; cells: number; low: number; high: number; state: string; inc: string }[]
  /** 1 枚ごとの色むら・色み・高さ。 */
  pieces: number[]
}

/** 計算だけで作る材質の名前。並びは made.wgsl の kind と同じ。 */
export const NAMES = Object.keys(MADE)
/** その材質の作り方。計算だけでは作らない材質では undefined。 */
export const madeOf = (name: string): Made | undefined => (MADE as Record<string, Made>)[name]
/** made.wgsl の kind。 */
export const kindOf = (made: Made): number => Object.values<Made>(MADE).indexOf(made)

/** 送る前の、1 つの材質ぶんの計算。draw は、絵 top への計算を積む。kind は絵の種類（0 = 色と粗さ、1 = 凹凸、2 = 陰）で、0 から順に送る。 */
interface Drawing {
  sources: { destroy(): void }[]
  draw: (commands: GPUCommandEncoder, top: GPUTextureView, kind: number) => void
}

/** made.wgsl の Stream 1 つの大きさ（4 バイトを 1 とする）と、draw の 1 組が引く乱数の数。 */
const WORDS = 22,
  BATCH = 64 * 256

/** 計算だけで作る絵（made.wgsl）を、GPU に頼む。 */
export class Maker {
  /** 組み立てに時間が掛かるので、素材を落とす裏で先に始めておく。 */
  private readonly pipelines: Promise<Record<string, GPUComputePipeline>>
  /** 組み立てが済んだとき。失敗したときも進み、使う所（prepare）へ伝わる。 */
  readonly ready: Promise<unknown>

  constructor(private readonly device: GPUDevice) {
    const module = device.createShaderModule({ code: WGSL })
    this.pipelines = Promise.all(
      ['draw', 'paint', 'raise', 'bend', 'shade'].map(async (entryPoint) => [
        entryPoint,
        await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint } }),
      ]),
    ).then(Object.fromEntries)
    this.ready = this.pipelines.catch(() => {})
  }

  async prepare(made: Made): Promise<Drawing> {
    const { device } = this,
      pipelines = await this.pipelines,
      { size, span, streams } = made,
      buffer = (length: number, usage: GPUBufferUsageFlags, fill?: (data: ArrayBuffer) => void) => {
        const b = device.createBuffer({ size: length, usage, mappedAtCreation: Boolean(fill) })
        fill?.(b.getMappedRange())
        if (fill) b.unmap()
        return b
      },
      digits = (hex: string) => Array.from({ length: 8 }, (_, i) => parseInt(hex.slice(28 - i * 4, 32 - i * 4), 16)),
      // むらは、升目の数が 1・2・4・8 倍の 4 段を重ねる
      counts = streams.map(({ how, cells }) => cells * cells * (how === 0 ? 1 + 4 + 16 + 64 : 1)),
      total = counts.reduce((a, b) => a + b),
      buffers = [
        buffer(16, GPUBufferUsage.UNIFORM, (data) => {
          new Int32Array(data).set([size, 0, kindOf(made)])
          new Float32Array(data)[1] = span
        }),
        buffer(streams.length * WORDS * 4, GPUBufferUsage.STORAGE, (data) => {
          let start = 0
          streams.forEach(({ how, cells, low, high, state, inc }, i) => {
            new Uint32Array(data).set([...digits(state), ...digits(inc), start, counts[i], how, cells], i * WORDS)
            new Float32Array(data).set([low, high], i * WORDS + 20)
            start += counts[i]
          })
        }),
        buffer(total * 4, GPUBufferUsage.STORAGE),
        buffer(made.pieces.length * 4, GPUBufferUsage.STORAGE, (data) => new Float32Array(data).set(made.pieces)),
        buffer(size * size * 4, GPUBufferUsage.STORAGE),
      ]
    return {
      sources: buffers,
      draw: (commands, top, kind) => {
        const [params, table, grid, pieces, heights] = buffers.map((b) => ({ buffer: b })),
          parts = { 0: params, 1: table, 3: grid, 4: pieces },
          pass = commands.beginComputePass(),
          step = (name: string, bindings: Record<number, GPUBindingResource>, x = size / 8, y = x) => {
            const entries = Object.entries(bindings).map(([binding, resource]) => ({ binding: Number(binding), resource }))
            pass.setPipeline(pipelines[name])
            pass.setBindGroup(0, device.createBindGroup({ layout: pipelines[name].getBindGroupLayout(0), entries }))
            pass.dispatchWorkgroups(x, y)
          }
        if (kind === 0) {
          step('draw', { 1: table, 2: grid }, Math.ceil(Math.max(...counts) / BATCH), streams.length)
          step('paint', { ...parts, 5: top })
        } else if (kind === 1) {
          step('raise', { ...parts, 6: heights })
          step('bend', { 0: params, 5: top, 6: heights })
        } else step('shade', { ...parts, 5: top })
        pass.end()
      },
    }
  }
}
