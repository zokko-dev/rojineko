import type { DataTexture } from 'three/webgpu'

const waiting: (() => void)[] = []

/** 計算に時間のかかる絵 t を、いまは空のままにして、メニューが出た後に描き込む。すぐには目に入らない物の絵に使い、起動を待たせない。 */
export function drawLater<T extends DataTexture>(t: T, pixels: () => Uint8Array): T {
  waiting.push(() => {
    ;(t.image.data as Uint8Array).set(pixels())
    t.needsUpdate = true
  })
  return t
}

/** 後回しにした絵を描き込む。画面が引っかからないよう、1 枚ずつ間を空ける。 */
export async function drawWaiting(): Promise<void> {
  for (const draw of waiting.splice(0)) {
    draw()
    await new Promise((r) => setTimeout(r, 30))
  }
}
