import { Vector3 } from 'three'
import type { Collider } from '../core/collider'
import { lerp, step } from '../core/math'
import type { Contact } from './touch'

/** 背丈を超える草むら 1 つ。だ円で、r は 2 つの半径（m）、turn は回す角度（ラジアン）。 */
export interface ThicketDef {
  at: [number, number, number]
  r: [number, number]
  turn: number
}
/** 草 1 株。turn は向き、size は背丈の倍率、of は何番目の茂みか。 */
export interface Tuft {
  of: number
  at: Vector3
  turn: number
  size: number
  seed: number
}

/** 株の間隔（m）と、草の背丈（m）。 */
const GAP = 0.19
export const TALL = 0.55
const DOWN = new Vector3(0, -1, 0)

/** 猫が隠れられる草むら。どこにあるかと、どれだけ隠れているかを決める。描画には触れない。 */
export class Cover {
  constructor(private readonly defs: ThicketDef[]) {}

  /** その場所の草の濃さ（0〜1）。縁は、ぎざぎざに薄くなる。 */
  at(x: number, z: number): number {
    let most = 0
    for (const { at, r, turn } of this.defs) {
      const dx = x - at[0],
        dz = z - at[2],
        c = Math.cos(turn),
        s = Math.sin(turn),
        a = Math.atan2(dz, dx),
        rag = 1 + 0.09 * Math.sin(a * 5 + at[0]) + 0.06 * Math.sin(a * 11 + at[2]),
        d = Math.hypot((dx * c + dz * s) / r[0], (dz * c - dx * s) / r[1]) / rag
      most = Math.max(most, step(1, 0.72, d))
    }
    return most
  }

  /** p のある高さの地面に生えた草の濃さ（0〜1）。塀の上や、土管の上では 0。 */
  around(p: Vector3): number {
    return this.defs.some(({ at, r }) => Math.abs(p.y - at[1]) < 0.12 && Math.hypot(p.x - at[0], p.z - at[2]) < Math.max(...r) * 1.3)
      ? this.at(p.x, p.z)
      : 0
  }

  /** 猫の体が、どれだけ草に隠れているか（0〜1）。伏せると背中まで隠れ、立つと半分ほど。塀や土管の上では隠れない。 */
  hides(p: Vector3, crouch: number): number {
    return this.around(p) * lerp(0.45, 1, step(0.2, 0.6, crouch))
  }

  /** at から dir へ伸ばした前足が、茎や穂に触れる所。 */
  find(at: Vector3, dir: Vector3, reach: number): Contact | null {
    const p = new Vector3()
    for (let i = 3; i <= 8; i++) {
      p.copy(at).addScaledVector(dir, (reach * i) / 8)
      const up = this.defs.some(
        ({ at: a, r }) => p.y > a[1] + 0.05 && p.y < a[1] + TALL && Math.hypot(p.x - a[0], p.z - a[2]) < Math.max(...r) * 1.3,
      )
      if (up && this.at(p.x, p.z) > 0.4) return { tag: 'plant', point: p.clone(), normal: new Vector3(0, 1, 0), sways: 0.24, seeds: true }
    }
    return null
  }

  /** 草の株を植える所。石や土管のある所と、草の地面でない所は空ける。rnd は 0〜1 の乱数。 */
  plant(col: Collider, rnd: () => number): Tuft[] {
    const out: Tuft[] = [],
      from = new Vector3()
    for (const [of, { at, r }] of this.defs.entries()) {
      const wide = Math.max(...r) * 1.2,
        n = Math.ceil(wide / GAP)
      for (let i = -n; i <= n; i++)
        for (let j = -n; j <= n; j++) {
          const x = at[0] + (i + rnd() - 0.5) * GAP,
            z = at[2] + (j + rnd() - 0.5) * GAP,
            [chance, turn, tall, seed] = [rnd(), rnd() * Math.PI * 2, rnd(), rnd()],
            thick = this.at(x, z)
          if (thick <= 0.02 || chance > 0.2 + thick) continue
          const h = col.raycast(from.set(x, at[1] + 1, z), DOWN, 1.2)
          if (!h || h.tag !== 'grass' || Math.abs(h.point.y - at[1]) > 0.04) continue
          // 縁ほど背が低い
          out.push({ of, at: h.point.clone(), turn, size: lerp(0.5, 0.86, thick) + 0.32 * tall, seed })
        }
    }
    return out
  }
}
