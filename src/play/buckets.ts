import { Vector3 } from 'three'
import type { Collider } from '../core/collider'
import type { Marks } from './marks'
import type { ScrapLook, Scraps } from './scraps'
import type { Thing } from './things'

export const DROPS: ScrapLook[] = [{ color: [0.34, 0.37, 0.38], vein: 0, heavy: true, life: 0.45 }]

/** 桶から水が出た瞬間だけ呼ぶ。傾いた縁のいちばん低い所から、倒した向きへしぶきが飛ぶ。 */
export function tipBucket(owner: Thing, at: Vector3, col: Collider, marks: Marks, scraps: Scraps): void {
  const { body, make } = owner
  if (!make.water) return
  const { spread, wide, mouth } = make.water,
    axis = new Vector3(0, 1, 0).applyQuaternion(body.rot),
    out = axis.clone().setY(0).normalize(),
    lip = body.pos
      .clone()
      .addScaledVector(axis, mouth)
      .addScaledVector(out, wide * axis.y)
  lip.y = Math.max(at.y + 0.02, lip.y - wide * Math.hypot(axis.x, axis.z))
  scraps.burst(owner, lip, out, { spread: 0.045, speed: 1.45, n: 20, size: [0.003, 0.007], looks: DROPS })

  // 塀までの距離で広がりを抑える。地続きの所だけ、口の先にもうひと回り流れる。
  const from = at.clone().setY(at.y + 0.06),
    clear = out.lengthSq() ? (col.raycast(from, out, spread * 1.6)?.distance ?? spread * 1.6) : spread
  // 壁に当たれば、その手前へ広がる
  marks.spill(owner, at.clone().addScaledVector(out, Math.min(0, clear - spread)), spread, 0.85, 'water')
  if (clear <= spread + 0.04) return
  const floor = col.raycast(from.addScaledVector(out, spread), new Vector3(0, -1, 0), 0.15)
  if (floor && floor.normal.y > 0.8) marks.spill(owner, floor.point, clear - spread, 0.55, 'water')
}
