/** 小物と木の形を、画面を止めずに読む Worker。塊を 1 つ受け取り、出来上がりを写さずに渡す。使う側は src/render/props.ts。 */
import { openShapes, type Made } from './build.ts'

/** 渡す物。失敗したときは error に理由が入る。 */
export type Reply = { made: Made[] } | { error: string }

addEventListener('message', ({ data }: MessageEvent<ArrayBuffer>) => {
  try {
    const made = openShapes(new Uint8Array(data)),
      buffers = made.flatMap((m) => m.parts.flat().flatMap((s) => [s.pos.buffer, s.nor.buffer, s.uv.buffer, s.index.buffer]))
    postMessage({ made } satisfies Reply, { transfer: [...new Set(buffers)] as ArrayBuffer[] })
  } catch (e) {
    postMessage({ error: String(e) } satisfies Reply)
  }
})
