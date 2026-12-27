import { PerspectiveCamera, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { Cat } from '../src/core/cat'
import { Collider } from '../src/core/collider'
import type { Tag } from '../src/core/ground'
import { BODY_R } from '../src/core/size'
import { Scars } from '../src/play/scars'
import { Scratch } from '../src/play/scratch'
import { AHEAD, Eyes } from '../src/render/eyes'
import { stageOf, upright } from './fixtures'
import { town, world } from './town'

const cat = new Vector3(0, 0, 0.23),
  ahead = new Vector3(0, 0, -1),
  wall = upright(-1, 0, 1, 0, 2),
  col = stageOf(wall)

describe('壁で爪とぎ', () => {
  it('出発地点の両側の塀、民家の外壁と木造の物置でとげる', () => {
    for (const [x, z, side, tag] of [
      [1.15, 3.2, 1, 'concrete'],
      [-1.12, 3.2, -1, 'concrete'],
      [2.545, 0, 1, 'concrete'],
      [1.395, 7.3, 1, 'wood'],
    ] as const) {
      const s = new Scratch(),
        here = town.raycast(new Vector3(x, 0.5, z), new Vector3(0, -1, 0), 1)!.point,
        look = new Vector3(side, 0, 0)
      expect(s.begin(town, here, look, 0), String(x)).toBe(true)
      expect(s.wall?.tag).toBe(tag)
      expect(s.dir.dot(look)).toBeCloseTo(1)
      for (let i = 0; i < 60; i++) s.update(1 / 60, here, look)
      expect(s.strokes).toBe(4)
    }
  })

  it.each([20, 60, 120])('%i fps でも右・左の順に爪が掛かり、引き下ろしてから浮かせる', (fps) => {
    const s = new Scratch(),
      cuts: number[] = []
    expect(s.begin(col, cat, ahead, 0)).toBe(true)
    expect(s.update(0, cat, ahead)).toBeNull()
    for (let i = 0; i < fps * 2; i++) {
      const at = s.update(1 / fps, cat, ahead)
      expect(s.left.x).toBeLessThan(0)
      expect(s.right.x).toBeGreaterThan(0)
      if (!at) continue
      const paw = at.x > 0 ? s.right : s.left
      expect(at.z).toBeCloseTo(0)
      expect(paw.z).toBeCloseTo(0)
      expect(paw.y).toBeGreaterThan(at.y)
      expect((at.x > 0 ? s.left : s.right).z).toBeGreaterThan(0.01)
      cuts.push(Math.sign(at.x))
    }
    expect(cuts).toEqual([1, -1, 1, -1, 1, -1, 1, -1, 1])
  })

  it('壁に密着しても両足が画面に収まり、とぎ終えると視点が元に戻る', () => {
    const c = new Cat(col, { x0: -1, x1: 1, z0: -1, z1: 1 }),
      camera = new PerspectiveCamera(),
      eyes = new Eyes(camera, c),
      s = new Scratch(),
      options = { shake: false, collar: false }
    c.place(0, 0, BODY_R, 0)
    expect(s.begin(col, c.pos, ahead, 0)).toBe(true)
    for (let i = 0; i < 60; i++) {
      s.update(1 / 60, c.pos, ahead)
      eyes.update(1 / 60, i / 60, c.pos, 0, false, options, s.wall?.point)
      camera.updateProjectionMatrix()
      camera.updateMatrixWorld()
      if (!s.strokes) continue
      for (const paw of [s.left, s.right]) {
        const { x, y } = paw.clone().project(camera)
        expect(Math.max(Math.abs(x), Math.abs(y))).toBeLessThan(1)
      }
    }
    s.end()
    eyes.update(1, 2, c.pos, 0, false, options)
    expect(camera.position.z).toBeCloseTo(BODY_R - AHEAD, 4)
  })

  it('首輪のカメラは、壁に密着しても胸の毛の中へ引かない', () => {
    const c = new Cat(col, { x0: -1, x1: 1, z0: -1, z1: 1 }),
      camera = new PerspectiveCamera(),
      eyes = new Eyes(camera, c),
      look = (at?: Vector3) => {
        for (let i = 0; i < 90; i++) eyes.update(1 / 60, i / 60, c.pos, 0, false, { shake: false, collar: true }, at)
        return camera.position.z
      }
    c.place(0, 0, BODY_R, 0)
    const before = look()
    expect(look(new Vector3(0, 0.24, 0))).toBeCloseTo(before, 4)
  })

  it('ベンチの下の、何もない所ではとがない', () => {
    const { c, p } = world.props.find((q: { n: string }) => q.n === 'bench'),
      inside = (face: number) => face >= c[0] && face < c[0] + c[1]
    let faced = 0
    for (let i = 0; i < 24; i++) {
      const look = new Vector3(Math.sin((i / 12) * Math.PI), 0, Math.cos((i / 12) * Math.PI))
      for (let far = 0.3; far < 1.4; far += 0.05) {
        const at = new Vector3(p[0], p[1], p[2]).addScaledVector(look, -far),
          s = new Scratch()
        if (!s.begin(town, at, look, 0) || !inside(s.wall!.face)) continue
        faced++
        expect(new Scratch().begin(town, at, look, 0, inside)).toBe(false)
      }
    }
    expect(faced).toBeGreaterThan(0)
  })

  it('見下ろした土、遠い壁、斜めにかすめる壁、段差や細い柱ではとがない', () => {
    const s = new Scratch()
    expect(s.begin(col, cat, new Vector3(0, -0.6, -0.8), 0)).toBe(false)
    expect(s.begin(col, new Vector3(0, 0, 0.5), ahead, 0)).toBe(false)
    expect(s.begin(col, cat, new Vector3(0.7, 0, -0.71).normalize(), 0)).toBe(false)
    expect(s.begin(stageOf(upright(-1, 0, 1, 0, 0.3)), cat, ahead, 0)).toBe(false)
    expect(s.begin(stageOf(upright(-0.04, 0, 0.04, 0, 1)), cat, ahead, 0)).toBe(false)
  })

  it('ガラス、金属や木の幹をすり抜けて奥の壁に届かない', () => {
    const faces = new Float32Array([...wall, ...upright(-1, 0.1, 1, 0.1, 2)])
    for (const tag of ['glass', 'metal', 'bark', 'cloth'] as Tag[]) {
      const stage = new Collider(faces, new Uint8Array([0, 0, 1, 1]), ['wood', tag])
      expect(new Scratch().begin(stage, cat, ahead, 0)).toBe(false)
    }
  })

  it('斜めからでも壁に沿ってとぎ、壁の向こうに前足を突っ込まない', () => {
    const s = new Scratch(),
      look = new Vector3(0.5, 0, -Math.sqrt(0.75)),
      here = new Vector3(0, 0, 0.28)
    expect(s.begin(col, here, look, 0)).toBe(true)
    for (let i = 0; i < 60; i++) {
      s.update(1 / 60, here, look)
      for (const paw of [s.left, s.right]) expect(paw.z).toBeGreaterThanOrEqual(-1e-6)
    }
    expect(s.strokes).toBe(4)
  })

  it('同じ所は何度といでも片足 3 組まで。片付けたら描画も止まる', () => {
    const scars = new Scars({ place: (p: unknown) => p, time: { value: 1 } } as never),
      out = new Vector3(0, 0, 1),
      geo = scars.mesh.geometry
    for (let i = 0; i < 100; i++) scars.rake(new Vector3(i % 2 ? 0.034 : -0.034, 0.24, 0), out, true)
    expect(geo).toMatchObject({ instanceCount: 6 })
    expect(scars.mesh.visible).toBe(true)
    scars.update((p) => p.x > 0)
    expect(geo).toMatchObject({ instanceCount: 3 })
    scars.update(() => true)
    expect(geo).toMatchObject({ instanceCount: 0 })
    expect(scars.mesh.visible).toBe(false)
  })

  it('手を離す、後ずさる、横を向くと止まり、次の長押しで最初からとぎ直せる', () => {
    const s = new Scratch()
    for (const stop of [
      () => s.end(),
      () => s.update(0.02, new Vector3(0, 0, 0.42), ahead),
      () => s.update(0.02, cat, new Vector3(1, 0, 0)),
    ]) {
      expect(s.begin(col, cat, ahead, 0)).toBe(true)
      for (let i = 0; i < 10; i++) s.update(0.02, cat, ahead)
      expect(s.strokes).toBe(1)
      stop()
      expect(s.wall).toBeNull()
      for (let i = 0; i < 40; i++) expect(s.update(0.02, cat, ahead)).toBeNull()
    }
  })
})
