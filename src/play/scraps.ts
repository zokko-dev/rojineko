import { Matrix4, Quaternion, Vector3 } from 'three'
import type { Collider } from '../core/collider'

/** かけらの見た目。色は線形の RGB、vein は葉脈の濃さ（0〜1）。 */
export interface ScrapLook {
  color: [number, number, number]
  vein: number
  /** 土くれのように、空気に乗らずに落ちる。 */
  heavy?: boolean
  /** 落ちて消えるまでの秒数。省くと、片付けるまで残る。 */
  life?: number
  /** 落ちる速さの上限（m/s）。綿毛のように、葉よりゆっくり落ちる物で使う。 */
  float?: number
}
/** 飛ばし方。spread は飛び出す範囲（m）、speed は速さ（m/s）、n は枚数、size は大きさの幅（m）、looks から 1 つずつ選ぶ。 */
export interface Burst {
  spread: number
  speed: number
  n: number
  size: [number, number]
  looks: ScrapLook[]
}
/** 空気に乗って落ちる、薄いかけら。葉や花びら。 */
export interface Scrap {
  readonly pos: Vector3
  readonly rot: Quaternion
  readonly vel: Vector3
  /** 回る速さ（ラジアン/秒）。 */
  readonly spin: Vector3
  /** 大きさ（m）と、形を選ぶ乱数（0〜1）。 */
  size: number
  seed: number
  look: ScrapLook
  /** 飛んでからの秒数。 */
  age: number
  /** 落ちた面の向き。宙にある間は null。 */
  rest: Vector3 | null
  /** 荒らした場所。ここが元に戻るときに、一緒に消える。 */
  owner: unknown
}

/** 薄いので、落ちる速さはすぐに頭打ちになる（m/s）。 */
const FALL = 1.5,
  G = 9.81
const up = new Vector3(0, 1, 0),
  a = new Vector3(),
  b = new Vector3(),
  q = new Quaternion(),
  m = new Matrix4()

/**
 * 散ったかけらの動き。数に上限があり、いっぱいになると古い物から消える。
 * 落ちた物は面に沿って寝て、計算をやめる。猫がそばを速く通ると、また少し舞う。
 */
export class Scraps {
  readonly list: Scrap[] = []
  /** 並びか位置が変わった。描画の側が、送り終えたら false に戻す。 */
  dirty = false

  constructor(
    private readonly col: Collider,
    private readonly room: number,
    private readonly random: () => number,
  ) {}

  private span(x: number, y: number): number {
    return x + (y - x) * this.random()
  }

  /** at のあたりから、dir の向きを中心に飛ばす。 */
  burst(owner: unknown, at: Vector3, dir: Vector3, { spread, speed, n, size, looks }: Burst): void {
    for (let i = 0; i < n; i++) {
      const f = this.span(0, Math.PI * 2),
        r = spread * Math.sqrt(this.random()),
        v = speed * this.span(0.35, 1)
      if (this.list.length >= this.room) this.list.shift()
      this.list.push({
        pos: new Vector3(at.x + Math.cos(f) * r, at.y + this.span(-0.3, 0.5) * spread, at.z + Math.sin(f) * r),
        rot: new Quaternion().setFromAxisAngle(a.set(this.span(-1, 1), this.span(-1, 1), this.span(-1, 1)).normalize(), this.span(0, 6)),
        vel: new Vector3(Math.cos(f) * v * 0.8 + dir.x * v, this.span(0.7, 1.7) * (0.5 + 0.35 * speed), Math.sin(f) * v * 0.8 + dir.z * v),
        spin: new Vector3(this.span(-9, 9), this.span(-9, 9), this.span(-9, 9)),
        size: this.span(...size),
        seed: this.random(),
        look: looks[Math.floor(this.random() * looks.length)],
        age: 0,
        rest: null,
        owner,
      })
    }
    this.dirty = true
  }

  /** 荒らした場所が元に戻るとき、そこから散った物を片付ける。 */
  sweep(owner: unknown): void {
    const n = this.list.length
    for (let i = n - 1; i >= 0; i--) if (this.list[i].owner === owner) this.list.splice(i, 1)
    if (this.list.length !== n) this.dirty = true
  }

  update(dt: number, cat: Vector3, speed: number): void {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const s = this.list[i]
      if (!s.look.life) continue
      s.age += dt
      this.dirty = true
      if (s.age > s.look.life) this.list.splice(i, 1)
    }
    for (const s of this.list) {
      if (s.rest) {
        // 猫が駆け抜けた風で舞い上がる
        if (speed > 2 && s.pos.distanceToSquared(cat) < 0.03) {
          s.rest = null
          s.vel.set(this.span(-0.5, 0.5), 0.25 + speed * 0.09, this.span(-0.5, 0.5))
          s.spin.set(this.span(-7, 7), this.span(-7, 7), this.span(-7, 7))
        } else {
          // 着いた後のひと呼吸で、面に沿って寝る
          a.copy(up).applyQuaternion(s.rot)
          if (a.dot(s.rest) < 0) a.negate()
          if (a.dot(s.rest) > 0.998) continue
          s.rot
            .premultiply(
              q.setFromUnitVectors(
                a,
                b
                  .copy(a)
                  .lerp(s.rest, Math.min(1, dt * 14))
                  .normalize(),
              ),
            )
            .normalize()
          this.dirty = true
          continue
        }
      }
      this.fall(s, dt)
      this.dirty = true
    }
  }

  private fall(s: Scrap, dt: number): void {
    s.vel.y -= G * dt
    if (!s.look.heavy) {
      // 空気の抵抗。面で受けるほど強い
      const face = Math.abs(a.copy(up).applyQuaternion(s.rot).y)
      s.vel.multiplyScalar(Math.exp((-G / (s.look.float ?? FALL)) * (0.45 + 0.75 * face) * dt))
      // ひらひらと、傾いた方へ滑る
      s.vel.x += a.x * a.y * 5 * dt
      s.vel.z += a.z * a.y * 5 * dt
    }
    const step = b.copy(s.vel).multiplyScalar(dt),
      L = step.length()
    if (L > 1e-6) {
      const h = this.col.raycast(s.pos, a.copy(step).divideScalar(L), L + 0.004)
      if (h && h.normal.y < 0.5) {
        s.vel.reflect(h.normal).multiplyScalar(0.2)
        // 面にじかに接していると、次のコマもまた当たって宙に止まる。少し離す
        s.pos.addScaledVector(h.normal, 0.005)
      } else if (h) {
        s.pos.copy(h.point).addScaledVector(h.normal, 0.002)
        s.rest = h.normal
        return
      } else s.pos.add(step)
    }
    const w = s.spin.length()
    if (w > 0.01) s.rot.premultiply(q.setFromAxisAngle(a.copy(s.spin).divideScalar(w), w * dt)).normalize()
    // 当たり判定の隙間から落ちた物は、地面の高さで止める
    if (s.pos.y < 0) {
      s.pos.y = 0.002
      s.rest = up.clone()
    }
  }

  /** すべて落ち着いたか。 */
  get still(): boolean {
    return this.list.every((s) => s.rest)
  }

  /** 描画に使う行列。 */
  static matrix(s: Scrap): Matrix4 {
    // 残り少なくなった物は、縮んで消える
    const left = s.look.life ? Math.min(1, (s.look.life - s.age) * 3) : 1
    return m.compose(s.pos, s.rot, a.setScalar(s.size * Math.max(0.01, left)))
  }
}
