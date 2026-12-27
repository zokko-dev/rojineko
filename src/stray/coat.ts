/**
 * 町の猫の毛色。配る絵は、短毛がキジ白、長毛がブラウンの 1 枚ずつだけで、ほかの色は、描くときに画素の色を塗り替えて作る。
 * 毛の明るさをもとに色だけを替えるので、縞も毛並みも残る。目のまわり、鼻と耳の内側、白い毛は、元の色のまま。いちばん暗い所は塗らずに残し、
 * 灰色の毛色のときだけ、色みを抜く。
 */
import { Vector4 } from 'three'
import * as TSL from 'three/tsl'
import type { N } from '../render/shading'

const { Fn, abs, clamp, cos, dot, float, length, max, mix, positionGeometry, pow, select, sin, step, uniform, vec3 } =
  TSL as unknown as Record<string, N>

/**
 * 塗り替え方。元の明るさ × slope + plus が新しい色（0〜255）。slope の w は塗り替えるかで、しない時は -1、
 * する時は、色を変えない目のまわりの広さ。plus の w は三毛のぶちを付けるかで、する時は 1、しない時は -1。
 * しない時を 0 にしない。three.js は、全部が 0 の組を GPU に送らないことがあり、そのときは、ほかの猫の値で描かれてしまう。
 */
interface Coat {
  slope: Vector4
  plus: Vector4
  /** 色を変えない目のまわり。両目の間の半分・高さ・奥行きと、両目の真ん中の x（mm）。 */
  eye: Vector4
}
type RGB = [number, number, number]
const ROUND = new Vector4(33, 364, 291, 0),
  SLIM = new Vector4(25, 352, 272, 0),
  FLUFFY = new Vector4(18.6, 350.4, 234, 4.4)
const dye = (slope: RGB, plus: RGB, eye: Vector4, patches = -1, room = 1): Coat => ({
    slope: new Vector4(...slope, room),
    plus: new Vector4(...plus, patches),
    eye,
  }),
  own: Coat = { slope: new Vector4(1, 1, 1, -1), plus: new Vector4(0, 0, 0, -1), eye: SLIM }
const COATS: Record<string, Coat> = {
  Tabby: own,
  Ginger: dye([0.91, 0.86, 0.62], [83, 19, 3], SLIM),
  Mackerel: dye([0.96, 1.01, 1.065], [0, 0, 0], SLIM),
  Brown: own,
  Smoke: dye([0.51, 0.525, 0.56], [3, 4, 8], FLUFFY, -1, 0.45),
  Silver: dye([0.94, 0.97, 1], [32, 34, 33], FLUFFY, -1, 0.45),
  Blue: dye([0.82, 0.86, 0.91], [27, 30, 34], ROUND),
  Cream: dye([0.66, 0.73, 0.67], [124, 71, 42], ROUND),
  // 三毛の、黒い毛。茶と白は下の BROWN と WHITE
  Calico: dye([0.4, 0.41, 0.44], [5, 5, 8], ROUND, 1),
}
const BROWN = { slope: [0.88, 0.82, 0.57], plus: [89, 28, 5] },
  WHITE = { slope: [0.32, 0.32, 0.32], plus: [183, 178, 174] }

export const coatOf = (name: string): Coat => {
  const c = COATS[name]
  if (!c) throw new RangeError(`毛色がありません ${name}`)
  return c
}

const ramp = (a: number, b: number, x: N): N => clamp(x.sub(a).div(b - a), 0, 1),
  toSrgb = (c: N): N =>
    select(
      c.lessThan(0.0031308),
      c.mul(12.92),
      pow(c, vec3(1 / 2.4))
        .mul(1.055)
        .sub(0.055),
    ),
  toLinear = (c: N): N => select(c.lessThan(0.04045), c.div(12.92), pow(c.add(0.055).div(1.055), vec3(2.4)))

/** 絵の色 photo（線形）を、その猫の毛色に塗り替える。毛色は、描く物の userData.coat から読む。 */
export function coat(photo: N): N {
  const of = (key: keyof Coat): N =>
      uniform(new Vector4()).onObjectUpdate(({ object }: { object: { userData: { coat: Coat } } }) => object.userData.coat[key]),
    slope = of('slope'),
    plus = of('plus'),
    eye = of('eye')
  return Fn(() => {
    const p = positionGeometry.mul(1000).toVar(),
      { x, y, z } = p,
      c = toSrgb(photo).mul(255).toVar(),
      l = dot(c, vec3(0.26, 0.61, 0.13)).toVar()
    // 目のまわりと、鼻や耳の内側の肌
    const eyes = ramp(
        1.15,
        0.6,
        length(
          vec3(abs(x.sub(eye.w)), y, z)
            .sub(eye.xyz)
            .div(vec3(slope.w.mul(20), slope.w.mul(14), 25)),
        ),
      ),
      skin = ramp(9, 29, c.r.sub(c.g))
        .mul(ramp(24, 6, c.g.sub(c.b)))
        .mul(ramp(200, 250, z))
    // 三毛のぶち。位置から決まる
    const blot = sin(x.mul(0.036).add(z.mul(0.021)))
        .add(sin(y.mul(0.05).sub(z.mul(0.031))).mul(0.86))
        .sub(cos(z.mul(0.046).add(y.mul(0.024)).add(x.mul(0.042))).mul(0.52))
        .add(cos(x.mul(0.12).add(y.mul(0.08)).add(z.mul(0.06))).mul(0.17)),
      brown = ramp(-0.15, 0.16, blot.add(l.sub(120).mul(0.0016))).mul(max(plus.w, 0)),
      white = ramp(
        0.92,
        1.25,
        sin(z.mul(0.036).sub(y.mul(0.027)))
          .add(sin(x.mul(0.044).add(y.mul(0.042))).mul(0.56))
          .add(cos(y.mul(0.21).add(z.mul(0.14))).mul(0.12)),
      ).mul(max(plus.w, 0)),
      tone = (d: { slope: number[]; plus: number[] }) => l.mul(vec3(...d.slope)).add(vec3(...d.plus)),
      fur = mix(mix(l.mul(slope.xyz).add(plus.xyz), tone(BROWN), brown), tone(WHITE), white),
      dyed = step(0, slope.w),
      // 灰色の毛では、塗り残す暗い所も灰色にする。元の毛の茶色が残ると、縞や耳の先だけが赤く浮く。暗い茶色を、肌とも見分ける
      gray = step(fur.x, fur.z).mul(dyed),
      deep = ramp(37, 5, l),
      flesh = skin.mul(mix(1, ramp(30, 70, l), gray)),
      amount = deep
        .oneMinus()
        .mul(ramp(244, 183, l))
        .mul(max(eyes, flesh).oneMinus())
        .mul(dyed)
    return toLinear(clamp(mix(mix(c, vec3(l), deep.mul(gray)), fur, amount).div(255), float(0), float(1)))
  })()
}
