import { existsSync, readFileSync } from 'node:fs'
import { AnimationMixer, Bone, Object3D, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { pack, unpack } from '../src/core/parcel'
import { Neighbors } from '../src/play/neighbors'
import { LOOKS } from '../src/stray/looks'
import { read, write, UV_STEPS, type Shape } from '../src/stray/model'
import { moves, ONCE, PACE } from '../src/stray/moves'
import { body, eyes, whiskers } from '../src/stray/shape'
import { town } from './town'

const open = (path: string) => new URL(`../public/${path}`, import.meta.url),
  model = read(await unpack(new Uint8Array(readFileSync(open('play/cat.bin.gz'))).buffer)),
  clips = moves(model)

/** 骨組みを組み立てる。 */
function rig() {
  const root = new Object3D(),
    bones: Bone[] = []
  for (const { name, parent, at } of model.bones) {
    const b = new Bone(),
      from = model.bones[parent]?.at ?? [0, 0, 0]
    b.name = name
    b.position.set(at[0] - from[0], at[1] - from[1], at[2] - from[2])
    ;(bones[parent] ?? root).add(b)
    bones.push(b)
  }
  return { root, bones, mixer: new AnimationMixer(root) }
}

describe('町の猫の形', () => {
  it('書いた形と動きが、読んでも同じになる', async () => {
    // 円柱に、穴を 1 つ開けた形。点の番号は、わざとばらばらにしておく
    const N = 9,
      M = 7,
      count = N * M,
      id = (i: number, j: number) => (((((i % N) + N) % N) * M + j) * 5) % count,
      points = new Uint16Array(count * 5),
      near: number[] = []
    for (let i = 0; i < N; i++)
      for (let j = 0; j < M; j++) {
        points.set([500 + 300 * Math.cos((i / N) * 6.283), 90 * j, 500 + 300 * Math.sin((i / N) * 6.283), 400 * i, 500 * j], id(i, j) * 5)
        if (j === M - 1 || (i === 3 && j === 2)) continue
        near.push(id(i, j), id(i, j + 1), id(i + 1, j), id(i + 1, j), id(i, j + 1), id(i + 1, j + 1))
      }
    const far = near.slice(0, 30),
      spin = Array.from({ length: 12 }, (_, i) => 0.3 * Math.sin(i)),
      shape: Shape = {
        points,
        origin: [-0.1, 0.2, 0.05],
        step: 1e-3,
        near,
        far,
        joints: Uint8Array.from({ length: count * 4 }, (_, i) => i % 7),
        shares: Uint8Array.from({ length: count * 4 }, (_, i) => (i % 4 === 0 ? 255 - (i % 90) : 0)),
        bones: [{ name: 'a', parent: -1, at: [0, 1, 0] }],
        eye: model.eye,
        whiskers: [[1, 2, 3]],
        clips: [{ name: 'Walk', seconds: 1, frames: 4, turns: [0], shifts: [0] }],
        poses: [{ turns: Float32Array.from(spin), shifts: Float32Array.from(spin) }],
      },
      back = read(await unpack(pack(write(shape)).buffer as ArrayBuffer))
    expect(back.count).toBe(count)
    expect(back.near).toBe(near.length)
    /** 三角形を、番号によらない書き方にして並べる。 */
    const list = (faces: ArrayLike<number>, corner: (v: number) => (number | string)[]) =>
      Array.from({ length: faces.length / 3 }, (_, f) => {
        const c = [0, 1, 2].map((k) => corner(faces[f * 3 + k]).join()),
          k = c.indexOf([...c].sort()[0])
        return [...c.slice(k), ...c.slice(0, k)].join(' ')
      }).sort()
    const wanted = (v: number) => [
        ...[0, 1, 2].map((k) => (shape.origin[k] + shape.step * points[v * 5 + k]).toFixed(4)),
        ...[3, 4].map((k) => (points[v * 5 + k] / UV_STEPS).toFixed(4)),
        ...shape.joints.subarray(v * 4, v * 4 + 4),
        ...shape.shares.subarray(v * 4, v * 4 + 4),
      ],
      found = (v: number) => [
        ...[...back.position.subarray(v * 3, v * 3 + 3), ...back.uv.subarray(v * 2, v * 2 + 2)].map((x) => x.toFixed(4)),
        ...back.joints.subarray(v * 4, v * 4 + 4),
        ...back.shares.subarray(v * 4, v * 4 + 4),
      ]
    expect(list(back.index.subarray(0, back.near), found)).toEqual(list(near, wanted))
    expect(list(back.index.subarray(back.near), found)).toEqual(list(far, wanted))
    for (let f = 0; f < 4; f++) {
      const q = back.poses[0].turns[0].subarray(f * 4, f * 4 + 4)
      for (let k = 0; k < 3; k++) {
        expect(q[k]).toBeCloseTo(spin[f * 3 + k], 3)
        expect(back.poses[0].shifts[0][f * 3 + k]).toBeCloseTo(spin[f * 3 + k], 3)
      }
      expect(Math.hypot(...q)).toBeCloseTo(1, 5)
    }
  })

  it('配る形は、三角形の数も、絵の座標も、骨に付く割合も正しい', () => {
    expect(model.near / 3).toBeGreaterThan(12000)
    expect((model.index.length - model.near) / 3).toBeLessThan(4000)
    expect(model.index.reduce((a, b) => Math.max(a, b))).toBe(model.count - 1)
    expect(model.uv.every((v) => v >= 0 && v <= 1)).toBe(true)
    expect(model.joints.every((b) => b < model.bones.length)).toBe(true)
    for (let i = 0; i < model.shares.length; i += 4)
      expect(model.shares[i] + model.shares[i + 1] + model.shares[i + 2] + model.shares[i + 3]).toBe(255)
    for (const [i, { parent }] of model.bones.entries()) expect(parent).toBeLessThan(i)
  })

  it('体・目・ひげの面が、どれも外を向く', () => {
    const at = new Vector3(),
      n = new Vector3(),
      middle = new Vector3(...model.eye.at)
    const g = eyes(model),
      p = g.getAttribute('position'),
      index = g.getIndex()!
    for (let f = 0; f < index.count; f += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => new Vector3().fromBufferAttribute(p, index.getX(f + k)))
      at.copy(a)
      n.crossVectors(b.sub(a), c.clone().sub(a))
      if (n.length() < 1e-12) continue
      expect(at.sub(middle.clone().setX(Math.sign(at.x) * middle.x)).dot(n)).toBeGreaterThan(0)
    }
    // 閉じていない所があっても、体の体積は正になる
    const { position, index: tri, near } = model
    let volume = 0
    for (let f = 0; f < near; f += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => new Vector3().fromArray(position, tri[f + k] * 3))
      volume += a.dot(b.cross(c)) / 6
    }
    expect(volume).toBeGreaterThan(0.002)
    expect(volume).toBeLessThan(0.01)
    expect(body(model).getAttribute('normal').count).toBe(model.count)
    expect(whiskers(model).getAttribute('position').count).toBe(model.whiskers.length * 10)
  })

  it('町のどの猫にも、毛色の絵と目の色がある', () => {
    for (const { coat } of new Neighbors(town).cats) {
      expect(LOOKS[coat]).toBeTruthy()
      expect(existsSync(open(`tex/cat-${coat}_c.avif`)), coat).toBe(true)
    }
  })
})

describe('町の猫の動き', () => {
  /** その動きの、始めから u（0〜1）の所の、骨の位置。 */
  const spots = (name: string, u: number) => {
    const { root, bones, mixer } = rig(),
      clip = clips.get(name as never)!,
      action = mixer.clipAction(clip).play()
    action.time = clip.duration * u * 0.99999
    mixer.update(0)
    root.updateMatrixWorld(true)
    return bones.map((b) => new Vector3().setFromMatrixPosition(b.matrixWorld))
  }
  const apart = (a: Vector3[], b: Vector3[]) => Math.max(...a.map((p, i) => p.distanceTo(b[i])))

  it('繰り返す動きは、終わりと始めがつながっている。座る・立つも、座った姿勢につながる', () => {
    expect([...clips.keys()].sort()).toEqual([
      'Climb',
      'Haul',
      'Idle',
      'Leap',
      'Loaf',
      'Rise',
      'Run',
      'Sit',
      'SitDown',
      'Sprint',
      'Trot',
      'Walk',
    ])
    for (const name of clips.keys()) if (!ONCE.has(name)) expect(apart(spots(name, 0), spots(name, 1)), name).toBeLessThan(0.004)
    // 尾の先までの差。続けて再生するときは、短い間だけ混ぜる
    expect(apart(spots('SitDown', 1), spots('Sit', 0))).toBeLessThan(0.02)
    expect(apart(spots('Rise', 0), spots('Sit', 0))).toBeLessThan(0.02)
  })

  it('歩く・走る動きでは、着いた足が体の速さと同じ速さで後ろへ動く', () => {
    for (const [name, pace] of Object.entries(PACE)) {
      const clip = clips.get(name as never)!,
        { root, bones, mixer } = rig(),
        action = mixer.clipAction(clip).play(),
        toe = bones[model.bones.findIndex((b) => b.name === 'finger_02_l')],
        dt = 1 / 240,
        slips: number[] = []
      let last: Vector3 | undefined
      for (let t = 0; t < clip.duration - dt; t += dt) {
        action.time = t
        mixer.update(0)
        root.updateMatrixWorld(true)
        const p = new Vector3().setFromMatrixPosition(toe.matrixWorld)
        // 足が低い所にあって、前後の動きに比べて、ほとんど上下しない間
        if (last && p.y < 0.02 && Math.abs(p.y - last.y) < 0.15 * Math.abs(p.z - last.z)) slips.push((last.z - p.z) / dt)
        last = p
      }
      slips.sort((a, b) => a - b)
      expect(slips.length, name).toBeGreaterThan(3)
      expect(slips[slips.length >> 1] / pace!, name).toBeGreaterThan(name === 'Walk' ? 0.9 : 0.8)
      expect(slips[slips.length >> 1] / pace!, name).toBeLessThan(name === 'Walk' ? 1.1 : 1.2)
    }
  })

  it('地面に足が着き、跳ぶときだけ足を浮かせる', () => {
    const { root, bones, mixer } = rig(),
      v = new Vector3(),
      sum = new Vector3()
    for (const [name, clip] of clips) {
      // 縁や幹につかまる動きは、地面に着かない
      if (name === 'Haul' || name === 'Climb') continue
      mixer.stopAllAction()
      const action = mixer.clipAction(clip).play()
      for (let t = 0; t <= 8; t++) {
        action.time = (clip.duration * t) / 8.0001
        mixer.update(0)
        root.updateMatrixWorld(true)
        const fore = root.getObjectByName('finger_02_l')!.getWorldPosition(v).y,
          hind = root.getObjectByName('toe_02_l')!.getWorldPosition(v).y
        if (name === 'Leap' && t === 0) expect(fore - hind).toBeGreaterThan(0.08)
        if (name === 'Leap' && t === 8) expect(hind - fore).toBeGreaterThan(0.05)
        let low = Infinity,
          high = -Infinity
        for (let p = 0; p < model.count; p += 3) {
          sum.set(0, 0, 0)
          for (let k = 0; k < 4; k++) {
            const b = model.joints[p * 4 + k],
              [x, y, z] = model.bones[b].at
            v.set(model.position[p * 3] - x, model.position[p * 3 + 1] - y, model.position[p * 3 + 2] - z)
            sum.addScaledVector(v.applyMatrix4(bones[b].matrixWorld), model.shares[p * 4 + k] / 255)
          }
          low = Math.min(low, sum.y)
          high = Math.max(high, sum.y)
        }
        expect(low, `${name} ${t}`).toBeGreaterThan(-0.018)
        expect(low, `${name} ${t}`).toBeLessThan(name === 'Leap' ? 0.06 : name === 'Run' || name === 'Sprint' ? 0.045 : 0.012)
        expect(high, name).toBeGreaterThan(0.15)
        expect(high, name).toBeLessThan(0.55)
      }
    }
  })
})
