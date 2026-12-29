import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import { describe, expect, it } from 'vitest'
import { COATS } from '../src/cat/coats'
import type { Pelt } from '../src/cat/fur'
import { Cat } from '../src/core/cat'
import { Rng } from '../src/core/rng'
import { Drip } from '../src/play/drip'
import { Feet } from '../src/play/feet'
import { Paws } from '../src/render/paws'
import type { N, Shading } from '../src/render/shading'
import { idle, quad, stageOf } from './fixtures'

const DT = 1 / 60
const T = TSL as unknown as Record<string, N>
/** 描かずに、足の動きだけを計算するための、中身のない光と毛皮。 */
const dark = () => {
  const vec = () => T.vec3(0, 0, 0),
    list = () => Array.from({ length: 40 }, () => new THREE.Vector4())
  return {
    capsuleA: list(),
    capsuleB: list(),
    cat: { begin() {}, rod() {} },
    catPos: { value: new THREE.Vector3() },
    time: T.uniform(0),
    shade: vec,
    shadeHair: vec,
    probe: vec,
    place: (x: N) => x,
    offset: (x: N) => x,
    sunVisible: () => T.float(1),
  } as unknown as Shading
}
const bare = (side: number) =>
  ({
    side,
    skin: {
      pos: new Float32Array(9),
      nor: new Float32Array(9),
      wei: new Float32Array(12),
      ext: new Float32Array(6),
      idx: new Uint32Array([0, 1, 2]),
    },
    fur: {
      path: new Float32Array(12),
      normal: new Int8Array(4),
      weight: new Uint8Array(4),
      misc: new Float32Array(3),
      angle: new Float32Array(1),
    },
  }) as unknown as Pelt

/** 濡れた足で、平らな床に立つ猫。main.ts と同じ順に、体、前足、しぐさを進める。 */
function wetCat() {
  const cat = new Cat(stageOf(quad(-40, 40, 0, -40, 40)), { x0: -40, x1: 40, z0: -40, z1: 40 })
  cat.place(0, 0.1, 0, 0)
  const paws = new Paws(dark(), cat, [bare(-1), bare(1), bare(-1)], COATS[0]),
    legs = (paws as unknown as { legs: { wrist: THREE.Vector3 }[] }).legs,
    camera = new THREE.PerspectiveCamera(74, 1.6, 0.02, 100),
    drip = new Drip(),
    feet = new Feet(),
    keys = { ...idle },
    /** 宙に浮いた足の下に付いた跡の数。 */
    stray = { n: 0 }
  let t = 0
  feet.step('water')
  paws.flick = drip
  paws.onLift = (at) => {
    feet.step('hard')
    if (
      legs.some((l) => l.wrist.y > 0.1 && Math.hypot(l.wrist.x - at.x, l.wrist.z - at.z) < 0.2) &&
      drip.leg >= 0 &&
      legs[drip.leg].wrist.y > 0.1
    )
      if (at.x > 0 === (drip.leg === 1)) stray.n++
  }
  const step = (sec: number, each?: () => void) => {
    for (let s = 0; s < sec - 1e-9; s += DT) {
      cat.step(DT / 2, keys)
      cat.step(DT / 2, keys)
      paws.update(DT, cat.pos.clone(), camera, (t += DT), 0)
      if (drip.update(DT, feet.wet, cat.mode === 'ground' && cat.speed < 0.08) === 'done') feet.shake()
      each?.()
    }
  }
  return { cat, paws, legs, drip, feet, keys, step, stray }
}

describe('濡れた前足を振っている間', () => {
  it('はたくと、振るのをやめて、ふだんどおりに足を伸ばす。両足が浮くこともない', () => {
    for (const wait of [0.5, 0.9, 1.4, 1.9, 2.3, 3.2]) {
      const { cat, paws, legs, drip, step } = wetCat()
      step(wait)
      paws.raise()
      drip.stop()
      step(DT * 5)
      paws.strike(cat.look(new THREE.Vector3()))
      let reach = 0,
        both = 0
      step(0.5, () => {
        reach = Math.max(reach, ...legs.map((l) => cat.pos.z - l.wrist.z))
        if (legs.every((l) => l.wrist.y > 0.1)) both++
      })
      expect(reach, `${wait} 秒`).toBeGreaterThan(0.3)
      expect(both, `${wait} 秒`).toBe(0)
      expect(drip.leg, `${wait} 秒`).toBe(-1)
    }
  })

  it('歩き出しても、浮いた足の下に足あとが付かない', () => {
    const r = new Rng(7)
    let raised = 0,
      stray = 0
    for (let i = 0; i < 60; i++) {
      const c = wetCat()
      c.cat.gait = r.next()
      c.step(1 + r.next())
      if (c.drip.up > 0.9) raised++
      c.keys.y = 1
      c.step(0.3)
      stray += c.stray.n
      expect(c.drip.leg).toBe(-1)
    }
    expect(raised).toBeGreaterThan(30)
    expect(stray).toBe(0)
  })
})
