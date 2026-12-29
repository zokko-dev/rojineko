/** 町の猫の動き。cat-3d の動きから使う分だけを抜き出した物（pipeline/cats/clips.mjs）を、three.js の動きにする。 */
import { AnimationClip, QuaternionKeyframeTrack, VectorKeyframeTrack } from 'three'
import type { Model } from './model'

/** 町の猫の、今のふるまい。Leap は踏み切りから着地まで、Rise は座った所から立つまで。 */
export type Motion = 'Idle' | 'Walk' | 'Run' | 'Sit' | 'Rise' | 'Leap'
/** 焼き込んだ動き。走りは速さで 2 つに分け、座る前には腰を下ろす動きを挟む。 */
export type Take = Motion | 'Sprint' | 'SitDown'

/** 足が滑らない速さ（m/s）。cat-3d の実寸の猫での値。 */
export const PACE: Partial<Record<Take, number>> = { Walk: 0.439, Run: 3.005, Sprint: 4.696 }
/** 1 度だけ動いて、終わりの姿勢で止まる動き。 */
export const ONCE: ReadonlySet<Take> = new Set<Take>(['Idle', 'SitDown', 'Rise', 'Leap'])
/** 立ち上がるのにかかる秒数。 */
export const RISING = 1.2

export const moves = ({ bones, clips, poses }: Model): Map<Take, AnimationClip> =>
  new Map(
    clips.map(({ name, seconds, frames, turns, shifts }, i) => {
      const times = Array.from({ length: frames }, (_, f) => (seconds * f) / (frames - 1))
      return [
        name as Take,
        new AnimationClip(name, seconds, [
          ...turns.map((b, k) => new QuaternionKeyframeTrack(`${bones[b].name}.quaternion`, times, poses[i].turns[k])),
          ...shifts.map((b, k) => new VectorKeyframeTrack(`${bones[b].name}.position`, times, poses[i].shifts[k])),
        ]),
      ]
    }),
  )
