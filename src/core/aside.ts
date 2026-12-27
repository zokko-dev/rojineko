import { Trouble } from '../i18n'
import type { Crafts, Order, Reply } from '../worker'

/** 裏の Worker に、計算を 1 つ頼む。Worker は先に用意し、渡す file があれば、届いたらすぐに始める。 */
export async function aside<K extends keyof Crafts>(job: K, file?: Promise<Blob>): Promise<Crafts[K]> {
  const worker = new Worker(new URL('../worker.ts', import.meta.url), { type: 'module' })
  try {
    return await new Promise((done, fail) => {
      worker.onmessage = ({ data }: MessageEvent<Reply<K>>) => ('made' in data ? done(data.made) : fail(new Trouble('data', data.error)))
      worker.onerror = (e) => fail(new Trouble('data', e.message || 'worker')) // プログラムが読めなかったときは、理由が付かない
      Promise.resolve(file)
        .then((file) => worker.postMessage({ job, file } satisfies Order))
        .catch(fail)
    })
  } finally {
    worker.terminate()
  }
}
