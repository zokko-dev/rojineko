// 使う骨だけを残し、焼き込んだ動きを、その骨の親子に合わせて計算し直す。
import { Quaternion, Vector3 } from 'three'

/** まとめる骨。書いていない骨は、残る先祖に付く（爪・舌・あご・ひげの付け根など）。指は、1 本に代表させる。 */
const KEEP =
    /^(pelvis|spine_0\d|chest|neck_0\d|head|tail_0\d|ribcage|belly|(eye|lid_up|lid_lo|ear_01|ear_02|clavicle|upperarm|forearm|hand|finger_02|thigh|calf|foot|toes|toe_02)_[lr])$/,
  SAME = /^(finger|toe)_0[134]_/

/** 残す骨と、元の骨の番号 → 残す骨の番号。 */
export function reduce(bones) {
  const kept = bones.flatMap((b, i) => (KEEP.test(b.name) ? [i] : [])),
    named = new Map(bones.map((b, i) => [b.name, i])),
    to = bones.map((b, i) => {
      if (SAME.test(b.name)) return kept.indexOf(named.get(b.name.replace(SAME, '$1_02_')))
      for (; i >= 0; i = bones[i].parent) if (kept.includes(i)) return kept.indexOf(i)
      return 0
    })
  return {
    kept,
    to,
    list: kept.map((i) => ({ name: bones[i].name, parent: bones[i].parent < 0 ? -1 : above(bones, kept, i), at: bones[i].head })),
  }
}
const above = (bones, kept, i) => {
  for (i = bones[i].parent; i >= 0; i = bones[i].parent) if (kept.includes(i)) return kept.indexOf(i)
  return -1
}

/**
 * 使う動き。take は、元の動きの名前と、使う範囲（フレーム。省くと全部）、every は何フレームおきに使うか。
 * path を付けた動きは、体の進む道（高さと前後、m）も書く。
 * Leap は、走りながら跳び越える動きのうち、後ろ足が離れてから前足が着くまで。進む道は町の側が決めるので、放物線の分は引いておく。
 * arc は放物線の高さ（m）。踏み切った直後と着く直前は、足先が道より下へ潜らない所までしか引かない。
 */
const CLIPS = [
  { name: 'Idle', take: 'Idle', every: 3 },
  { name: 'Walk', take: 'Walk', every: 2 },
  { name: 'Trot', take: 'Trot', every: 2 },
  { name: 'Run', take: 'Run', every: 1 },
  { name: 'Sprint', take: 'Sprint', every: 1 },
  { name: 'SitDown', take: 'Sit_Down', every: 1 },
  { name: 'Sit', take: 'Sit', every: 3 },
  { name: 'Rise', take: 'Sit_Up', every: 1 },
  { name: 'Leap', take: 'Run_Jump', from: 13, to: 26, every: 1, arc: 0.21 },
  { name: 'Haul', take: 'Ledge_PullUp', every: 3, path: true },
  { name: 'Climb', take: 'Climb_Up', every: 2 },
  { name: 'Loaf', take: 'Loaf', every: 5 },
]
/** これより動かない骨は、書かない（四元数の成分と m）。 */
const STILL = 0.002,
  FIXED = 3e-4
/** 足先の骨と、立っているときの、足の裏からの高さ（m）。 */
const TOES = /^(finger|toe)_02_[lr]$/,
  SOLE = 0.012

/** 動きを、残す骨の、親から見た回転と位置にする。 */
export function motions(cat, { kept, list }) {
  const { bones } = cat.skeleton,
    q = bones.map(() => new Quaternion()),
    p = bones.map(() => new Vector3()),
    turn = new Quaternion(),
    from = new Vector3()
  const all = CLIPS.map(({ name, take, from: first = 0, to, every, arc = 0, path }) => {
    const c = cat.clip(take),
      last = to ?? c.frames - 1,
      steps = Math.max(1, Math.round((last - first) / every)),
      picks = Array.from({ length: steps + 1 }, (_, i) => Math.round(first + ((last - first) * i) / steps)),
      seconds = Math.min(last / c.fps, c.last) - first / c.fps,
      root = c.moving.indexOf(bones.findIndex((b) => b.parent < 0)) * 3
    const rows = picks.map((f, row) => {
      const u = row / steps
      bones.forEach((b, i) => {
        const at = (f * bones.length + i) * 4,
          m = c.moving.indexOf(i)
        turn.fromArray(c.turns, at).normalize()
        if (m < 0) from.fromArray(b.p)
        else from.fromArray(c.shifts, f * c.wide + m * 3)
        // いちばん上の骨は、進んだ道。町の側が決めるので、使わない
        if (b.parent < 0) {
          q[i].identity()
          p[i].set(0, 0, 0)
          return
        }
        q[i].multiplyQuaternions(q[b.parent], turn)
        p[i].copy(from).applyQuaternion(q[b.parent]).add(p[b.parent])
      })
      const low = Math.min(...bones.flatMap((b, i) => (TOES.test(b.name) ? [p[i].y - SOLE] : []))),
        drop = arc && Math.min(4 * arc * u * (1 - u), Math.max(0, low))
      return list.map(({ parent }, k) => {
        const i = kept[k],
          spin = q[i].clone(),
          shift = p[i].clone()
        if (parent < 0) shift.y -= drop
        else {
          const back = q[kept[parent]].clone().invert()
          shift.sub(p[kept[parent]]).applyQuaternion(back)
          spin.premultiply(back)
        }
        if (spin.w < 0) spin.set(-spin.x, -spin.y, -spin.z, -spin.w)
        return { spin: [spin.x, spin.y, spin.z], shift: shift.toArray() }
      })
    })
    const rest = list.map(({ parent, at }) => at.map((v, k) => v - (parent < 0 ? 0 : list[parent].at[k]))),
      off = (key, k, still, base) => rows.some((r) => r[k][key].some((v, j) => Math.abs(v - base[j]) > still)),
      turns = list.flatMap((_, k) => (off('spin', k, STILL, [0, 0, 0]) ? [k] : [])),
      shifts = list.flatMap((_, k) => (off('shift', k, FIXED, rest[k]) ? [k] : []))
    return {
      clip: {
        name,
        seconds: +seconds.toFixed(4),
        frames: rows.length,
        turns,
        shifts,
        ...(path && { path: picks.map((f) => [1, 2].map((k) => +c.shifts[f * c.wide + root + k].toFixed(3))) }),
      },
      pose: {
        turns: Float32Array.from(rows.flatMap((r) => turns.flatMap((k) => r[k].spin))),
        shifts: Float32Array.from(rows.flatMap((r) => shifts.flatMap((k) => r[k].shift))),
      },
    }
  })
  return { clips: all.map((a) => a.clip), poses: all.map((a) => a.pose) }
}
