/**
 * 町の猫の動き。足先の通り道を決め、そこへ届くように足の 2 本の骨を曲げる。どの体つきも同じ骨格なので、動きは 1 組で足りる。
 * 角度は度、長さは mm。
 */
import { AnimationClip, Euler, Quaternion, QuaternionKeyframeTrack, VectorKeyframeTrack } from 'three'
import { BONES, FORE, HIND, SIDES, TAIL } from './rig'

export type Motion = 'Idle' | 'Walk' | 'Run' | 'Sit' | 'Rest' | 'Leap'
/** 1 周の長さ（秒）と、姿勢を計算する回数。跳躍だけは、踏み切りから着地までを 0〜1 で読む。 */
const CLIPS: [Motion, number, number][] = [
  ['Idle', 3.6, 36],
  ['Walk', 0.83, 36],
  ['Run', 0.32, 40],
  ['Sit', 4.2, 42],
  ['Rest', 3.9, 36],
  ['Leap', 1, 24],
]
const { sin, cos, atan2, hypot, max, min, sqrt, PI } = Math,
  D = PI / 180,
  bones = new Map(BONES.map((b) => [b.name, b]))
/** 高さと前後の 2 つの値。動きはほとんど、体を真横から見た面の中で決まる。 */
type YZ = [number, number]
const add = (a: YZ, b: YZ, k = 1): YZ => [a[0] + b[0] * k, a[1] + b[1] * k],
  turn = ([y, z]: YZ, deg: number): YZ => [y * cos(deg * D) - z * sin(deg * D), y * sin(deg * D) + z * cos(deg * D)]
const place = (name: string): YZ => {
  const [, y, z] = bones.get(name)!.at
  return [y, z]
}
/** 親の骨から見た位置。 */
const local = (name: string): YZ => add(place(name), place(BONES[bones.get(name)!.parent].name), -1)
/** ベクトル v が、立っているときの base からどれだけ回ったか。 */
const bend = (v: YZ, base: YZ) => (((((atan2(v[1], v[0]) - atan2(base[1], base[0])) / D + 180) % 360) + 360) % 360) - 180

/** 1 歩の中の p（0〜1）での、足先の前後・高さ・たたみ具合。着いている間は同じ速さで後ろへ動く。 */
function stride(p: number, run: boolean): [reach: number, lift: number, tuck: number] {
  const [contact, span, height] = run ? [0.196, 134, 85] : [0.585, 79, 46]
  if (p < contact) return [span * (1 - (2 * p) / contact), 0, 0]
  const u = (p - contact) / (1 - contact),
    up = sin(PI * u) ** 2
  return [-span * cos(PI * u) - (run ? 0.4 : 0.17) * span * sin(2 * PI * u), height * up, up * (0.82 + 0.76 * cos(PI * u))]
}

type Keys = Record<string, number[]>
/** 1 周の中の t（0〜1）での姿勢。 */
function pose(motion: Motion, t: number): Keys {
  const f = 2 * PI * t,
    run = motion === 'Run',
    walk = motion === 'Walk',
    leap = motion === 'Leap',
    sit = motion === 'Sit',
    lie = motion === 'Rest',
    moving = run || walk,
    keys: Keys = {},
    move = (name: string, x: number, [y, z]: YZ) => (keys[`${name}.position`] = [x / 1000, y / 1000, z / 1000]),
    rot = (name: string, x = 0, y = 0, z = 0) =>
      (keys[`${name}.quaternion`] = new Quaternion().setFromEuler(new Euler(x * D, y * D, z * D, 'ZYX')).toArray())

  // 腰・背中・胸の傾き。走る間も、頭はあまり揺らさない
  const breath = sin(f)
  let y = 1.9 * breath,
    z = 0,
    [hip, spine, chest] = [0, 0, 0],
    look = 6 * sin(f),
    pitch = 1.8 * cos(f)
  if (leap) {
    y = -36 + 22 * sin(PI * t)
    ;[hip, spine, chest] = [-8 * cos(PI * t), 0, 8 * cos(PI * t)]
    pitch = 12 - 15 * t
    look = 0
  } else if (run) {
    y = -41 - 18 * cos(2 * f - 0.8)
    z = 8 * sin(f)
    ;[hip, spine, chest] = [-12 * sin(f) - 5, 10 * sin(f - 0.4), 14 * sin(f) + 7]
    pitch = 22 + 4 * cos(f)
    look = 1.5 * sin(f)
  } else if (walk) {
    y = -6 - 4 * cos(2 * f)
    ;[hip, spine, chest] = [1.5 * sin(f), -2.2 * cos(2 * f), 2.5 * sin(f)]
    pitch = 9 + 3 * cos(2 * f)
    look = 3 * sin(f)
  } else if (sit) {
    ;[y, z] = [-138, 32]
    ;[hip, spine, chest] = [-14, -43, -36 + breath * 0.8]
    look = 18 * sin(f)
    pitch = -6 + 4 * cos(f)
  } else if (lie) {
    ;[y, z] = [-108 + 1.4 * breath, 12]
    ;[hip, spine, chest] = [-8, -3, 5 + breath]
    pitch = 10 + 2.3 * cos(f)
    look = -11 + 5 * sin(f)
  }
  const hips = add(place('Hips'), [y, z])
  move('Hips', 0, hips)
  rot('Hips', hip)
  rot('Spine', spine - hip)
  rot('Chest', chest - spine)
  rot('Neck', 0.42 * (pitch - chest), 0.36 * look)
  rot('Head', 0.58 * (pitch - chest), 0.64 * look, moving || leap ? 0 : 2.7 * sin(f + 1))
  const ribs = add(add(hips, turn(local('Spine'), hip)), turn(local('Chest'), spine))

  for (const side of SIDES) {
    const left = side === 'L',
      twitch = (0.5 + 0.5 * cos(f + (left ? 1.2 : -1.9))) ** 24
    rot(`Ear${side}`, (run ? -16 : 0) - 10 * twitch, 0, (left ? 1 : -1) * (run ? 4 : 12 * twitch))
    for (const fore of [true, false]) {
      const [a, b, c, d] = (fore ? FORE : HIND).map((n) => n + side),
        base = fore ? ribs : hips,
        lean = fore ? chest : hip
      let root = add(base, turn(local(a), lean)),
        paw = place(d),
        tilt = 0,
        toe = 0
      if (leap) {
        // 踏み切りでは後ろ足を伸ばし、空中で前足を出して、着地に合わせて後ろ足をたたむ。
        const reach = sin(PI * t),
          up = (1 + (fore ? 1 : -1) * cos(PI * t)) / 2
        paw = add(paw, [92 * up + 38 * reach, fore ? 60 + 94 * reach - 84 * up : -90 - 62 * reach + 142 * up])
        tilt = (fore ? -26 : 32) * reach
        toe = 36 * up
      } else if (moving) {
        const late = run ? (fore ? 0 : 0.49) + (left ? 0 : 0.105) : (fore ? 0 : -0.21) + (left ? 0 : 0.5),
          [reach, lift, tuck] = stride((((t - late) % 1) + 1) % 1, run)
        paw = add(paw, [lift, reach])
        root = add(root, [0, reach * (fore ? 0.195 : 0.11)])
        tilt = -0.18 * reach + (fore ? 29 : 12) * tuck
        toe = 46 * tuck
      } else if (sit || lie) {
        if (fore) {
          paw = add(paw, [0, lie ? 185 : -28])
          tilt = lie ? -50 : 2
          if (lie) root = add(root, [0, 6])
        } else {
          paw = add(paw, [0, sit ? 78 : 47])
          tilt = -23
          root = add(root, [0, 5])
        }
      }
      // 足首が決まれば、間の関節は 2 本の骨の長さから決まる
      const ankle = add(paw, turn(local(d), tilt), -1),
        [v1, v2] = [local(b), local(c)],
        [l1, l2] = [hypot(...v1), hypot(...v2)],
        gap = add(ankle, root, -1),
        far = hypot(...gap),
        dir: YZ = [gap[0] / far, gap[1] / far],
        n = min(max(far, Math.abs(l2 - l1) + 3), (l1 + l2) * 0.993)
      root = add(ankle, dir, -n)
      const along = (l1 * l1 - l2 * l2 + n * n) / (2 * n),
        joint = add(add(root, dir, along), [-dir[1], dir[0]], (fore ? 1 : -1) * sqrt(max(0, l1 * l1 - along * along))),
        upper = bend(add(joint, root, -1), v1),
        lower = bend(add(ankle, joint, -1), v2)
      move(a, bones.get(a)!.at[0], turn(add(root, base, -1), -lean))
      rot(a, upper - lean)
      rot(b, lower - upper)
      rot(c, tilt - lower)
      rot(d, toe - tilt)
    }
  }

  const droop = run || leap ? -38 : sit ? -32 : lie ? -38 : walk ? -5 : 0,
    sway = run || leap ? 6 : sit || lie ? 15 : 9
  for (let i = 0; i < TAIL; i++) {
    const phase = f - i * 0.53,
      curl = i === 0 ? droop - hip : moving || sit || lie ? -4 : -2
    rot(`Tail${i + 1}`, curl + 3 * sin(phase), (i === 0 && (sit || lie) ? 19 : 0) + sway * 0.31 * sin(phase), sway * 0.55 * cos(phase))
  }
  return keys
}

export const moves = (): AnimationClip[] =>
  CLIPS.map(([motion, seconds, count]) => {
    const poses = Array.from({ length: count }, (_, i) => pose(motion, i / count)),
      times = Array.from({ length: count + 1 }, (_, i) => (seconds * i) / count)
    poses.push(motion === 'Leap' ? pose(motion, 1) : poses[0])
    const tracks = Object.keys(poses[0]).map((key) => {
      const values = poses.flatMap((p) => p[key])
      return key.endsWith('quaternion') ? new QuaternionKeyframeTrack(key, times, values) : new VectorKeyframeTrack(key, times, values)
    })
    return new AnimationClip(motion, seconds, tracks)
  })
