import { Vector3 } from 'three'
import type { Collider } from './collider'
import type { Tag } from './ground'
import { BODY_R, CAP_H, FIT_H } from './size'

/** 重力。跳躍を軽く見せないよう、実際の値をそのまま使う。 */
export const G = 9.81
/** 前足を縁にかけてぶら下がるとき、足もとは縁よりこれだけ下にある。 */
export const HANG = 0.3
/** 縁に届いたときの、体と縁の水平の距離。 */
const STANDOFF = 0.135
/** 厚さ 15 cm の塀の上で、中央に足をつく。 */
const WALL_INSET = 0.075
/** 猫の脚力。踏み切りで出せる速さ(m/s)。真上なら約 2 m 上がる。 */
export const POWER = 6.3

/** land = 上から足をつく。grab = 前足を縁にかけ、体を引き上げる。 */
export interface Leap {
  kind: 'land' | 'grab'
  target: Vector3
  normal: Vector3
  tag: Tag
  velocity: Vector3
  time: number
  end: Vector3
  /** 塀に沿って走りながら跳ぶとき、縁に対して直角に体を引き上げる向き。 */
  inward?: Vector3
}
/** speed は踏み切る前の、跳ぶ向きの速さ。助走の分だけ遠くへ届く。 */
export interface LeapLimits {
  speed: number
  power: number
}

const UP = new Vector3(0, 1, 0)
const DOWN = new Vector3(0, -1, 0)

/** from から to へ、いちばん高い所が apex になる放物線。 */
export function ballistic(from: Vector3, to: Vector3, apex: number): { velocity: Vector3; time: number } {
  const top = Math.max(apex, from.y + 0.005, to.y + 0.002),
    vy = Math.sqrt(2 * G * (top - from.y)),
    time = vy / G + Math.sqrt((2 * (top - to.y)) / G)
  return { velocity: new Vector3((to.x - from.x) / time, vy, (to.z - from.z) / time), time }
}

/** from から to へ、まだ上昇の勢い rise(m/s) が残ったまま着く放物線。縁をつかむときに使い、頂点で浮いて見えるのを防ぐ。 */
export function surge(from: Vector3, to: Vector3, rise: number): { velocity: Vector3; time: number } {
  const vy = Math.sqrt(rise * rise + 2 * G * Math.max(to.y - from.y, 0.02)),
    time = (vy - rise) / G
  return { velocity: new Vector3((to.x - from.x) / time, vy, (to.z - from.z) / time), time }
}

export function arcPoint(from: Vector3, v: Vector3, t: number, out: Vector3): Vector3 {
  return out.set(from.x + v.x * t, from.y + v.y * t - 0.5 * G * t * t, from.z + v.z * t)
}

/** その踏み切りが脚力の範囲か。水平の速さのうち、助走が受け持つ分は差し引く。 */
export function affordable(v: Vector3, lim: LeapLimits): boolean {
  const h = Math.hypot(v.x, v.z),
    own = Math.max(0, h - lim.speed * 0.8)
  return Math.hypot(v.y, own) <= lim.power && own <= 4.9
}

function clear(col: Collider, from: Vector3, v: Vector3, time: number): boolean {
  const n = 14,
    a = new Vector3(),
    b = new Vector3(),
    side = new Vector3(v.z, 0, -v.x).normalize().multiplyScalar(0.1)
  // 体の太さの分、左右も調べる。幹や角をかすめる跳び方は選ばない
  for (const [lift, s] of [
    [0.09, 0],
    [0.3, 0],
    [0.2, 1],
    [0.2, -1],
  ]) {
    arcPoint(from, v, 0, a).addScaledVector(side, s)
    a.y += lift
    for (let i = 1; i <= n; i++) {
      arcPoint(from, v, (time * i * 0.97) / n, b).addScaledVector(side, s)
      b.y += lift
      if (col.blocked(a, b)) return false
      a.copy(b)
    }
  }
  return true
}

function standable(col: Collider, p: Vector3): boolean {
  return !col.blocked(new Vector3(p.x, p.y + 0.05, p.z), new Vector3(p.x, p.y + 0.33, p.z))
}

/** 足場 p に体が収まる位置。壁や窓の中へ食い込むなら手前へずらし、収まらなければ null。 */
export function fit(col: Collider, p: Vector3): Vector3 | null {
  const out = new Vector3()
  col.pushOut(new Vector3(p.x, p.y + FIT_H, p.z), CAP_H, BODY_R, out)
  if (Math.hypot(out.x, out.z) > 0.13) return null
  return new Vector3(p.x + out.x, p.y, p.z + out.z)
}

/** 着地点から手前へたどり、縁（足場が切れる所）を探す。 */
function findEdge(col: Collider, target: Vector3, h: Vector3): Vector3 | null {
  const last = target.clone(),
    o = new Vector3()
  for (let d = 0.03; d < 0.75; d += 0.03) {
    o.set(target.x - h.x * d, last.y + 0.16, target.z - h.z * d)
    const g = col.raycast(o, DOWN, 0.3)
    if (!g || g.normal.y < 0.5) return last.addScaledVector(h, -0.015)
    last.copy(g.point)
  }
  return null
}

/** 着地点の候補へ跳べるなら、その跳び方を返す。木の幹には跳びつかない（爪をかけて登る。cat.ts）。乗れるのは、太い枝の上だけ。 */
export function tryLeap(
  col: Collider,
  from: Vector3,
  wanted: Vector3,
  normal: Vector3,
  tag: Tag,
  lim: LeapLimits,
  inward?: Vector3,
): Leap | null {
  const dy = wanted.y - from.y,
    dist = Math.hypot(wanted.x - from.x, wanted.z - from.z)
  if ((tag === 'bark' && normal.y < 0.75) || dy > 2.35 || dy < -4.6 || dist > 7 || (dist < 0.3 && Math.abs(dy) < 0.3)) return null
  // 脚力でどうやっても届かないものは、細かく調べる前に外す
  const rise = Math.sqrt(2 * G * Math.max(0, dy - HANG)),
    air = (rise + Math.sqrt(rise * rise + 2 * G * Math.max(0.5, -dy + 0.5))) / G + 0.35
  if (dist / air > lim.speed + 5.2) return null
  const target = wanted
  if (!standable(col, target)) return null
  if (dy <= 0.95) {
    // 低い所や下へ: 必要なだけしか浮かない。下りるときは、ほとんど跳ね上がらず前へ落ちる
    const base = dy < -0.6 ? 0.03 : 0.07
    for (const c of [base + 0.035 * dist, base + 0.12 + 0.07 * dist, 0.45 + 0.05 * dist]) {
      const b = ballistic(from, target, Math.max(from.y, target.y) + c)
      if (!affordable(b.velocity, lim) || !clear(col, from, b.velocity, b.time)) continue
      const spot = fit(col, target)
      if (!spot) break
      return { kind: 'land', target: spot, normal, tag, end: spot, ...ballistic(from, spot, Math.max(from.y, spot.y) + c) }
    }
  }
  if (dy < 0.5) return null
  // 高い所へ: 縁の下まで跳んで前足をかけ、引き上げる
  const h = inward?.clone() ?? new Vector3(target.x - from.x, 0, target.z - from.z)
  if (h.lengthSq() < 1e-4) return null
  h.normalize()
  const edge = findEdge(col, target, h)
  if (!edge) return null
  const inset = inward ? WALL_INSET : 0.13,
    end = new Vector3(edge.x - h.x * STANDOFF, edge.y - HANG, edge.z - h.z * STANDOFF),
    stand = col.raycast(new Vector3(edge.x + h.x * inset, edge.y + 0.2, edge.z + h.z * inset), DOWN, 0.4)
  if (!stand || stand.normal.y < 0.6 || (stand.tag === 'bark' && stand.normal.y < 0.75) || !standable(col, stand.point)) return null
  // 引き上げる通り道（縁の手前の上から、縁の内側まで）が空いていること
  if (
    col.blocked(new Vector3(end.x, edge.y - 0.08, end.z), new Vector3(end.x, edge.y + 0.28, end.z)) ||
    col.blocked(new Vector3(end.x, edge.y + 0.24, end.z), new Vector3(stand.point.x, stand.point.y + 0.24, stand.point.z))
  )
    return null
  // 近ければ勢いよく、遠いときほど山なりになる
  for (const rise of [1.5, 0.9, 0.3, -1]) {
    const b = rise > 0 ? surge(from, end, rise) : ballistic(from, end, Math.max(from.y + 0.05, end.y) + 0.1)
    if (!affordable(b.velocity, lim) || !clear(col, from, b.velocity, b.time)) continue
    const spot = fit(col, stand.point)
    return spot && standable(col, spot) ? { kind: 'grab', target: spot, normal: stand.normal, tag: stand.tag, end, inward, ...b } : null
  }
  return null
}

/** ダッシュ中は、少し上を見るだけで斜め前の細い塀も狙えるようにする。 */
function runningGrab(col: Collider, from: Vector3, eye: Vector3, look: Vector3, lim: LeapLimits, h: Vector3, side: Vector3): Leap | null {
  // 足もとの猫穴より高い所で壁を探す。速いほど遠く、見上げるほど近くを狙う。
  const origin = from.clone().setY(from.y + 0.75),
    lead = Math.min(1.4 + lim.speed * 0.4, 1.6 / look.y)
  let best: Leap | null = null,
    score = Math.cos(0.5)
  for (const s of [0, 0.55, -0.55]) {
    const wall = col.raycast(origin, h.clone().addScaledVector(side, s).normalize(), 6)
    if (!wall || Math.abs(wall.normal.y) > 0.35 || wall.tag === 'bark') continue
    const inward = new Vector3(-wall.normal.x, 0, -wall.normal.z).normalize()
    if (inward.dot(h) < -0.1) continue
    // 進行方向の先を壁に投影する。塀が途中で途切れるなら少し手前も試す。
    for (const d of [lead, lead * 0.7]) {
      const probe = from.clone().addScaledVector(h, d),
        offset = wall.point.clone().sub(probe).dot(inward)
      probe.addScaledVector(inward, offset + WALL_INSET).setY(from.y + 2.4)
      const top = col.raycast(probe, DOWN, 1.45)
      if (!top || top.normal.y < 0.6) continue
      const alignment = top.point.clone().sub(eye).normalize().dot(look)
      if (alignment <= score) continue
      const leap = tryLeap(col, from, top.point, top.normal, top.tag, lim, inward)
      if (leap) {
        best = leap
        score = alignment
        break
      }
    }
  }
  return best
}

/** 視線の先で、跳び移れる場所を 1 つ選ぶ。 */
export function findLeap(col: Collider, from: Vector3, eye: Vector3, look: Vector3, lim: LeapLimits): Leap | null {
  const down = (x: number, y: number, z: number, d: number) => col.raycast(new Vector3(x, y, z), DOWN, d),
    hit = col.raycast(eye, look, 9)
  if (hit) {
    if (hit.normal.y > 0.6) {
      if (hit.point.distanceTo(from) > 0.8) {
        const l = tryLeap(col, from, hit.point, hit.normal, hit.tag, lim)
        if (l) return l
      }
    } else if (hit.normal.y < -0.6 && look.y > 0) {
      // 土管の中を見上げたときは、外側の頂上よりも、視線の下にある入口の縁を優先する。
      for (let d = hit.distance - 0.05; d > 0; d -= 0.25) {
        const y = eye.y + look.y * d
        if (y < from.y + 0.3) break
        const floor = down(eye.x + look.x * d, y, eye.z + look.z * d, 1)
        if (!floor || floor.normal.y < 0.6 || floor.point.y < from.y + 0.3) continue
        const l = tryLeap(col, from, floor.point, floor.normal, floor.tag, lim)
        if (l) return l
      }
    } else {
      // 壁を見ているときは、その上の縁を探す
      const inward = new Vector3(-hit.normal.x, 0, -hit.normal.z)
      if (inward.lengthSq() > 0.05) {
        inward.normalize()
        for (const d of [0.07, 0.16, 0.3]) {
          const top = down(hit.point.x + inward.x * d, Math.min(hit.point.y + 1.7, from.y + 2.45), hit.point.z + inward.z * d, 2.2)
          if (top && top.normal.y > 0.6 && top.point.y > from.y + 0.25) {
            const l = tryLeap(col, from, top.point, top.normal, top.tag, lim)
            if (l) return l
          }
        }
      }
    }
  }
  // 視線の近くにある足場を、手前から奥へ探す
  const h = new Vector3(look.x, 0, look.z)
  if (h.lengthSq() < 1e-4) return null
  h.normalize()
  const side = new Vector3().crossVectors(h, UP),
    to = new Vector3(),
    far = 3.4 + Math.min(lim.speed, 9) * 0.42
  let best: Leap | null = null,
    score = 0.2
  for (let d = 0.7; d <= far; d += 0.3)
    for (const s of [0, 0.22, -0.22]) {
      const g = down(from.x + h.x * d + side.x * s * d * 0.5, from.y + 2.4, from.z + h.z * d + side.z * s * d * 0.5, 7)
      if (!g || g.normal.y < 0.6 || Math.abs(g.point.y - from.y) < 0.3) continue
      const a = Math.acos(Math.min(1, to.copy(g.point).sub(eye).normalize().dot(look)))
      if (a > score) continue
      const l = tryLeap(col, from, g.point, g.normal, g.tag, lim)
      if (l) {
        best = l
        score = a
      }
    }
  if (!best && lim.speed > 4.6 && look.y > 0.06) return runningGrab(col, from, eye, look, lim, h, side)
  return best
}
