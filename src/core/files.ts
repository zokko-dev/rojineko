/**
 * public/ の素材を読む。three.js に頼らないので、どこからでも使える。path は public/ からの道。
 *   const image = await createImageBitmap(await read('world/coats.png'))
 *   if (hasFile('tex/soil_a.avif')) …
 *
 * 開発サーバーでは、1 つずつ読む。組み立てた版では、素材をいくつかのファイルに束ねてあり（vite.config.ts）、そこから切り出す。
 * 束は一度に落とし始め、届いた所にある素材から順に渡す。中身を全部渡し終えたら手放す。落とした束はブラウザに残し（Cache Storage）、次からは通信しない。
 */
import { bundles, type Bundle } from 'virtual:bundles'
import { Trouble } from '../i18n'
import { Gate } from './gate'

/** 同時に落とす束の数。 */
const LANES = 6
const TYPES: Record<string, string> = {
  avif: 'image/avif',
  webp: 'image/webp',
  png: 'image/png',
  opus: 'audio/ogg',
  json: 'application/json',
}

interface Place {
  bundle: Opened
  from: number
  to: number
}
/** 届くのを待っている素材。from から to までが届いたら、give に渡す。 */
interface Waiter {
  from: number
  to: number
  give: (parts: BlobPart[]) => void
}
/** 束と、落とし終えたバイト数。rest はまだ渡していない素材、waiting は届くのを待っている素材。 */
interface Opened extends Bundle {
  size: number
  got: number
  rest: Set<string>
  waiting: Set<Waiter>
  data?: Promise<Blob>
}
const places = new Map<string, Place>(),
  opened = bundles.map((b): Opened => {
    const size = Math.max(...b.items.map(([, from, length]) => from + length)),
      o = { ...b, size, got: 0, rest: new Set(b.items.map(([path]) => path)), waiting: new Set<Waiter>() }
    for (const [path, from, length] of b.items) places.set(path, { bundle: o, from, to: from + length })
    return o
  }),
  first = opened.filter((b) => b.file && !b.later),
  gate = new Gate(LANES)
let started = false

/** その素材があるか。 */
export const hasFile = (path: string): boolean => places.has(path)
/** 素材の道の一覧。 */
export const files = (): Iterable<string> => places.keys()

/** 素材を読む。 */
export async function read(path: string): Promise<Blob> {
  const place = places.get(path)
  if (!place) throw new Trouble('data', path)
  const { bundle, from, to } = place
  if (!bundle.file) return download(path)
  if (!started) {
    started = true
    for (const b of first) open(b).catch(() => {}) // 失敗は、その束を読んだ所へ伝わる
  }
  const type = TYPES[path.slice(path.lastIndexOf('.') + 1)],
    whole = open(bundle),
    // 束の残りを待たずに、その素材の分が届いたところで受け取る
    early = new Promise<Blob>((done) => bundle.waiting.add({ from, to, give: (parts) => done(new Blob(parts, { type })) })),
    data = await Promise.race([early, whole.then((b) => b.slice(from, to, type))])
  bundle.rest.delete(path)
  if (!bundle.rest.size) void whole.then(() => (bundle.data = undefined)).catch(() => {})
  return data
}

/** 届いた順に並んだ細切れから、from から to までを抜き出す。 */
export function cut(parts: readonly Uint8Array<ArrayBuffer>[], from: number, to: number): Uint8Array<ArrayBuffer>[] {
  const out: Uint8Array<ArrayBuffer>[] = []
  let at = 0
  for (const p of parts) {
    if (at >= to) break
    if (at + p.length > from) out.push(p.subarray(Math.max(from - at, 0), to - at))
    at += p.length
  }
  return out
}

/** これから落とす量（バイト）。はじめに要る束が、前に落とした物で全部そろっていれば 0。開発サーバーでも 0。 */
export async function missing(): Promise<number> {
  const store = await kept(),
    left = await Promise.all(
      opened.map(async (b) => (b.file && !(await store?.match(new URL(b.file, home()).href).catch(() => undefined)) ? b.size : 0)),
    )
  return opened.some((b, i) => !b.later && left[i]) ? left.reduce((n, x) => n + x, 0) : 0
}
/** はじめに要る束を、落とし終えた割合（0〜1）。 */
export const received = (): number => (first.length ? first.reduce((n, b) => n + b.got, 0) / first.reduce((n, b) => n + b.size, 0) : 1)
/** 落とした量が増えるたびに呼ぶ。 */
let onReceive = () => {}
export const watchReceived = (f: () => void): void => {
  onReceive = f
}

/** 束の置き場。ふだんは index.html の隣の data/。組み立てるときに環境変数 VITE_ASSETS_URL で変えられる。 */
const home = () => new URL(`${(import.meta.env.VITE_ASSETS_URL || './data').replace(/\/$/, '')}/`, document.baseURI)

const open = (b: Opened): Promise<Blob> =>
  (b.data ??= gate.run(async () => {
    const url = new URL(b.file!, home()).href,
      store = await kept(),
      hit = await store
        ?.match(url)
        .then((r) => r?.blob())
        .catch(() => undefined)
    if (hit?.size === b.size) {
      b.got = b.size
      onReceive()
      return hit
    }
    // 自分で残せるときは、ブラウザの通信の保存には残させない（同じ物を二重に持たないため）
    const blob = await download(url, store ? { cache: 'no-store' } : {}, (n, parts) => {
      b.got = n
      for (const w of b.waiting) {
        if (w.to > n) continue
        b.waiting.delete(w)
        w.give(cut(parts, w.from, w.to))
      }
      onReceive()
    })
    if (blob.size !== b.size) throw new Trouble('data', `${url} ${blob.size}/${b.size}`)
    store?.put(url, new Response(blob)).catch(() => {}) // 容量が足りなければ、残さずに進める
    return blob
  }))

/** 前に落とした束。中身が変わると名前も変わるので、今の版にない物は古い版の残りとして消す。使えない所では null。 */
let store: Promise<Cache | null> | undefined
const kept = (): Promise<Cache | null> =>
  (store ??= (async () => {
    try {
      const c = await caches.open(`roji-neko ${new URL('.', document.baseURI).pathname}`),
        now = new Set(opened.map((b) => new URL(b.file!, home()).href))
      for (const r of await c.keys()) if (!now.has(r.url)) await c.delete(r)
      return c
    } catch {
      return null
    }
  })())

async function download(
  url: string,
  init: RequestInit = {},
  progress?: (bytes: number, parts: Uint8Array<ArrayBuffer>[]) => void,
): Promise<Blob> {
  try {
    const r = await fetch(url, init)
    if (!r.ok) throw new Trouble('data', `${url} ${r.status}`)
    if (!r.body || !progress) return await r.blob()
    if (r.headers.get('content-type')?.startsWith('text/html')) throw new Trouble('data', `${url} html`) // 見つからないときに、別の文書を返すサーバーがある
    const parts: Uint8Array<ArrayBuffer>[] = []
    let bytes = 0
    for (const reader = r.body.getReader(); ;) {
      const { done, value } = await reader.read()
      if (done) return new Blob(parts)
      parts.push(value)
      progress((bytes += value.length), parts)
    }
  } catch (e) {
    if (e instanceof Trouble) throw e
    console.error(e)
    throw new Trouble('network', url)
  }
}
