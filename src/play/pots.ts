import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import type { Relief } from '../render/assets'
import type { N, Shading } from '../render/shading'
import { hollow, type Ring } from './pottery'
import type { Paint } from './wreck'

const { atan, float, mix, normalize, sin, smoothstep, texture, vec2, vec3 } = TSL as unknown as Record<string, N>
type Color = [number, number, number]

/** 町に置いてある焼き物の鉢 1 種類。長さは m、質量は土と植物を含めた kg。 */
export interface PotKind {
  /** 鉢の軸の、素材の原点からのずれ（x, z）。 */
  axis: [number, number]
  /** 底の縁から口までの、外側の [半径, 高さ]。 */
  line: [number, number][]
  thick: number
  mass: number
  /** 土の面の高さ。空の鉢は 0。 */
  soil: number
  /** これより上にあり、軸から near より内側の面が、植物（鉢から離れて倒れる部分）。 */
  plant: { above: number; near: number }
  /** 割れにくさ。花瓶が 1。 */
  tough: number
  /** 猫が走り込むと、ぶつかる前に避けずに突っ込める大きさか。大きな鉢では止まる。 */
  small: boolean
  outside: Color
  /** 割れ口の、中の土の色。 */
  inside: Color
  /** 白い釉薬の鉢か（いいえなら素焼き）。 */
  glazed?: boolean
  pieces: number
}

/** 寸法と色は、素材の形と絵から測ったもの。 */
export const POTS: Record<string, PotKind> = {
  // 素焼きの鉢
  claypot: {
    axis: [0, 0],
    line: [
      [0.079, 0],
      [0.083, 0.02],
      [0.088, 0.05],
      [0.094, 0.085],
      [0.1, 0.115],
      [0.108, 0.145],
      [0.116, 0.172],
      [0.124, 0.19],
      [0.133, 0.2],
      [0.135, 0.212],
      [0.131, 0.222],
    ],
    thick: 0.009,
    mass: 2.2,
    soil: 0.17,
    plant: { above: 9, near: 0 },
    tough: 1.5,
    small: true,
    outside: [0.3, 0.12, 0.062],
    inside: [0.44, 0.19, 0.1],
    pieces: 17,
  },
  // 脚の付いた大きな鉢に、背の高い木
  potplant_a: {
    axis: [0.0455, 0.0475],
    line: [
      [0.19, 0],
      [0.187, 0.02],
      [0.15, 0.045],
      [0.095, 0.07],
      [0.08, 0.09],
      [0.105, 0.115],
      [0.128, 0.15],
      [0.148, 0.195],
      [0.162, 0.26],
      [0.172, 0.32],
      [0.19, 0.375],
      [0.2, 0.41],
      [0.212, 0.45],
      [0.226, 0.49],
      [0.234, 0.52],
      [0.232, 0.545],
    ],
    thick: 0.013,
    mass: 15,
    soil: 0.49,
    plant: { above: 0.55, near: 0.12 },
    tough: 1.4,
    small: false,
    outside: [0.225, 0.086, 0.04],
    inside: [0.4, 0.17, 0.09],
    pieces: 23,
  },
  // 胴の丸い大きな鉢に、葉の大きな草
  potplant_b: {
    axis: [0.046, 0.0915],
    line: [
      [0.127, 0],
      [0.135, 0.02],
      [0.16, 0.048],
      [0.186, 0.08],
      [0.21, 0.12],
      [0.228, 0.155],
      [0.237, 0.2],
      [0.236, 0.235],
      [0.224, 0.264],
      [0.208, 0.288],
      [0.214, 0.3],
      [0.232, 0.315],
      [0.231, 0.336],
    ],
    thick: 0.012,
    mass: 13,
    soil: 0.3,
    plant: { above: 0.34, near: 0.12 },
    tough: 1.55,
    small: false,
    outside: [0.25, 0.093, 0.042],
    inside: [0.42, 0.18, 0.095],
    pieces: 21,
  },
  // 白い釉薬の小さな鉢に、多肉植物
  potplant_c: {
    axis: [0, -0.0085],
    line: [
      [0.057, 0],
      [0.061, 0.012],
      [0.065, 0.035],
      [0.07, 0.07],
      [0.075, 0.105],
      [0.079, 0.122],
      [0.083, 0.13],
      [0.084, 0.147],
      [0.081, 0.155],
    ],
    thick: 0.0055,
    mass: 1.15,
    soil: 0.138,
    plant: { above: 0.16, near: 0.055 },
    tough: 1.8,
    small: true,
    outside: [0.52, 0.47, 0.41],
    inside: [0.56, 0.49, 0.4],
    glazed: true,
    pieces: 15,
  },
}

export const ringsOf = (k: PotKind): Ring[] => hollow(k.line, k.thick)

/** 鉢の破片と、こぼれた土の質感。 */
export const earthen =
  (S: Shading, k: PotKind, ground: { color: THREE.Texture; relief: Relief }): Paint =>
  (seat, n, { inside, broken, soil }) => {
    const turn = atan(seat.z, seat.x),
      r = k.line[k.line.length - 1][0],
      at = vec2(turn.mul(r), seat.y),
      cloud = S.noise(at.mul(2.1)),
      grit = S.noise(at.mul(17)),
      top = k.line[k.line.length - 1][1] / 2,
      // 素焼きは、裾に水あかの白い筋、日の当たる側に薄い苔
      lime = smoothstep(0.1, -top, seat.y)
        .mul(smoothstep(0.45, 0.8, cloud.x))
        .mul(k.glazed ? 0 : 0.4),
      skin = mix(
        vec3(...k.outside)
          .mul(cloud.y.mul(k.glazed ? 0.1 : 0.45).add(k.glazed ? 0.95 : 0.78))
          .mul(grit.x.mul(0.16).add(0.92)),
        vec3(0.42, 0.36, 0.3),
        lime,
      ),
      // 内側は、土でよごれている
      within = mix(
        skin.mul(0.72),
        vec3(0.05, 0.036, 0.026),
        smoothstep(k.soil - top + 0.02, k.soil - top - 0.02, seat.y).mul(grit.y.mul(0.5).add(0.4)),
      ),
      fresh = vec3(...k.inside).mul(grit.z.mul(0.34).add(0.82)),
      dirt = texture(ground.color, seat.xz.mul(0.7)).bias(-0.4),
      lump = S.relief(ground.relief, seat.xz.mul(0.7), -0.3)
    return {
      albedo: mix(mix(mix(skin, within, inside), fresh, broken), dirt.rgb.mul(vec3(0.4, 0.34, 0.29)), soil),
      rough: mix(mix(float(k.glazed ? 0.3 : 0.82), float(0.92), broken), float(0.96), soil),
      normal: normalize(
        n
          .add(vec3(0, sin(seat.y.mul(420)).mul(0.02), 0).mul(float(1).sub(broken).sub(soil)))
          .add(vec3(lump.x.sub(0.5), 0, lump.y.sub(0.5)).mul(soil.mul(1.5)))
          .add(grit.xyz.sub(0.5).mul(float(0.16).mul(float(1).sub(soil)))),
      ),
      ao: mix(mix(float(1), float(0.7), inside), lump.z.mul(0.6).add(0.4), soil),
    }
  }
