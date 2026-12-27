import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import type { N, Shading } from '../render/shading'
import { EYE, GILL, eyeHeight, type FishKind } from './fishshape'
import { solid } from './solid'
import { swarmNormal, swarmTurn } from './swarm'

const {
  Fn,
  abs,
  clamp,
  cos,
  dot,
  exp,
  faceDirection,
  float,
  floor,
  fract,
  fwidth,
  length,
  max,
  mix,
  normalGeometry,
  normalize,
  positionGeometry,
  select,
  sin,
  smoothstep,
  step,
  uv,
  varying,
  vec2,
  vec3,
} = TSL as unknown as Record<string, N>

/** 種類ごとの色（線形）。背、背の模様、横腹、腹、ひれ。 */
const COLORS: Record<FishKind, { back: Rgb; line: Rgb; side: Rgb; belly: Rgb; fin: Rgb }> = {
  aji: {
    back: [0.05, 0.13, 0.15],
    line: [0.012, 0.038, 0.052],
    side: [0.56, 0.61, 0.62],
    belly: [0.82, 0.83, 0.8],
    fin: [0.2, 0.21, 0.13],
  },
  tai: { back: [0.4, 0.075, 0.05], line: [0.27, 0.035, 0.03], side: [0.72, 0.33, 0.27], belly: [0.84, 0.7, 0.64], fin: [0.5, 0.14, 0.1] },
  dry: {
    back: [0.09, 0.085, 0.08],
    line: [0.05, 0.045, 0.04],
    side: [0.36, 0.32, 0.25],
    belly: [0.42, 0.34, 0.22],
    fin: [0.25, 0.19, 0.11],
  },
}
type Rgb = [number, number, number]

/** 魚の肌。口もとまで寄っても荒れないよう、模様はすべて計算で描く。place は、描く位置（今と 1 コマ前）。 */
export function fishSkin(S: Shading, kind: FishKind, place: { now: N; before: N }): THREE.Material {
  const col = COLORS[kind],
    dry = kind === 'dry',
    p = varying(positionGeometry),
    q = varying(uv()),
    lengthwise = varying(swarmTurn(vec3(1, 0, 0))),
    down = varying(swarmTurn(vec3(0, 0, 1))),
    face = varying(normalGeometry)
  // 模様の細かさが画素より細かくなったら、薄めて消す
  const seen = (size: number): N => smoothstep(size * 0.55, size * 0.2, fwidth(p.x).add(fwidth(p.z)))

  const look = Fn(() => {
    const at = q.x,
      c = q.y,
      wave = S.noise(vec2(p.x.mul(3.1), p.z.mul(4.3))).toVar(),
      fine = S.noise(vec2(p.x.mul(13), p.z.mul(17))).toVar(),
      behind = at.sub(GILL).toVar(),
      // ---- 地の色。背から横腹、腹へ
      edge = c.add(wave.x.sub(0.5).mul(0.34)).toVar(),
      back = smoothstep(0.02, -0.5, edge).toVar(),
      // 背の虫食い模様。むらの等高線をなぞる
      worm = abs(fract(S.noise(vec2(p.x.mul(1.9).add(p.z.mul(0.8)), p.z.mul(1.25).add(0.31))).y.mul(9)).sub(0.5)).mul(2),
      lines = smoothstep(0.62, 0.3, worm)
        .mul(smoothstep(-0.12, -0.36, edge))
        .mul(smoothstep(0.02, 0.06, behind.add(0.05)))
        .toVar(),
      out = mix(mix(vec3(...col.side), vec3(...col.belly), smoothstep(0.15, 0.62, edge)), vec3(...col.back), back).toVar(),
      metal = mix(float(0.86), float(0.42), back).toVar(),
      rough = mix(float(0.25), float(0.31), back).add(fine.x.sub(0.5).mul(0.12)).toVar(),
      tilt = vec2(0).toVar()
    out.assign(mix(out, vec3(...col.line), lines.mul(kind === 'tai' ? 0.35 : 0.8)))
    // 背と腹の境は、うっすら金色に光る
    if (kind === 'aji') out.assign(mix(out, vec3(0.6, 0.55, 0.3), exp(edge.add(0.02).mul(5).pow(2).negate()).mul(0.34)))

    // ---- うろこ。互い違いに並んだ、丸みのある菱形。1 枚ごとに、少しずつ傾きが違う
    const size = kind === 'tai' ? 0.019 : 0.0125,
      g = vec2(p.x.div(size), p.z.div(size * 0.78)),
      near = fract(g).sub(0.5).toVar(),
      next = fract(g.add(0.5)).sub(0.5).toVar(),
      first = dot(near, near).lessThan(dot(next, next)).toVar(),
      cell = select(first, near, next).toVar(),
      id = select(first, floor(g), floor(g.add(0.5)).add(0.37)),
      hash = fract(sin(dot(id, vec2(12.9898, 78.233))).mul(43758.5)).toVar(),
      rim = smoothstep(0.3, 0.5, length(cell)),
      scaly = smoothstep(0.004, 0.03, behind)
        .mul(seen(size))
        .mul(dry ? 0.25 : 1)
        .toVar()
    out.mulAssign(mix(float(1), hash.mul(0.12).add(0.95).sub(rim.mul(0.2)), scaly))
    tilt.addAssign(
      cell
        .mul(vec2(0.26, 0.2))
        .add(vec2(hash.sub(0.5), fract(hash.mul(7.3)).sub(0.5)).mul(0.13))
        .mul(scaly),
    )
    if (kind === 'tai')
      // 鯛の背には、青い点が散る
      out.assign(
        mix(
          out,
          vec3(0.1, 0.36, 0.62),
          step(0.955, hash)
            .mul(smoothstep(0.26, 0.1, length(cell)))
            .mul(smoothstep(0.45, 0, edge))
            .mul(scaly),
        ),
      )

    // ---- 側線。前は弓なりの細い線、後ろは、かたいうろこ（ぜいご）が並ぶ
    const lateral = float(-0.03)
        .mul(smoothstep(0.56, 0.3, p.x))
        .sub(0.003),
      off = p.z.sub(lateral).toVar()
    out.mulAssign(float(1).sub(smoothstep(0.0022, 0.0008, abs(off)).mul(step(0.01, behind)).mul(step(p.x, 0.9)).mul(0.3).mul(seen(0.004))))
    if (kind === 'aji') {
      const plate = fract(p.x.mul(64)),
        on = smoothstep(0.0095, 0.0065, abs(off).add(plate.mul(0.0035)))
          .mul(smoothstep(0.46, 0.56, p.x))
          .mul(smoothstep(0.885, 0.86, p.x))
          .toVar()
      out.assign(mix(out, vec3(0.6, 0.61, 0.54).mul(plate.mul(0.5).add(0.62)), on.mul(0.75)))
      tilt.addAssign(vec2(plate.sub(0.4).mul(0.5), off.mul(70)).mul(on))
    }

    // ---- 頭。うろこがなく、なめらかに光る。えらぶたは、縁が浮いて、後ろに影が落ちる
    const head = smoothstep(0.004, -0.006, behind).toVar(),
      cheek = smoothstep(-0.55, -0.1, c).mul(head)
    out.assign(mix(out, mix(vec3(...col.side), vec3(...col.belly), 0.45).mul(wave.y.mul(0.22).add(0.86)), cheek.mul(0.6)))
    const flap = smoothstep(-0.86, -0.6, c)
      .mul(smoothstep(0.98, 0.8, c))
      .toVar()
    // 縁の手前は、丸く落ちていく
    tilt.x.addAssign(smoothstep(-0.014, -0.001, behind).mul(step(behind, 0)).mul(0.75).mul(flap))
    out.mulAssign(
      mix(
        vec3(1),
        vec3(0.2, 0.13, 0.12),
        smoothstep(-0.0012, 0.0012, behind)
          .mul(exp(max(behind, 0).div(-0.0085)))
          .mul(flap)
          .mul(0.92),
      ),
    )
    // えらぶたの手前にある、もう 1 枚の骨のふち
    const inner = at.sub(0.172).add(c.mul(c).mul(0.02)),
      groove = exp(inner.div(0.0026).pow(2).negate())
        .mul(flap)
        .mul(smoothstep(-0.35, -0.1, c))
    out.mulAssign(float(1).sub(groove.mul(0.42)))
    tilt.x.addAssign(
      clamp(inner.div(0.004), -1, 1)
        .mul(exp(inner.div(0.006).pow(2).negate()))
        .mul(-0.42)
        .mul(flap),
    )
    // えらぶたの上の黒い点
    if (kind === 'aji') out.mulAssign(float(1).sub(smoothstep(0.013, 0.007, length(vec2(p.x.sub(0.236), p.z.add(0.045)))).mul(0.82)))
    // 口の切れ目
    const lip = p.z.sub(p.x.mul(0.34)).sub(0.002),
      mouth = smoothstep(0.0024, 0.0006, abs(lip)).mul(smoothstep(0.062, 0.052, p.x))
    out.mulAssign(float(1).sub(mouth.mul(0.85)))
    tilt.y.addAssign(
      clamp(lip.div(0.004), -1, 1)
        .mul(smoothstep(0.01, 0.002, abs(lip)))
        .mul(smoothstep(0.07, 0.05, p.x))
        .mul(0.5),
    )

    // ---- 目。銀のふちと、濡れた大きな黒目。目のまわりは、少しくぼむ
    const e = vec2(p.x.sub(EYE.at), p.z.add(eyeHeight(kind)))
        .div(EYE.r)
        .toVar(),
      far = length(e).toVar(),
      onEye = smoothstep(1.02, 0.97, far).toVar(),
      iris = mix(vec3(0.78, 0.74, 0.58), vec3(0.3, 0.27, 0.2), smoothstep(0.76, 1, far).add(fine.y.mul(0.35)))
    out.mulAssign(float(1).sub(exp(far.sub(1.04).max(0).mul(-9)).mul(float(1).sub(onEye)).mul(0.55)))
    out.assign(mix(out, mix(iris, vec3(dry ? 0.16 : 0.0035), smoothstep(0.8, 0.73, far)), onEye))
    metal.assign(mix(metal, smoothstep(0.73, 0.8, far).mul(0.7), onEye))
    rough.assign(mix(rough, float(dry ? 0.6 : 0.055), onEye))
    // 玉の形を持たない、遠くの粗い体でも、ふくらんで見せる
    tilt.assign(mix(tilt, e.mul(q.x.greaterThan(3.5).select(0, 0.7)), onEye))

    // ---- ひれ。付け根から先へ、筋が走る
    const fin = step(1.5, q.x).mul(step(q.x, 3.5)).toVar(),
      ray = sin(q.y.mul(Math.PI * 2))
        .mul(0.5)
        .add(0.5),
      web = mix(vec3(...col.fin), vec3(...col.side), 0.25)
        .mul(ray.mul(0.45).add(0.58))
        .mul(mix(float(1.1), float(0.62), q.x.sub(2)))
    out.assign(mix(out, web, fin))
    metal.assign(mix(metal, 0.12, fin))
    rough.assign(mix(rough, 0.36, fin))
    tilt.assign(mix(tilt, vec2(cos(q.y.mul(Math.PI * 2)).mul(0.22), 0), fin))
    if (dry) {
      // 乾いて、しわが寄る
      tilt.addAssign(fine.xy.sub(0.5).mul(0.9))
      metal.mulAssign(0.45)
      rough.assign(max(rough, 0.46))
    }

    const n = normalize(swarmNormal)
        .mul(select(q.x.greaterThan(1.5), faceDirection, 1))
        .toVar(),
      // 背と腹の丸みの上では、傾きを弱める
      flat = abs(face.y).mul(0.8).add(0.2),
      lean = normalize(n.add(lengthwise.normalize().mul(tilt.x).mul(flat)).add(down.normalize().mul(tilt.y).mul(flat)))
    return S.shade({ albedo: out, rough: clamp(rough, 0.05, 1), metal, normal: lean, geo: n })
  })
  const m = solid(`fish_${kind}`, look())
  m.positionNode = S.place(place.now, place.before)
  return m
}
