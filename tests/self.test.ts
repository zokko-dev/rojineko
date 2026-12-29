import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { beforeAll, describe, expect, it } from 'vitest'
import { Cat, type Input } from '../src/core/cat'
import { unpack } from '../src/core/parcel'
import { COATS } from '../src/cat/coats'
import { Follow } from '../src/render/follow'
import type { Kit, Skins } from '../src/stray/kit'
import { LOOKS } from '../src/stray/looks'
import { read } from '../src/stray/model'
import { moves } from '../src/stray/moves'
import { Self } from '../src/stray/self'
import { body, eyes, whiskers } from '../src/stray/shape'
import { idle } from './fixtures'
import { town, world } from './town'

const dt = 1 / 60
let kit: Kit
beforeAll(async () => {
  const data = readFileSync(new URL('../public/play/cat.bin.gz', import.meta.url)),
    model = read(await unpack(new Uint8Array(data).buffer)),
    plain = new THREE.MeshBasicMaterial(),
    skins = { body: plain, eyes: plain, whiskers: plain } as unknown as Skins
  kit = {
    model,
    clips: moves(model) as Kit['clips'],
    forms: { body: body(model), eyes: eyes(model), whiskers: whiskers(model) } as Kit['forms'],
    town: skins,
    own: skins,
    look: async () => ({ coat: null!, iris: [], whisker: 1 }),
  }
})
const still = [0, 1].map(() => ({ at: new THREE.Vector3(), k: 0 }))

/** 後ろからの視点で、keys の操作どおりに遊ぶ。毎コマ、watch を呼ぶ。 */
async function play(
  at: [number, number, number, number],
  seconds: number,
  keys: (t: number, cat: Cat) => Partial<Input>,
  watch: (o: { t: number; cat: Cat; self: Self; camera: THREE.PerspectiveCamera; follow: Follow }) => void,
) {
  const cat = new Cat(town, world.limit),
    self = await Self.load(kit, town),
    camera = new THREE.PerspectiveCamera(74, 16 / 9, 0.02, 100),
    follow = new Follow(camera, cat, town)
  camera.rotation.order = 'YXZ'
  camera.coordinateSystem = THREE.WebGPUCoordinateSystem
  cat.place(...at)
  for (let i = 0; i < seconds * 60; i++) {
    const t = i * dt,
      input = { ...idle, ...keys(t, cat) }
    cat.step(dt / 2, input)
    cat.step(dt / 2, input)
    cat.eye(camera.position)
    follow.update(dt, true, cat.pos)
    self.update(dt, cat, cat.pos, still, 0)
    watch({ t, cat, self, camera, follow })
  }
}
const foot = (self: Self, name: string) => new THREE.Vector3().setFromMatrixPosition(self.figure.bone(name).matrixWorld)
const FEET = ['finger_02_l', 'finger_02_r', 'toe_02_l', 'toe_02_r']

describe('後ろから見た自分の猫', () => {
  it('選べるどの毛色にも、体の絵がある', () => {
    expect(COATS.map((c) => c.id).sort()).toEqual(Object.keys(LOOKS).sort())
  })

  it('塀へ跳び、よじ登り、上に立つまで、体が飛ばず、足も塀に潜らない', async () => {
    let last: THREE.Vector3 | undefined,
      jump = 0,
      sunk = 0
    const seen = new Set<string>()
    await play(
      [0.1, 0.2, 5, Math.PI / 2],
      4,
      (t, cat) => {
        if (t < 0.3) cat.pitch = 0.62
        return { jump: t > 0.6 && t < 0.7 }
      },
      ({ t, cat, self }) => {
        if (t < 0.5) return
        seen.add(self.figure.take!)
        const hips = foot(self, 'pelvis')
        if (last) jump = Math.max(jump, hips.distanceTo(last) - cat.vel.length() * dt)
        last = hips
        if (cat.mode === 'ground' && cat.speed < 0.05) for (const f of FEET) sunk = Math.max(sunk, cat.pos.y - foot(self, f).y)
        if (t > 3.9) {
          expect(cat.pos.y).toBeCloseTo(1.655, 1)
          // 塀の上では、4 本の足とも塀に乗る
          for (const f of FEET) {
            const p = foot(self, f)
            expect(town.raycast(p.setY(p.y + 0.1), new THREE.Vector3(0, -1, 0), 0.3), f).not.toBeNull()
          }
        }
      },
    )
    for (const take of ['Leap', 'Haul', 'Idle']) expect(seen).toContain(take)
    expect(jump).toBeLessThan(0.075)
    expect(sunk).toBeLessThan(0.012)
  })

  it('身を低くしても足は地面に残り、胴だけが下がる', async () => {
    let high = 0,
      low = 1
    await play(
      [0, 0.2, -1, 0],
      2,
      (t) => ({ sneak: t > 1 }),
      ({ t, cat, self }) => {
        const y = foot(self, 'pelvis').y - cat.pos.y
        if (t < 1) high = Math.max(high, y)
        low = Math.min(low, y)
        if (t > 0.2) for (const f of FEET) expect(Math.abs(foot(self, f).y - cat.pos.y - 0.012)).toBeLessThan(0.02)
      },
    )
    expect(high - low).toBeGreaterThan(0.04)
  })

  it('はたくとき、前足の手首が狙った所へ届く', async () => {
    const hands = [0, 1].map(() => ({ at: new THREE.Vector3(), k: 0 }))
    await play(
      [0, 0.2, -1, 0],
      0.6,
      () => ({}),
      ({ t, cat, self }) => {
        if (t < 0.5) return
        hands[1].at.set(cat.pos.x + 0.03, cat.pos.y + 0.16, cat.pos.z - 0.24)
        hands[1].k = 1
        self.update(dt, cat, cat.pos, hands, 0)
        expect(foot(self, 'hand_r').distanceTo(hands[1].at)).toBeLessThan(0.02)
      },
    )
  })

  it('カメラは壁や地面に入らず、画面の真ん中に見える所を猫が狙う', async () => {
    const spots: [number, number, number, number][] = [
      [0.25, 0.3, 3.2, 0.12],
      [-1.2, 0.2, 5, 1.6],
      [0.9, 0.2, -12, 2.4],
      [25.7, 0.3, 12, 0],
      [-4.2, 0.4, -0.7, 3],
    ]
    for (const at of spots)
      await play(
        at,
        3,
        (t, cat) => {
          cat.yaw = at[3] + t * 2.1
          cat.pitch = 0.7 * Math.sin(t * 3)
          return { y: t % 1 < 0.5 ? 1 : 0 }
        },
        ({ t, cat, camera, follow }) => {
          if (t < 1) return
          const eye = cat.eye(new THREE.Vector3())
          expect(town.blocked(follow.pivot, camera.position), `${at} ${t.toFixed(2)}`).toBe(false)
          expect(town.nearest(camera.position, 0.03)?.distance ?? 1).toBeGreaterThan(0.02)
          expect(cat.aimed).not.toBeNull()
          // 猫の目からの線と、画面の真ん中の線は、狙っている所で交わる
          const a = cat.look(new THREE.Vector3()),
            b = camera.getWorldDirection(new THREE.Vector3()),
            n = a.clone().cross(b)
          if (n.length() > 1e-3) expect(Math.abs(eye.sub(camera.position).dot(n.normalize()))).toBeLessThan(0.01)
        },
      )
  })

  it('猫の目の視点に戻すと、狙いも見ている向きに戻る', () => {
    const cat = new Cat(town, world.limit),
      camera = new THREE.PerspectiveCamera(),
      follow = new Follow(camera, cat, town)
    cat.place(0.25, 0.3, 3.2, 0.12)
    for (let i = 0; i < 90; i++) follow.update(dt, true, cat.pos)
    expect(cat.aimed).not.toBeNull()
    for (let i = 0; i < 90; i++) follow.update(dt, false, cat.pos)
    expect(cat.aimed).toBeNull()
    expect(follow.on).toBe(false)
  })
})
