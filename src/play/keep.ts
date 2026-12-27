/** 残った足あと 1 つ。x・z は区画のまん中からの位置（m）、yaw は向き（ラジアン）、deep は踏む強さ（0〜1）。 */
export interface Kept {
  x: number
  z: number
  yaw: number
  deep: number
}
/** 保存の形が変わったら上げる。古い形は読まない。 */
const FORM = 1

/** 足あとを、短い文字列にする。長さは mm、向きは度、強さは百分率の整数。 */
export const pack = (list: Kept[]): string =>
  JSON.stringify({
    v: FORM,
    p: list.flatMap(({ x, z, yaw, deep }) => [
      Math.round(x * 1000),
      Math.round(z * 1000),
      Math.round((yaw * 180) / Math.PI),
      Math.round(deep * 100),
    ]),
  })

/** 文字列から足あとに戻す。壊れた値、古い形、区画（half は半分の大きさ、m）の外の物は捨て、新しい方から room 個までを残す。 */
export function unpack(text: string | null, room: number, half: [number, number]): Kept[] {
  let data: unknown
  try {
    data = JSON.parse(text ?? 'null')
  } catch {
    return []
  }
  const { v, p } = (data ?? {}) as { v?: unknown; p?: unknown }
  if (v !== FORM || !Array.isArray(p)) return []
  const out: Kept[] = []
  for (let i = 0; i + 3 < p.length; i += 4) {
    const [x, z, yaw, deep] = p.slice(i, i + 4) as unknown[]
    if (![x, z, yaw, deep].every((n) => typeof n === 'number' && Number.isFinite(n))) continue
    const k: Kept = {
      x: (x as number) / 1000,
      z: (z as number) / 1000,
      yaw: ((yaw as number) * Math.PI) / 180,
      deep: Math.min(1, Math.max(0, (deep as number) / 100)),
    }
    if (Math.abs(k.x) <= half[0] && Math.abs(k.z) <= half[1]) out.push(k)
  }
  return out.slice(-room)
}

/** ブラウザーの保存場所。使えない環境（私的な窓や、容量切れ）でも、何も起こさない。 */
export const store = {
  read(key: string): string | null {
    try {
      return localStorage.getItem(key)
    } catch {
      return null
    }
  },
  write(key: string, text: string): void {
    try {
      localStorage.setItem(key, text)
    } catch {
      /* 保存できなくても、遊んでいる間は残る */
    }
  },
}
