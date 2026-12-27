import QUILTS from './quilts.json'

/** 写真の一部から 1 枚を作るときの、写し方。pipeline/quilt.py が決める。 */
export interface Quilt {
  /** 出来上がった色の絵と、凹凸の絵の一辺（画素）。 */
  size: number
  relief: number
  /** 写す元のずれ。地図の画素を 1 とした x・y の順に並ぶ。地図の値が、この表の何番目かを指す。 */
  moves: number[]
  /** 緑の色みを、何倍に強めて入れてあるか。もとは弱く、そのまま圧縮すると、小石 1 つずつの色の違いが消えるため。 */
  green: number
  /**
   * 先に届いた絵から、ほかの絵を当てる式の重み。絵の種類（0 = 粗さ、1 = 凹凸、2 = 陰）ごとに、使う絵のまわりの画素の分が、左上から並ぶ。
   *   粗さ … 明るさ 5×5
   *   凹凸 … 横の傾きに明るさ 5×5、縦の傾きに明るさ 5×5 と横の傾きの残り 9×9
   *   陰   … 明るさ、横の傾きの残り、縦の傾きの残りを 5×5 ずつ
   */
  guess: number[][]
  /** 粗い絵の値を元に戻すための始まりと幅。明るさ・色み 2・粗さ・凹凸 2・陰の順で、0〜255。 */
  low: number[]
  span: number[]
}

/** 材質 1 つぶんの絵。明るさ・色み・粗さ・横の傾き・縦の傾き・陰・粗い絵。public/tex/{材質}_{種類}.avif にある。 */
export const FILES = ['y', 'k', 'a', 'n', 'v', 'm', 'l']

/** その材質の写し方。写真の一部から作らない材質では undefined。 */
export const quiltOf = (name: string): Quilt | undefined => (QUILTS as Record<string, Quilt>)[name]

/** 粗い絵の成分のうち、絵の種類（0 = 色と粗さ、1 = 凹凸、2 = 陰）ごとに使う、はじめの番号と数。quilt.wgsl の lift と同じ。 */
export const PLANES = [
  [0, 4],
  [4, 2],
  [6, 1],
]

/** 地図の一辺（画素）。 */
const SIDE = 1024

/**
 * どこを写すかの地図（public/tex/{材質}_w.gz）を、画素ごとの、表の番号に戻す。
 * 番号が 1 つでもずれると、まったく別の所を写してしまうので、色の扱いがブラウザごとに違いうる画像にはせず、数のまま配る。
 * はじめに、画素ごとの印が 4 つで 1 バイト。0 と 1 は、上か左の画素と同じ番号で、ありそうな方が 0。2 は右上と同じ、3 は新しい番号。
 * 続けて、新しい番号が 2 バイトずつ並ぶ。
 */
export function places(data: ArrayBuffer): Uint16Array<ArrayBuffer> {
  const count = SIDE * SIDE,
    marks = new Uint8Array(data, 0, count / 4),
    fresh = new Uint16Array(data, count / 4),
    out = new Uint16Array(SIDE + 1 + count) // はじめに、上と左がない所のための 0 を並べておく
  for (let i = 0, k = 0, at = SIDE + 1; i < count; i++, at++) {
    const mark = (marks[i >> 2] >> ((i & 3) * 2)) & 3,
      left = out[at - 1],
      above = out[at - SIDE],
      corner = out[at - SIDE - 1],
      turn = above === corner && left !== corner // 左から、となりのまとまりが続いている
    out[at] = mark === 3 ? fresh[k++] : mark === 2 ? out[at - SIDE + 1] : (mark === 0) === turn ? left : above
  }
  return out.subarray(SIDE + 1)
}
