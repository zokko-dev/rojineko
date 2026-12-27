import GUESSES from './guesses.json'

/**
 * 色と凹凸だけを送る材質の、残りの作り方。粗さと陰は、色と凹凸から小さな回路で見当を付け、外れた分だけを送る。
 * pipeline/guess.py が決める。計算は guess.wgsl（控えは guesswork.ts）。
 */
export interface Guess {
  /** 色の主成分 3 枚を、赤・緑・青に戻す行列と、足す値。ふつうの色の絵で送る材質では null。 */
  tones: { base: number[]; back: number[][] } | null
  /** 凹凸を、高さから来る成分と残りに組み替えたときの、平均・縮めた割合・縦の傾きの向き。傾きのまま送る材質では null。 */
  bend: { mean: number[]; gain: number; down: number } | null
  /** 回路が読む 5 枚（色の主成分 3 枚か、明るさと 2 つの色み。それと凹凸の 2 枚）の、平均と幅。 */
  middle: number[]
  scale: number[]
  /** 粗さと陰の見当。付けられない材質では null で、絵をそのまま送る。 */
  rough: Net | null
  mask: Net | null
}
/** 見当を付ける小さな回路。 */
export interface Net {
  /** 重み。−31〜31 の整数を 1 文字ずつで書いてある。細かい段から、画素・面・枚の順に並ぶ。 */
  weights: string
  /** 枚ごとの、重みの 1 刻みの大きさ・足す値・出口での重み。 */
  step: number[]
  bias: number[]
  turn: number[]
  /** 見当の平均と幅。 */
  out: number[]
}

/** 回路が読む絵の段数。1 段ごとに半分の大きさになる。 */
export const LEVELS = 6
/** 1 段で読む画素の数（3×3）。 */
export const TAPS = 9

/** 材質 1 つぶんの絵の種類。色・凹凸と、粗さ・陰の見当から外れた分（ないことがある）。 */
export const PARTS = [...'cnam']

/** その材質の作り方。見当を使わない材質では undefined。 */
export const guessOf = (name: string): Guess | undefined => (GUESSES as Record<string, Guess>)[name]

/** ふつうの色の絵を、明るさと 2 つの色みに直す。guess.wgsl と同じ値にする。 */
export const YUV = [
  [0.299, 0.587, 0.114],
  [-0.168736, -0.331264, 0.5],
  [0.5, -0.418688, -0.081312],
]

const DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
/** 重みを実数に直す。戻り値は段ごとの重み（細かい段から）と、1 段で読む面の数。size は細かい段の一辺、relief は凹凸の絵の一辺。 */
export function weigh(net: Net, size: number, relief: number): { planes: number; weights: Float32Array }[] {
  const channels = net.step.length
  let at = 0
  return Array.from({ length: LEVELS }, (_, level) => {
    const planes = size >> level > relief ? 3 : 5,
      weights = Float32Array.from(
        { length: planes * TAPS * channels },
        (_, i) => (DIGITS.indexOf(net.weights[at + i]) - 31) * net.step[i % channels],
      )
    at += weights.length
    return { planes, weights }
  })
}
