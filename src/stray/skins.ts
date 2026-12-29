/**
 * 猫の材質。町の日陰・照り返し・露出を、動く猫にも使う。材質は 1 つずつで、毛色と目の色は猫ごとに変わる。
 * own は、後ろから見た自分の猫。自分の体から作った影の地図を読むと、体じゅうが影になるので、読まない。カメラが近づきすぎたときは、早めに透かす。
 */
import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import type { N, Shading } from '../render/shading'
import { solid } from '../play/solid'
import { LOOKS, type Coat } from './looks'

const {
  Fn,
  attribute,
  cameraPosition,
  cameraProjectionMatrix,
  clamp,
  cross,
  float,
  fwidth,
  length,
  max,
  mix,
  modelWorldMatrixInverse,
  normalLocal,
  normalWorld,
  normalize,
  positionLocal,
  positionWorld,
  screenSize,
  smoothstep,
  texture,
  uniform,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} = TSL as unknown as Record<string, N>

/** 猫ごとの見た目。描く物の userData.look に入れる。 */
export interface Look {
  coat: THREE.Texture
  iris: THREE.Vector3[]
  /** ひげの明るさ。 */
  whisker: number
}
export const lookOf = (name: Coat, coat: THREE.Texture): Look => ({
  coat,
  iris: LOOKS[name].iris.map((c) => new THREE.Vector3(...c)),
  whisker: LOOKS[name].whisker,
})
/** 影の計算に使う、自分の体の数。undefined なら、ふつうの物と同じ。 */
const caps = (own: boolean) => (own ? 0 : undefined)
/** 近づきすぎた所を透かす。 */
const fade = (S: Shading, alpha: N, own: boolean): N => S.fadeNear(alpha, ...((own ? [0.24, 0.46] : [0.055, 0.16]) as [number, number]))
const of = ({ object }: { object: { userData: { look: Look } } }) => object.userData.look

/** 体。毛色の絵に、みんなで使う細かい毛筋を重ねる。blank は、描く前に入れておく絵で、どの毛色でもよい。 */
export function fur(S: Shading, grain: THREE.Texture, blank: THREE.Texture, own: boolean): THREE.Material {
  const color = Fn(() => {
      const photo = texture(blank).onObjectUpdate((o: Parameters<typeof of>[0]) => of(o).coat),
        albedo = photo.rgb.mul(texture(grain, uv()).x.mul(2)).toVar(),
        n = normalWorld.normalize()
      return S.shade({ albedo, rough: float(0.85), normal: n, geo: n, bias: 1.2, translucency: albedo.mul(0.06), own, caps: caps(own) })
    })(),
    m = solid('neighbor', vec4(color, fade(S, float(1), own)))
  m.alphaTest = 0.5
  m.side = THREE.FrontSide
  return m
}

/** 目。黒目は大きく丸い。虹彩の筋は、中心からの向きで決まるむらを引き延ばした物。 */
export function eye(S: Shading, limbus: number, own: boolean): THREE.Material {
  const at = varying(attribute('look', 'vec3')),
    iris = [0, 1, 2].map((i) => uniform(new THREE.Vector3()).onObjectUpdate((o: Parameters<typeof of>[0]) => of(o).iris[i])),
    color = Fn(() => {
      const e = at.xy.div(limbus).toVar(),
        r = length(e).toVar(),
        n = normalWorld.normalize(),
        // 黒目のふち。わずかに縦長の丸
        inside = length(e.div(vec2(0.62, 0.7))).toVar(),
        soft = clamp(fwidth(inside), 0.02, 0.5),
        k = clamp(r.sub(0.64).div(0.36), 0, 1),
        ray = e.div(max(r, 1e-3)),
        fiber = S.noise(ray.mul(0.9).add(r.mul(0.11)))
          .x.mul(0.7)
          .add(S.noise(ray.mul(2.3).sub(r.mul(0.2))).x.mul(0.3))
      const c = mix(mix(iris[0], iris[1], smoothstep(0, 0.45, k)), iris[2], smoothstep(0.55, 1, k))
        .mul(fiber.mul(1.1).add(0.45))
        .toVar()
      c.mulAssign(smoothstep(1.02, 0.8, r).mul(0.9).add(0.1))
      // ふちの外は、わずかに見える白目
      c.assign(mix(c, vec3(0.16, 0.11, 0.09), smoothstep(0.98, 1.06, r)))
      c.assign(mix(vec3(0.0015), c, smoothstep(float(1).sub(soft), float(1).add(soft), inside)))
      // 上まぶたと毛の落とす影
      const lid = smoothstep(limbus * 0.95, limbus * 0.1, at.y)
        .mul(0.72)
        .add(0.28)
      return S.shade({ albedo: c.mul(lid), rough: float(0.09), normal: n, geo: n, bias: 2.5, reflect: lid.mul(1.4), own, caps: caps(own) })
    })(),
    m = solid('neighbor eye', vec4(color, fade(S, float(1), own)))
  m.alphaTest = 0.5
  m.side = THREE.FrontSide
  return m
}

/** ひげの根もとの太さ（m）。 */
const WHISKER = 0.00017
/** ひげ。画素より細い所は 1 画素弱に太らせて、そのぶん薄く塗る。 */
export function whisker(S: Shading, own: boolean): THREE.Material {
  const m = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, transparent: true, depthWrite: false }),
    edge = attribute('edge', 'vec2'),
    to = modelWorldMatrixInverse.mul(vec4(cameraPosition, 1)).xyz.sub(positionLocal),
    pixel = length(to).mul(2).div(cameraProjectionMatrix.element(1).y.mul(screenSize.y)),
    thin = float(WHISKER).mul(edge.y.mul(0.8).oneMinus()),
    wide = max(thin, pixel.mul(0.7)),
    p = positionWorld,
    shine = uniform(0).onObjectUpdate((o: Parameters<typeof of>[0]) => of(o).whisker)
  m.name = 'neighbor whisker'
  m.positionNode = S.offset(normalize(cross(normalLocal, to)).mul(edge.x.mul(wide).mul(0.5)))
  m.colorNode = Fn(() => {
    const light = S.probe(p, vec3(0, 1, 0)).add(S.sunE.mul(S.sunVisible(p, vec3(0, 1, 0), 1, caps(own))).mul(0.16))
    return vec4(
      light.mul(shine),
      varying(thin.div(wide))
        .mul(varying(smoothstep(0, 0.1, edge.y)))
        .mul(fade(S, float(0.8), own)),
    )
  })()
  return m
}
