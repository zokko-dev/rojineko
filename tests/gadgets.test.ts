import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { Body, Physics } from '../src/play/body'
import { Gadgets, REPLIES, type GadgetKind } from '../src/play/gadgets'
import { AWAY, HEAL } from '../src/play/mend'
import { Tears } from '../src/play/tears'
import { TOPPLERS } from '../src/play/topple'
import * as voices from '../src/play/voices'
import { town, world } from './town'

const REACH = 0.43
const gadgets = new Gadgets(world.loose.gadget)

describe('町の仕掛け', () => {
  it('表のすべての種類が町にあり、正面からはたくと当たる', () => {
    const kinds = new Set(gadgets.list.map((g) => g.kind))
    for (const k of Object.keys(REPLIES) as GadgetKind[]) expect(kinds.has(k), k).toBe(true)
    for (const g of gadgets.list) {
      const y = Math.min(0.25, g.size[1] / 2),
        // さい銭箱のまん中には、鈴の緒が下がっている
        from = g.at
          .clone()
          .addScaledVector(g.out, 0.3)
          .addScaledVector(g.right, g.size[0] * 0.3)
      from.y += y
      const hit = gadgets.find(from, g.out.clone().negate(), REACH)
      expect(hit?.gadget.kind, `${g.kind} ${g.at.toArray()}`).toBe(g.kind)
    }
    expect(gadgets.find(new Vector3(0, 0.2, 0), new Vector3(1, 0, 0), REACH)).toBeNull()
  })

  it('猫の届く高さにある。呼び鈴や風鈴は、跳べば届く', () => {
    const stand = (g: { at: Vector3; out: Vector3 }) =>
      town.raycast(
        g.at
          .clone()
          .addScaledVector(g.out, 0.35)
          .setY(g.at.y + 0.1),
        new Vector3(0, -1, 0),
        4,
      )?.point.y ?? 0
    for (const g of gadgets.list) expect(g.at.y - stand(g), `${g.kind} ${g.at.toArray()}`).toBeLessThan(2.1)
  })

  it('音は、割れたり途切れたりしない大きさで作れる', () => {
    const makers = ['paper', 'shutter', 'vend', 'postbox', 'box', 'chime', 'steps', 'coins', 'bigbell', 'windbell', 'splash', 'plaques', 'bikebell', 'carton', 'rustle', 'flap'] as const // prettier-ignore
    for (const n of makers) {
      const x = voices[n](24000),
        peak = x.reduce((m, v) => Math.max(m, Math.abs(v)), 0)
      expect(x.every(Number.isFinite), n).toBe(true)
      expect(peak, n).toBeGreaterThan(0.3)
      expect(peak, n).toBeLessThan(0.95)
      // 終わりが急に切れない
      expect(Math.abs(x.at(-1)!), n).toBeLessThan(0.03)
    }
  })
})

it('障子は、1 度で穴が開き、近くをもう 1 度はたくと裂ける。いっぱいになると古い物から張り直される', () => {
  const S = { tears: Array.from({ length: 28 }, () => ({ w: 0, set(_x: number, _y: number, _z: number, w: number) { this.w = w } })), torn: { value: 0 } }, // prettier-ignore
    t = new Tears(S as never, () => 0.5)
  t.add(new Vector3(-9.4, 0.7, 2))
  expect(S.tears[0].w).toBeGreaterThan(0)
  t.add(new Vector3(-9.4, 0.72, 2.03))
  expect(S.tears[1].w).toBeLessThan(0)
  for (let i = 0; i < 60; i++) t.add(new Vector3(-9.4, 0.7, 3 + i))
  expect(S.torn.value).toBe(28)
  t.update((_, m) => m.due(HEAL + 1, AWAY + 1, false))
  expect(S.torn.value).toBe(0)
})

it('大きな小物は、前足 1、2 回で倒れて止まる', () => {
  // 腰掛けと同じ、4 本脚の形
  const pts = [0.18, -0.18].flatMap((x) => [0.18, -0.18].flatMap((z) => [new Vector3(x * 1.1, -0.22, z * 1.1), new Vector3(x, 0.22, z)])),
    w = new Physics(town),
    b = w.add(new Body({ kind: 'box', x: 0.17, y: 0.22, z: 0.17, pts }, TOPPLERS.stool.stuff))
  expect(w.rest(b, new Vector3(1.5, 0.1, 0), 0.3)).toBe(true)
  const up = () => new Vector3(0, 1, 0).applyQuaternion(b.rot).y
  let hits = 0
  while (up() > 0.7 && hits++ < 3) {
    b.push(new Vector3(TOPPLERS.stool.stuff.kick!, 0, 0), b.pos.clone().setY(b.pos.y + 0.15))
    for (let t = 0; t < 3; t += 1 / 60) w.step(1 / 60)
  }
  expect(hits).toBeLessThanOrEqual(2)
  expect(b.asleep).toBe(true)
  expect(b.pos.y).toBeGreaterThan(0.05)
})
