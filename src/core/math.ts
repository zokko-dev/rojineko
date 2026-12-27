export const clamp = (x: number, a: number, b: number): number => Math.min(Math.max(x, a), b)
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t
/** a から b へ、始めと終わりがなだらかに 0 → 1。a > b なら、逆向きに 1 → 0。 */
export const step = (a: number, b: number, x: number): number => {
  const t = clamp((x - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}
/** 0〜1 を、始めと終わりがなだらかな 0〜1 にする。 */
export const ease = (t: number): number => {
  const x = clamp(t, 0, 1)
  return x * x * (3 - 2 * x)
}
/** 1 秒あたり k の速さで目標に近づけた値。コマの長さが変わっても、同じ進み方になる。 */
export const approach = (x: number, to: number, k: number, dt: number): number => x + (to - x) * (1 - Math.exp(-dt * k))
