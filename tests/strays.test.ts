import { readFileSync } from 'node:fs'
import { AnimationMixer, Bone, Object3D, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { pack, unpack } from '../src/core/parcel'
import { Neighbors } from '../src/play/neighbors'
import { coatOf } from '../src/stray/coat'
import { read, write, type Shape } from '../src/stray/mesh'
import { moves } from '../src/stray/moves'
import { BONES, stand, weigh, type Build } from '../src/stray/rig'
import { town } from './town'

const open = async (kind: string) =>
  read(await unpack(new Uint8Array(readFileSync(new URL(`../public/play/cat-${kind}.bin.gz`, import.meta.url))).buffer))
const HIDES = { short: await open('short'), long: await open('long') },
  BUILDS: Record<Build, keyof typeof HIDES> = { adult: 'short', kitten: 'short', long: 'long' }

describe('町の猫の形', () => {
  it('書いた形が、読んでも同じ三角形と写真の座標になる', () => {
    // 円柱を閉じて、穴を 1 つ開けた形。点の番号は、わざとばらばらにしておく
    const N = 9,
      M = 7,
      id = (i: number, j: number) => (((((i % N) + N) % N) * M + j) * 5) % (N * M),
      points = new Uint16Array(N * M * 3),
      faces: number[] = []
    for (let i = 0; i < N; i++)
      for (let j = 0; j < M; j++) {
        points.set([500 + 300 * Math.cos((i / N) * 6.283), 90 * j, 500 + 300 * Math.sin((i / N) * 6.283)], id(i, j) * 3)
        if (j === M - 1 || (i === 3 && j === 2)) continue
        faces.push(id(i, j), id(i, j + 1), id(i + 1, j), id(i + 1, j), id(i, j + 1), id(i + 1, j + 1))
      }
    const views = faces.filter((_, k) => k % 3 === 0).map((_, f) => (f % 11 < 6 ? 0 : 1)),
      far = faces.slice(0, 30),
      shape: Shape = {
        points,
        origin: [-10, 20, 5],
        step: 0.5,
        near: { faces, views },
        far: { faces: far, views: views.slice(0, 10) },
        views: [
          { right: [1, 0, 0], up: [0, 1, 0], at: [30, 400], scale: 1 },
          { right: [0, 0, 1], up: [0, 1, 0], at: [230, 500], scale: 0.5 },
        ],
        size: [512, 1024],
      }
    return unpack(pack(write(shape)).buffer as ArrayBuffer).then((data) => {
      const h = read(data)
      expect(h.near).toBe(faces.length)
      expect(h.index.length).toBe(faces.length + far.length)
      const list = (count: number, corner: (i: number) => string) =>
          Array.from({ length: count / 3 }, (_, f) => {
            const c = [0, 1, 2].map((k) => corner(f * 3 + k)),
              k = c.indexOf([...c].sort()[0])
            return [...c.slice(k), ...c.slice(0, k)].join(' ')
          }).sort(),
        wanted = (faces: number[], i: number) => {
          const p = [0, 1, 2].map((k) => shape.origin[k] + shape.step * points[faces[i] * 3 + k]),
            v = shape.views[views[Math.floor(i / 3)]],
            on = (axis: number[]) => axis.reduce((s, a, k) => s + a * p[k], 0)
          return [...p, v.at[0] + v.scale * on(v.right), v.at[1] - v.scale * on(v.up)].map((x) => x.toFixed(1)).join()
        },
        found = (i: number) => {
          const v = h.index[i],
            p = h.points.subarray(h.of[v] * 3, h.of[v] * 3 + 3)
          return [...p, h.uv[v * 2] * 512, h.uv[v * 2 + 1] * 1024].map((x) => x.toFixed(1)).join()
        }
      expect(list(h.near, found)).toEqual(list(faces.length, (i) => wanted(faces, i)))
      expect(list(far.length, (i) => found(h.near + i))).toEqual(list(far.length, (i) => wanted(far, i)))
    })
  })

  it('配る形は、三角形の数も、写真の座標も、骨に付く割合も正しい', () => {
    for (const [build, kind] of Object.entries(BUILDS) as [Build, keyof typeof HIDES][]) {
      const h = HIDES[kind]
      expect(h.near / 3).toBeGreaterThan(20000)
      expect((h.index.length - h.near) / 3).toBeLessThan(9500)
      expect(h.index.reduce((a, b) => Math.max(a, b))).toBeLessThan(h.of.length)
      expect(h.uv.every((v) => v > 0 && v < 1)).toBe(true)
      const points = h.points.slice()
      stand(points, build)
      const { bones, shares } = weigh(points, build)
      expect(bones.every((b) => b < BONES.length)).toBe(true)
      for (let i = 0; i < shares.length; i += 4) expect(shares[i] + shares[i + 1] + shares[i + 2] + shares[i + 3]).toBe(255)
    }
  })

  it('町のどの猫にも毛色がある', () => {
    for (const cat of new Neighbors(town).cats) expect(coatOf(cat.coat)).toBeTruthy()
    expect(() => coatOf('Pink')).toThrow()
  })
})

describe('町の猫の動き', () => {
  const clips = moves()
  it('繰り返す動きは、終わりと始めがつながっている', () => {
    const loops = clips.filter((c) => c.name !== 'Leap')
    expect(loops.map((c) => c.name)).toEqual(['Idle', 'Walk', 'Run', 'Sit', 'Rest'])
    for (const clip of loops)
      for (const { values, name } of clip.tracks) {
        const n = name.endsWith('position') ? 3 : 4
        for (let k = 0; k < n; k++) expect(values[k], name).toBeCloseTo(values[values.length - n + k], 5)
      }
  })

  it('どの体つきでも地面に足が着き、跳ぶときだけ足を浮かせる', () => {
    expect(clips.find((c) => c.name === 'Leap')?.duration).toBe(1)
    const body = new Object3D(),
      bones: Bone[] = []
    for (const { name, parent, at } of BONES) {
      const b = new Bone(),
        from = BONES[parent]?.at ?? [0, 0, 0]
      b.name = name
      b.position.set(at[0] - from[0], at[1] - from[1], at[2] - from[2]).divideScalar(1000)
      ;(bones[parent] ?? body).add(b)
      bones.push(b)
    }
    const mixer = new AnimationMixer(body),
      v = new Vector3(),
      sum = new Vector3()
    for (const [build, kind, scale] of [
      ['adult', 'short', 0.74],
      ['kitten', 'short', 0.455],
      ['long', 'long', 0.89],
    ] as const) {
      const points = HIDES[kind].points.slice()
      stand(points, build)
      const w = weigh(points, build)
      for (const clip of clips) {
        mixer.stopAllAction()
        const action = mixer.clipAction(clip).play()
        for (let t = 0; t < 8; t++) {
          action.time = (clip.duration * t) / 8
          mixer.update(0)
          body.updateMatrixWorld(true)
          if (clip.name === 'Leap') {
            const fore = body.getObjectByName('FrontPawL')!.getWorldPosition(v).y,
              hind = body.getObjectByName('HindPawL')!.getWorldPosition(v).y
            if (t === 0) expect(fore - hind).toBeGreaterThan(0.08)
            if (t === 7) expect(hind - fore).toBeGreaterThan(0.07)
          }
          let low = Infinity,
            high = -Infinity
          for (let p = 0; p < points.length / 3; p += 3) {
            sum.set(0, 0, 0)
            for (let k = 0; k < 4; k++) {
              const b = w.bones[p * 4 + k],
                [x, y, z] = BONES[b].at
              v.set(points[p * 3] - x, points[p * 3 + 1] - y, points[p * 3 + 2] - z).divideScalar(1000)
              sum.addScaledVector(v.applyMatrix4(bones[b].matrixWorld), w.shares[p * 4 + k] / 255)
            }
            low = Math.min(low, sum.y * scale)
            high = Math.max(high, sum.y * scale)
          }
          expect(low, `${build} ${clip.name}`).toBeGreaterThan(-0.018)
          if (clip.name === 'Leap' && t > 0) expect(low, build).toBeGreaterThan(0)
          else expect(low, `${build} ${clip.name}`).toBeLessThan(0.029)
          expect(high, `${build} ${clip.name}`).toBeGreaterThan(0.09)
          expect(high, `${build} ${clip.name}`).toBeLessThan(0.65)
        }
      }
    }
  })
})
