/**
 * 配るデータ（形・光・当たり判定）の荷造り。gzip で圧縮したファイルを、ブラウザの機能でほどく。
 * 数の表は、そのままでは縮みにくい。1 行の同じ桁のバイトどうしを集めて並べると、似た値が続いてよく縮む。
 * その並べ替え方を先頭に書いておき、ほどいたあとで元の順に戻す。中身は 1 バイトも変わらない。
 * 詰める側は pipeline/parcel.mjs。
 *
 * 形: 印 4 バイト、区切りの数、区切りごとに [バイト数, 並べ替え方, 1 行のバイト数, 差をとる行の間隔]（どれも 4 バイトの整数）、並べ替えた中身。
 */
const MARK = 0x4a4f4b4e // 'NKOJ'

/** 並べ替え方。Planes は桁ごとに集める。ByteSteps・LongSteps は、back 行前との差（1・4 バイト単位）にしてから集める。 */
export const Order = { AsIs: 0, Planes: 1, ByteSteps: 2, LongSteps: 4 } as const
export type Order = (typeof Order)[keyof typeof Order]
/** 同じ並べ替え方をする、ひと続きの範囲。width は 1 行のバイト数。back は差をとる相手までの行数で、ふつうは 1（すぐ前の行）。 */
export interface Section {
  bytes: Uint8Array
  order: Order
  width: number
  back?: number
}

/** 行の表を、縮みやすい順に並べ替える。1 行に満たない終わりの端数は、そのまま残す。 */
export function scatter({ bytes, order, width, back = 1 }: Section): Uint8Array {
  const out = new Uint8Array(bytes),
    rows = Math.floor(bytes.length / width),
    lag = back * width
  if (order === Order.Planes || order === Order.ByteSteps)
    for (let c = 0; c < width; c++)
      for (let i = 0; i < rows; i++) {
        const k = i * width + c
        out[c * rows + i] = bytes[k] - (order === Order.ByteSteps && i >= back ? bytes[k - lag] : 0)
      }
  if (order === Order.LongSteps)
    for (let c = 0; c < width; c += 4)
      for (let i = 0; i < rows; i++) {
        const k = i * width + c,
          d = (long(bytes, k) - (i >= back ? long(bytes, k - lag) : 0)) | 0,
          z = (d << 1) ^ (d >> 31) // 小さな負の差も、小さな数で書く
        for (let b = 0; b < 4; b++) out[(c + b) * rows + i] = z >> (b * 8)
      }
  return out
}

/** 4 バイトの整数。 */
const long = (b: Uint8Array, k: number): number => b[k] | (b[k + 1] << 8) | (b[k + 2] << 16) | (b[k + 3] << 24)

/** scatter の逆。もとの順に戻して out に書く。 */
export function gather({ bytes, order, width, back = 1 }: Section, out: Uint8Array): void {
  const rows = Math.floor(bytes.length / width),
    lag = back * width
  out.set(bytes)
  if (order === Order.Planes || order === Order.ByteSteps)
    for (let c = 0; c < width; c++)
      for (let i = 0; i < rows; i++) {
        const k = i * width + c
        out[k] = bytes[c * rows + i] + (order === Order.ByteSteps && i >= back ? out[k - lag] : 0)
      }
  if (order === Order.LongSteps)
    for (let c = 0; c < width; c += 4)
      for (let i = 0; i < rows; i++) {
        const k = i * width + c,
          z =
            bytes[c * rows + i] | (bytes[(c + 1) * rows + i] << 8) | (bytes[(c + 2) * rows + i] << 16) | (bytes[(c + 3) * rows + i] << 24),
          v = (i >= back ? long(out, k - lag) : 0) + ((z >>> 1) ^ -(z & 1))
        for (let b = 0; b < 4; b++) out[k + b] = v >> (b * 8)
      }
}

/** 荷造りする。戻り値を gzip で圧縮して配る。 */
export function pack(sections: Section[]): Uint8Array {
  const head = new Uint32Array([MARK, sections.length, ...sections.flatMap((s) => [s.bytes.length, s.order, s.width, s.back ?? 1])]),
    out = new Uint8Array(head.byteLength + sections.reduce((n, s) => n + s.bytes.length, 0))
  out.set(new Uint8Array(head.buffer))
  let at = head.byteLength
  for (const s of sections) {
    out.set(scatter(s), at)
    at += s.bytes.length
  }
  return out
}

/**
 * 荷をほどく。
 * サーバーによっては、.gz に「圧縮してある」という印（Content-Encoding）を付けて返し、ブラウザが先にほどいてしまう。
 * どちらで届いても同じ結果になるように、届いた中身の先頭を見て決める。
 */
export async function unpack(data: ArrayBuffer): Promise<ArrayBuffer> {
  const [a, b] = new Uint8Array(data, 0, Math.min(2, data.byteLength))
  const plain =
    a === 0x1f && b === 0x8b
      ? await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
      : data
  if (plain.byteLength < 8) return plain
  const [mark, count] = new Uint32Array(plain, 0, 2)
  if (mark !== MARK) return plain
  const table = new Uint32Array(plain, 8, count * 4)
  let from = 8 + table.byteLength,
    to = 0
  const out = new Uint8Array(plain.byteLength - from)
  for (let i = 0; i < count; i++) {
    const [length, order, width, back] = table.subarray(i * 4)
    gather({ bytes: new Uint8Array(plain, from, length), order: order as Order, width, back }, out.subarray(to, to + length))
    from += length
    to += length
  }
  return out.buffer
}
