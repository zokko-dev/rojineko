import { createHash } from 'node:crypto'
import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import type { Ball } from '../src/play/cloth'
import type { Heap } from '../src/play/heap'
import { openFolds, packFolds } from '../src/play/folds'
import { Laundry, type WashDef } from '../src/play/laundry'
import { folds, town, world } from './town'

const defs = world.loose.wash as WashDef[],
  SHEET = 3, // 庭の、いちばん大きなシーツ
  DT = 1 / 60
const FAR: Ball[] = [{ c: new Vector3(30, 0.15, 20), r: 0.075, v: new Vector3() }]
/** 遊びの中の猫と同じ、体と顔と足の球（横、高さ、前、半径）。 */
const CAT = [
  [0, 0.15, 0, 0.075],
  [0, 0.14, -0.15, 0.075],
  [0, 0.14, -0.29, 0.07],
  [0, 0.22, 0.09, 0.05],
  [0.035, 0.035, 0.07, 0.034],
  [-0.035, 0.035, 0.07, 0.034],
  [0.04, 0.035, -0.28, 0.034],
  [-0.04, 0.035, -0.28, 0.034],
  [0, 0.24, 0.12, 0.15],
]
/** 足もとが at、北を向いた猫。 */
const cat = (at: Vector3, v = new Vector3()): Ball[] => CAT.map(([x, y, z, r]) => ({ c: new Vector3(at.x + x, at.y + y, at.z - z), r, v }))
const run = (l: Laundry, seconds: number, balls = FAR, speed = 0) => {
  for (let t = 0; t < seconds; t += DT) l.update(DT, balls, speed, () => false)
}
const swat = (l: Laundry, k: number) => {
  const p = l.list[k],
    at = new Vector3()
  if (p.body) p.body.middle(at)
  else p.rest(0.5, 0.95, at)
  l.swat(at.clone().addScaledVector(p.side, 0.3), p.side.clone().negate(), 0.46)
}
/** はたいて、床に落として丸めた布。 */
const fallen = (k = SHEET) => {
  const l = new Laundry(town, defs)
  l.folds = folds
  for (let i = 0; i < 6 && l.list[k].pegs.length; i++) {
    swat(l, k)
    run(l, 1)
  }
  run(l, 4)
  return { l, p: l.list[k], h: l.list[k].heap! }
}
const points = ({ pos }: Heap) => Array.from({ length: pos.length / 3 }, (_, k) => new Vector3().fromArray(pos, k * 3))
/** at の真上から半径 r の中の、布のいちばん高い所。 */
const peak = (h: Heap, at: Vector3, r: number) =>
  Math.max(
    ...points(h)
      .filter((p) => Math.hypot(p.x - at.x, p.z - at.z) < r)
      .map((p) => p.y),
  )

describe('丸まった布の形', () => {
  it('配っているのは、選び抜いた 7 種。縮めてほどいても、1 ビットも変わらない', () => {
    const print = createHash('sha256')
    for (const { pos, shade } of folds) print.update(pos).update(shade)
    expect(folds.length).toBe(7)
    expect(print.digest('hex')).toBe('358dd07dc958a1a3a0aeebe978b6c6ad969174e6023833130c0e8a9c8309af95')
  })

  it('どんな値の形も、縮めてほどくと元に戻る', () => {
    // 端から端まで跳ぶ値、同じ値の続き、小さい布を混ぜる
    const list = [
        [5, 4, 0.5, 0.4],
        [1, 3, 0.1, 0.3],
        [40, 30, 1, 0.75],
      ],
      head = new Float32Array([list.length, 0, 0, 0, ...list.flat()]),
      points = list.reduce((n, [nx, ny]) => n + nx * ny, 0),
      data = new ArrayBuffer(head.byteLength + points * 8),
      xyz = new Int16Array(data, head.byteLength),
      dark = new Uint8Array(data, head.byteLength)
    new Float32Array(data).set(head)
    for (let i = 0; i < points; i++) {
      for (let c = 0; c < 3; c++) xyz[i * 4 + c] = i % 41 === 0 ? (i % 2 ? 32767 : -32768) : 3000 * Math.sin(i / 9 + c)
      for (let c = 0; c < 2; c++) dark[i * 8 + 6 + c] = i % 3 ? 255 * (i % 2) : (i * 37) % 256
    }
    const back = openFolds(new Uint8Array(packFolds(data)).buffer)
    expect(back.map(({ nx, ny, width, height }) => [nx, ny, width, height].map(Math.fround))).toEqual(list.map((f) => f.map(Math.fround)))
    let i = 0
    for (const { nx, ny, pos, shade } of back)
      for (let k = 0; k < nx * ny; k++, i++) {
        for (let c = 0; c < 3; c++) expect(pos[k * 3 + c]).toBe(Math.fround(xyz[i * 4 + c] / 4000))
        for (let c = 0; c < 2; c++) expect(shade[k * 2 + c]).toBe(Math.fround(dark[i * 8 + 6 + c] / 255))
      }
  })

  it('どの洗濯物にも、大きさの近い形がある。形は床より上にあり、布はひどく伸び縮みしていない', () => {
    for (const { size } of defs)
      expect(folds.some((f) => Math.abs(Math.log(size[0] / f.width)) < 0.4 && Math.abs(Math.log(size[1] / f.height)) < 0.45)).toBe(true)
    for (const { nx, ny, width, height, pos, shade } of folds) {
      let long = 0
      for (let j = 0; j < ny; j++)
        for (let i = 0; i + 1 < nx; i++) {
          const o = (j * nx + i) * 3
          long += Math.hypot(pos[o + 3] - pos[o], pos[o + 4] - pos[o + 1], pos[o + 5] - pos[o + 2])
        }
      expect(long / ny / width).toBeGreaterThan(0.7)
      expect(long / ny / width).toBeLessThan(1.35)
      const high = Math.max(...pos.filter((_, i) => i % 3 === 1))
      expect(high).toBeGreaterThan(0.05)
      expect(high).toBeLessThan(0.23)
      expect(pos.every((y, i) => i % 3 !== 1 || y >= 0)).toBe(true)
      expect(shade.every((s) => s >= 0 && s <= 1)).toBe(true)
      expect(height).toBeGreaterThan(0)
    }
  })
})

describe('床に落ちた布', () => {
  it('着地すると細かい形に移り、石のわきの平らな所で止まる', () => {
    const { l, p, h } = fallen(),
      mid = new Vector3()
    expect(h).not.toBeNull()
    expect(h.asleep).toBe(true)
    expect(l.moving(p)).toBe(false)
    expect(h.pos.every(Number.isFinite)).toBe(true)
    expect(h.nor.every(Number.isFinite)).toBe(true)
    // 庭の地面は 4 cm。庭石（40 cm あまり）には乗り上げない
    expect(h.middle(mid)).toBeLessThan(0.3)
    expect(mid.y).toBeLessThan(0.08)
    for (const { x, z } of points(h)) expect(Math.hypot(x - mid.x, z - mid.z)).toBeLessThan(1)
  })

  it('落ちている途中から細かい形へ移る間、跳ねたり、飛んだり、消えたりしない', () => {
    for (const k of [0, 1, SHEET]) {
      const l = new Laundry(town, defs),
        p = l.list[k]
      l.folds = folds
      for (let i = 0; i < 6 && p.pegs.length; i++) {
        swat(l, k)
        if (p.pegs.length) run(l, 1)
      }
      let was: Vector3 | null = null
      for (let f = 0; f < 120; f++) {
        run(l, DT / 2)
        const { pos } = p.body!,
          mid = new Vector3()
        for (let i = 0; i < pos.length; i += 3) mid.add(new Vector3().fromArray(pos, i))
        mid.divideScalar(pos.length / 3)
        // 1 コマに動くのは、落ちる速さ（毎秒 4 m）の分まで。落ちた後に浮き上がらない
        if (was) {
          expect(mid.distanceTo(was)).toBeLessThan(4 / 60)
          expect(mid.y - was.y).toBeLessThan(0.004)
        }
        was = mid
      }
      expect(p.heap).not.toBeNull()
    }
  })

  it('小さい布も、2 階から落ちた布も、丸まる', () => {
    for (const k of [1, 5]) {
      const { h } = fallen(k)
      expect(h.asleep).toBe(true)
      expect(h.pos.every(Number.isFinite)).toBe(true)
    }
  })

  it('踏んだ所はつぶれ、猫が離れても、つぶれたまま残る。猫の顔より上には来ない', () => {
    const { l, h } = fallen(),
      mid = new Vector3()
    h.middle(mid)
    const before = peak(h, mid, 0.05),
      balls = cat(mid)
    run(l, 1, balls, 0.3)
    const under = peak(h, mid, 0.05)
    expect(under - mid.y).toBeLessThan(0.1)
    expect(under).toBeLessThan(before)
    const face = balls.at(-1)!
    for (const q of points(h)) expect(q.distanceTo(face.c)).toBeGreaterThan(0.12)
    run(l, 3)
    const after = peak(h, mid, 0.05)
    expect(after).toBeGreaterThanOrEqual(under - 1e-3)
    expect(after - mid.y).toBeLessThan((before - mid.y) * 0.95)
    expect(h.asleep).toBe(true)
  })

  it('はたくと、少しずれて別の形に丸まり、また止まる', () => {
    const { l, h } = fallen(),
      a = new Vector3(),
      b = new Vector3(),
      was = h.pos.slice()
    h.middle(a)
    swat(l, SHEET)
    run(l, 0.2)
    expect(h.asleep).toBe(false)
    run(l, 2)
    expect(h.asleep).toBe(true)
    h.middle(b)
    expect(a.distanceTo(b)).toBeLessThan(0.7)
    let moved = 0
    for (let i = 0; i < was.length; i += 3) moved += Math.hypot(h.pos[i] - was[i], h.pos[i + 1] - was[i + 1], h.pos[i + 2] - was[i + 2])
    expect(moved / (was.length / 3)).toBeGreaterThan(0.05)
  })
})
