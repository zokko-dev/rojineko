import { PLANES, type Quilt } from './quilt'
import WGSL from './quilt.wgsl?raw'

/** 送る前の、1 つの材質ぶんの計算。sources は 3 枚とも送ったら手放す物、draw は、絵 top への計算を積む。kind は絵の種類（0 = 色と粗さ、1 = 凹凸、2 = 陰）。 */
interface Drawing {
  sources: { destroy(): void }[]
  draw: (commands: GPUCommandEncoder, top: GPUTextureView, kind: number) => void
}

/** 写真の一部から 1 枚の絵を作る計算（quilt.wgsl）を、GPU に頼む。 */
export class Quilter {
  /** 初めての機械では組み立てに 0.3 秒ほど掛かるので、素材を落とす裏で先に始めておく。 */
  private readonly pipelines: Promise<GPUComputePipeline[]>

  constructor(private readonly device: GPUDevice) {
    const module = device.createShaderModule({ code: WGSL })
    this.pipelines = Promise.all(
      ['lift', 'quilt'].map((entryPoint) => device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint } })),
    )
    this.pipelines.catch(() => {}) // 失敗は、使う所（prepare）へ伝わる
  }

  /** images は quilt.ts の FILES の順で、呼ぶとほどき始める。1 枚ずつほどいて GPU へ送り、すぐに手放す。places は地図。 */
  async prepare(q: Quilt, images: (() => Promise<ImageBitmap>)[], places: Uint16Array<ArrayBuffer>): Promise<Drawing> {
    const { device } = this,
      [lift, quilt] = await this.pipelines,
      pictures: GPUTexture[] = []
    for (const open of images) {
      const image = await open(),
        size = [image.width, image.height],
        texture = device.createTexture({
          size,
          format: 'r8unorm',
          usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
        })
      device.queue.copyExternalImageToTexture({ source: image }, { texture }, size)
      image.close()
      pictures.push(texture)
    }
    const buffer = (data: Float32Array, usage: GPUBufferUsageFlags) => {
        const b = device.createBuffer({ size: data.byteLength, usage, mappedAtCreation: true })
        new Float32Array(b.getMappedRange()).set(data)
        b.unmap()
        return b
      },
      width = Math.sqrt(places.length),
      map = device.createTexture({
        size: [width, width],
        format: 'r16uint',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      }),
      side = pictures[6].width,
      moves = buffer(Float32Array.from(q.moves), GPUBufferUsage.STORAGE),
      kinds = PLANES.map(([first, count], kind) => {
        const scale = (values: number[]) => values.slice(first, first + count).map((v) => v / 255),
          params = new Float32Array(12)
        new Int32Array(params.buffer).set([kind ? q.relief : q.size, kind])
        params[2] = q.green
        params.set(scale(q.low), 4)
        params.set(scale(q.span), 8)
        return {
          params: buffer(params, GPUBufferUsage.UNIFORM),
          guess: buffer(Float32Array.from(q.guess[kind]), GPUBufferUsage.STORAGE),
          low: device.createTexture({
            size: [side, side],
            format: 'rgba16float',
            usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
          }),
        }
      }),
      step = (pass: GPUComputePassEncoder, pipeline: GPUComputePipeline, width: number, bindings: Record<number, GPUBindingResource>) => {
        const entries = Object.entries(bindings).map(([binding, resource]) => ({ binding: Number(binding), resource }))
        pass.setPipeline(pipeline)
        pass.setBindGroup(0, device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries }))
        pass.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(width / 8))
      }
    device.queue.writeTexture({ texture: map }, places, { bytesPerRow: width * 2 }, [width, width])
    return {
      sources: [...pictures, map, moves, ...kinds.flatMap((k) => Object.values(k))],
      draw: (commands, top, kind) => {
        const { params, guess, low } = kinds[kind],
          [light, tint, rough, across, down, shade, planes] = pictures.map((t) => t.createView()),
          pass = commands.beginComputePass()
        step(pass, lift, side, { 0: { buffer: params }, 1: planes, 2: low.createView() })
        step(pass, quilt, kind ? q.relief : q.size, {
          0: { buffer: params },
          3: light,
          4: tint,
          5: rough,
          6: across,
          7: down,
          8: shade,
          9: low.createView(),
          10: device.createSampler({ addressModeU: 'repeat', addressModeV: 'repeat', magFilter: 'linear', minFilter: 'linear' }),
          11: map.createView(),
          12: { buffer: moves },
          13: { buffer: guess },
          14: top,
        })
        pass.end()
      },
    }
  }
}
