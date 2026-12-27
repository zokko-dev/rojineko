import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import { BODY_CAPSULES, type N, type Shading } from '../render/shading'

const {
  Discard,
  Fn,
  If,
  Loop,
  abs,
  cameraProjectionMatrixInverse,
  cameraViewMatrix,
  cameraWorldMatrix,
  clamp,
  cross,
  dot,
  float,
  getViewPosition,
  instanceIndex,
  length,
  max,
  min,
  mix,
  mrt,
  normalize,
  positionGeometry,
  positionPrevious,
  screenSize,
  screenUV,
  select,
  smoothstep,
  sqrt,
  uniformArray,
  varying,
  vec2,
  vec3,
  vec4,
  velocity,
  viewportDepthTexture,
} = TSL as unknown as Record<string, N>

/** 影の形。大きさは m で、物の座標（重心が原点、+y が上）で書く。 */
export type ShadowShape =
  | { kind: 'ball'; r: number }
  | { kind: 'capsule'; r: number; h: number }
  | { kind: 'cone'; r0: number; r1: number; h: number }
  | { kind: 'box'; x: number; y: number; z: number }
  | { kind: 'bird'; open: number; lean: number; size: number }
export interface Caster {
  pos: THREE.Vector3
  rot: THREE.Quaternion
  reach: number
  shape: ShadowShape
  /** 影の濃さ 0〜1。1 を超えた分は、床に触れた所の暗がりだけを強める。 */ dark: number
  /** 止まっていて、日の影は町の影の地図にもう描いてある。近くにあるときだけ、床に触れた所の暗がりを足す。 */ resting?: boolean
}

const ROOM = 56,
  SLOTS = 5,
  KIND = { ball: 0, cone: 1, box: 2, bird: 3, capsule: 4 }

/**
 * 動く物の影。町の影の地図には動かない物しか描かないので、動く物はここで足す。
 * 画面の奥行きから面の位置を求め、物の簡単な形（距離の式）で太陽と空の遮りを計算して、下の色に掛ける。
 * 瓦や塀の角など、どんな形の面にも落ちる。物そのものは、この後に描く。
 */
export class Shadows {
  readonly mesh: THREE.Mesh
  private readonly geo = new THREE.InstancedBufferGeometry()
  private readonly data = Array.from({ length: ROOM * SLOTS }, () => new THREE.Vector4())
  private readonly frustum = new THREE.Frustum()
  private readonly m = new THREE.Matrix4()
  private readonly ball = new THREE.Sphere()

  /** sun は太陽の向き。影の届く範囲を CPU 側で決めるのに使う。 */
  constructor(
    S: Shading,
    private readonly sun: THREE.Vector3,
  ) {
    const box = new THREE.BoxGeometry(2, 2, 2)
    this.geo.setAttribute('position', box.getAttribute('position'))
    this.geo.setIndex(box.getIndex())
    this.geo.instanceCount = 0
    const arr = uniformArray(this.data),
      at = (k: number) => arr.element(instanceIndex.mul(SLOTS).add(k)),
      flat = (v: N) => varying(v).setInterpolation('flat'),
      C = flat(at(0)),
      E = flat(at(1)),
      P = flat(at(2)),
      Q = flat(at(3)),
      K = flat(at(4))
    const L = S.sunDir,
      Es = S.sunE
    const turn = (v: N) => {
      const q = vec4(Q.xyz.negate(), Q.w),
        t = cross(q.xyz, v).mul(2)
      return v.add(t.mul(q.w)).add(cross(q.xyz, t))
    }
    const cap = (p: N, a: [number, number, number], b: [number, number, number], ra: number, rb: number) => {
      const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]],
        pa = p.sub(vec3(...a)),
        h = clamp(dot(pa, vec3(...d)).div(d[0] ** 2 + d[1] ** 2 + d[2] ** 2), 0, 1)
      return length(pa.sub(vec3(...d).mul(h))).sub(mix(ra, rb, h))
    }
    const sdf = Fn(([p]: N[]) => {
      const d = float(0).toVar(),
        kind = E.w
      If(kind.lessThan(0.5), () => {
        d.assign(length(p).sub(K.x))
      })
        .ElseIf(kind.lessThan(1.5), () => {
          const q = vec2(length(p.xz), p.y),
            r0 = K.x,
            r1 = K.y,
            h = K.z,
            k1 = vec2(r1, h),
            k2 = vec2(r1.sub(r0), h.mul(2)),
            ca = vec2(q.x.sub(min(q.x, select(q.y.lessThan(0), r0, r1))), abs(q.y).sub(h)),
            cb = q.sub(k1).add(k2.mul(clamp(dot(k1.sub(q), k2).div(dot(k2, k2)), 0, 1))),
            s = select(cb.x.lessThan(0).and(ca.y.lessThan(0)), -1, 1)
          d.assign(s.mul(sqrt(min(dot(ca, ca), dot(cb, cb)))))
        })
        .ElseIf(kind.lessThan(2.5), () => {
          const q = abs(p).sub(K.xyz)
          d.assign(length(max(q, 0)).add(min(max(q.x, max(q.y, q.z)), 0)))
        })
        .ElseIf(kind.greaterThan(3.5), () => {
          const t = clamp(p.y, K.y.negate(), K.y)
          d.assign(length(p.sub(vec3(0, t, 0))).sub(K.x))
        })
        .Else(() => {
          // 鳥: 胴・頭・尾・足、広げた翼
          const k = K.z,
            s = p.div(k),
            c = TSL.cos(K.y as never) as N,
            sn = TSL.sin(K.y as never) as N,
            y = s.y.sub(0.03),
            b = vec3(abs(s.x), y.mul(c).sub(s.z.mul(sn).negate()).add(0.03), s.z.mul(c).sub(y.mul(sn)))
          const legs = cap(vec3(abs(s.x), s.y, s.z), [0.008, 0.001, 0.003], [0.008, 0.026, -0.003], 0.0016, 0.003),
            toe = cap(vec3(abs(s.x), s.y, s.z), [0.008, 0.001, -0.006], [0.009, 0.001, 0.014], 0.0012, 0.0012)
          let r = min(
            cap(b, [0, 0.0315, -0.022], [0, 0.0385, 0.008], 0.0145, 0.0215),
            cap(b, [0, 0.05, 0.02], [0, 0.063, 0.029], 0.014, 0.0125),
          )
          r = min(r, cap(b, [0, 0.03, -0.04], [0, 0.027, -0.088], 0.005, 0.006))
          r = min(r, mix(min(legs, toe), float(1), step05(K.x)))
          const w = vec3(b.x, b.y.sub(0.046), b.z.add(0.005)),
            R1 = vec3(max(K.x, 0.3).mul(0.104), 0.005, 0.023),
            k0 = length(w.div(R1)),
            k1 = length(w.div(R1.mul(R1)))
          r = min(
            r,
            k0
              .mul(k0.sub(1))
              .div(max(k1, 1e-3))
              .add(select(K.x.lessThan(0.3), 1, 0)),
          )
          d.assign(r.mul(k))
        })
      return d
    })
    const step05 = (x: N) => smoothstep(0.4, 0.6, x)
    const m = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, transparent: true, depthTest: false, depthWrite: false })
    m.name = 'shadow'
    m.blending = THREE.CustomBlending
    m.blendSrc = THREE.ZeroFactor
    m.blendDst = THREE.SrcColorFactor
    m.blendSrcAlpha = THREE.ZeroFactor
    m.blendDstAlpha = THREE.OneFactor
    // 画面の奥行きから、下の面の位置を求める。奥行きの写しは 1 つを使い回す（読むたびに作ると、その数だけ画面全体を写してしまう）
    const depth = viewportDepthTexture(screenUV)
    const under = (o?: N) => {
      const q = o ? screenUV.add(o.div(screenSize)) : screenUV,
        v = getViewPosition(q, depth.sample(q).x, cameraProjectionMatrixInverse)
      return cameraWorldMatrix.mul(vec4(v, 1)).xyz
    }
    // 動きの向きも書き込まれてしまうので、下の面（動かない町）の動きを計算して同じ値を入れる
    m.mrtNode = mrt({
      velocity: Fn(() => {
        const p = vec4(under(), 1).toVar(),
          a = velocity.currentProjectionMatrix.mul(cameraViewMatrix).mul(p),
          b = velocity.previousProjectionMatrix.mul(velocity.previousCameraViewMatrix).mul(p)
        return a.xy.div(a.w).sub(b.xy.div(b.w)).add(velocity.mul(0))
      })(),
    })
    m.positionNode = Fn(() => {
      const p = positionGeometry.mul(at(1).xyz).add(at(0).xyz)
      positionPrevious.assign(p)
      return p
    })()
    m.colorNode = Fn(() => {
      const p = under().toVar()
      // 面の向き。段差をまたがないよう、左右・上下のうち奥行きの近い側の隣と比べる
      const near = (o: N) => {
          const a = under(o).sub(p).toVar(),
            b = p.sub(under(o.negate())).toVar()
          return select(dot(a, a).lessThan(dot(b, b)), a, b)
        },
        n = normalize(cross(near(vec2(0, 1)), near(vec2(1, 0)))).toVar(),
        out = vec3(1).toVar()
      n.assign(select(dot(n, cameraWorldMatrix.element(3).xyz.sub(p)).lessThan(0), n.negate(), n))
      const e = abs(p.sub(C.xyz)).div(E.xyz),
        edge = smoothstep(1, 0.8, max(e.x, max(e.y, e.z))).toVar()
      // 影の届かない所は捨てる。残すと、手前で動く前足の毛のぼけが、箱の形に切れて見える
      Discard(edge.lessThanEqual(0))
      If(edge.greaterThan(0), () => {
        // 細かい毛の上では、奥行きから求めた向きがばらつく。日に向いた面とみなす
        const fur = S.inPaw(p).toVar()
        n.assign(select(fur, L, n))
        const o = turn(p.sub(P.xyz)).toVar(),
          l = turn(L).toVar(),
          u = turn(n).toVar(),
          R = P.w
        // 空の遮り: 面から少しずつ離れた所で、物までの近さを見る
        const occ = float(0).toVar()
        for (const [h, w] of [
          [0.1, 0.27],
          [0.28, 0.27],
          [0.7, 0.22],
        ]) {
          const s = R.mul(h)
          occ.addAssign(clamp(float(1).sub(sdf(o.add(u.mul(s))).div(s)), 0, 1).mul(w))
        }
        const ao = float(1)
          .sub(min(occ.mul(abs(C.w)), 0.94))
          .toVar()
        // 太陽の遮り: 光の来る方へ進み、かすめた近さで半影をつける
        const ndl = dot(n, L),
          res = float(1).toVar(),
          b = dot(o, l).toVar(),
          miss = length(o.sub(l.mul(b))).sub(R)
        If(
          C.w
            .greaterThan(0)
            .and(ndl.greaterThan(0.02))
            .and(miss.lessThan(R.mul(0.4))),
          () => {
            const t = max(b.negate().sub(R.mul(1.1)), 0.0025).toVar(),
              end = b.negate().add(R.mul(1.1)).toVar()
            Loop(26, () => {
              const d = sdf(o.add(l.mul(t))).toVar()
              res.assign(min(res, d.div(t.mul(0.0056).add(0.0008))))
              t.addAssign(clamp(d.mul(0.85), 0.0022, 0.05))
              If(res.lessThan(-1).or(t.greaterThan(end)), () => {
                ;(TSL as N).Break()
              })
            })
            res.assign(max(res, -1))
            res.assign(res.add(1).mul(res.add(1)).mul(float(2).sub(res)).mul(0.25))
          },
        )
        const lit = select(C.w.lessThan(0), 1, mix(float(1), res, min(C.w, 1))).toVar(),
          amb = S.probe(p, n).toVar(),
          sunny = float(0).toVar()
        If(lit.lessThan(0.995).or(ao.lessThan(0.985)).and(ndl.greaterThan(0.02)), () => {
          If(fur, () => {
            sunny.assign(S.sunVisible(p, n, 1, BODY_CAPSULES))
          }).Else(() => {
            sunny.assign(S.sunVisible(p, n))
          })
        })
        // 毛は、横から回り込む光を通すので、影の中でも真っ黒にはならない
        lit.assign(select(fur, max(lit, 0.16), lit))
        ao.assign(select(fur, max(ao, 0.75), ao))
        const E1 = Es.mul(ndl.max(0).mul(sunny).div(Math.PI))
        out.assign(mix(vec3(1), amb.mul(ao).add(E1.mul(lit)).div(amb.add(E1)), edge))
      })
      return vec4(out, 1)
    })()
    this.mesh = new THREE.Mesh(this.geo, m)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 3
    this.mesh.visible = false
  }

  /** ground は、物の芯から太陽と反対の向きへ、面に当たるまでの距離（なければ null）。 */
  update(list: Caster[], camera: THREE.Camera, ground: (c: Caster) => number | null): void {
    this.frustum.setFromProjectionMatrix(
      this.m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
      camera.coordinateSystem,
    )
    let n = 0
    for (const c of list) {
      if (n >= ROOM) break
      const d = c.pos.distanceTo(camera.position)
      if (d > (c.resting ? 2.5 : 10 + c.reach * 60)) continue
      this.ball.set(c.pos, c.reach * 3 + 0.4)
      if (!this.frustum.intersectsSphere(this.ball)) continue
      const g = ground(c)
      if (g === null) continue
      const r = c.reach * 1.25 + 0.01,
        x = -this.sun.x * g,
        y = -this.sun.y * g,
        z = -this.sun.z * g,
        D = this.data,
        i = n * SLOTS,
        near = Math.max(0, 1 - g / 4)
      D[i].set(c.pos.x + x / 2, c.pos.y + y / 2, c.pos.z + z / 2, c.dark * near * (c.resting ? -1 : 1))
      D[i + 1].set(r + Math.abs(x) / 2, r + Math.abs(y) / 2, r + Math.abs(z) / 2, KIND[c.shape.kind])
      D[i + 2].set(c.pos.x, c.pos.y, c.pos.z, c.reach)
      D[i + 3].set(c.rot.x, c.rot.y, c.rot.z, c.rot.w)
      const s = c.shape
      if (s.kind === 'ball') D[i + 4].set(s.r, 0, 0, 0)
      else if (s.kind === 'capsule') D[i + 4].set(s.r, s.h, 0, 0)
      else if (s.kind === 'cone') D[i + 4].set(s.r0, s.r1, s.h, 0)
      else if (s.kind === 'box') D[i + 4].set(s.x, s.y, s.z, 0)
      else D[i + 4].set(s.open, s.lean, s.size, 0)
      n++
    }
    this.geo.instanceCount = n
    this.mesh.visible = n > 0
  }
}
