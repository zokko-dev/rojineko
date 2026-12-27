// 町の中の立てる場所を拾い、歩きと跳躍でどこからどこへ行けるかを調べる。
import { Vector3 } from 'three'
import type { Tag } from '../src/core/ground'
import { BODY_R, CAP_H, STEP_UP } from '../src/core/size'
import { tryLeap, type LeapLimits } from '../src/core/leap'
import { town, world } from './town'

export interface Spot {
  p: Vector3
  tag: Tag
  n: Vector3
}

const down = new Vector3(0, -1, 0)

/** 猫の体が、壁にめり込まずに立てるか。 */
function roomy(p: Vector3): boolean {
  const out = new Vector3()
  town.pushOut(new Vector3(p.x, p.y + STEP_UP + BODY_R, p.z), CAP_H, BODY_R, out)
  return out.length() < 0.05
}

function stand(out: Spot[], x: number, y: number, z: number, far: number): number | null {
  const h = town.raycast(new Vector3(x, y, z), down, far)
  if (!h) return null
  if (h.normal.y > 0.6 && h.tag !== 'bark') {
    const a = h.point.clone().setY(h.point.y + 0.03),
      b = h.point.clone().setY(h.point.y + 0.34)
    if (!town.blocked(a, b) && roomy(h.point)) out.push({ p: h.point, tag: h.tag, n: h.normal })
  }
  return h.point.y
}

/** 町じゅうの、猫が立てる場所を拾う。細かく調べてから、同じ面の近い点をまとめる。塀や棚のような細い足場も落とさない。 */
export function spots(step = 0.2): Spot[] {
  const raw: Spot[] = [],
    L = world.limit
  let s = 1
  const jitter = () => {
    s = (s * 16807) % 2147483647
    return (s / 2147483647 - 0.5) * step
  }
  for (let x = L.x0 + 0.3; x < L.x1; x += step)
    for (let z = L.z0 + 0.3; z < L.z1; z += step) {
      const X = x + jitter(),
        Z = z + jitter()
      let y = 12,
        top = 99
      for (let k = 0; k < 7; k++) {
        const at: Spot[] = [],
          h = stand(at, X, y, Z, y + 0.5)
        if (h === null) break
        if (top - h > 0.75) raw.push(...at) // 箱や鉢の中（ふたのすぐ下）は、立てる場所に数えない
        if (h < 0.05) break
        top = h
        y = h - 0.05
      }
    }
  const kept = new Map<string, Spot>(),
    off = new Map<string, number>()
  for (const q of raw) {
    const gx = Math.floor(q.p.x / 0.8),
      gz = Math.floor(q.p.z / 0.8),
      key = `${gx},${gz},${Math.round(q.p.y / 0.35)}`,
      d = Math.hypot(q.p.x - (gx + 0.5) * 0.8, q.p.z - (gz + 0.5) * 0.8)
    if (d < (off.get(key) ?? 9)) {
      off.set(key, d)
      kept.set(key, q)
    }
  }
  const out = [...kept.values()]
  for (const [x, y, z] of world.climb as [number, number, number][]) stand(out, x, y + 0.3, z, 0.7)
  return out
}

/** a から b へ、歩きか跳躍で行けるか。 */
function step(a: Vector3, s: Spot, lim: LeapLimits): boolean {
  const d = Math.hypot(s.p.x - a.x, s.p.z - a.z),
    dy = s.p.y - a.y
  if (d > 4 || dy > 2.35) return false
  const walk =
    d < 1.4 && Math.abs(dy) < 0.2 + d * 0.55 && !town.blocked(new Vector3(a.x, a.y + 0.24, a.z), new Vector3(s.p.x, s.p.y + 0.24, s.p.z))
  if (walk) return true
  if (!tryLeap(town, a, s.p, s.n, s.tag, lim)) return false
  // 着地の直前に薄い壁を抜けていないか（軌道の検査は最後の少しを見ない）
  const e = Math.min(0.3, d) / Math.max(d, 1e-6),
    q = new Vector3(s.p.x + (a.x - s.p.x) * e, s.p.y + 0.16, s.p.z + (a.z - s.p.z) * e)
  return !town.blocked(q, new Vector3(s.p.x, s.p.y + 0.16, s.p.z))
}

/** 出発点から、歩きと跳躍だけで行ける場所。back なら逆に、出発点へ戻れる場所。 */
export function reachable(all: Spot[], start: Vector3, lim: LeapLimits, back = false): Set<number> {
  const seen = new Set<number>(),
    queue: number[] = [],
    grid = new Map<number, number[]>(),
    R = 4,
    key = (x: number, z: number) => Math.floor(x / R) * 4096 + Math.floor(z / R)
  let first = 0
  all.forEach((s, i) => {
    const k = key(s.p.x, s.p.z),
      g = grid.get(k)
    if (g) g.push(i)
    else grid.set(k, [i])
    if (s.p.distanceTo(start) < all[first].p.distanceTo(start)) first = i
  })
  seen.add(first)
  queue.push(first)
  while (queue.length) {
    const i = queue.shift()!,
      a = all[i].p
    for (let dx = -1; dx <= 1; dx++)
      for (let dz = -1; dz <= 1; dz++)
        for (const j of grid.get(key(a.x + dx * R, a.z + dz * R)) ?? []) {
          if (seen.has(j)) continue
          if (back ? step(all[j].p, all[i], lim) : step(a, all[j], lim)) {
            seen.add(j)
            queue.push(j)
          }
        }
  }
  return seen
}
