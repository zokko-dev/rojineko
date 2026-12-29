import { LineCurve3, QuadraticBezierCurve3, Vector3 } from 'three'
import type { Collider } from '../core/collider'
import type { Tag } from '../core/ground'
import { arcPoint, ballistic, G } from '../core/leap'
import { approach, clamp, step } from '../core/math'
import type { Coat } from '../stray/looks'
import { RISING, type Motion } from '../stray/moves'

// x, z, 足場の高さの目安。段差は跳ぶ。4 番目は跳躍の頂点を高い側の足場から測った値。
// 0 なら屋根の勾配に沿って走る。ridge は同じ屋根の棟を跳び越すところ。
type Mark = [x: number, z: number, height?: number, jump?: number, over?: 'ridge']
interface Patrol {
  coat: Coat
  /** 体の大きさ。cat-3d の実寸の猫を 1 とする。 */
  size: number
  approach: Mark[]
  branches: [Mark[], Mark[]]
}

const patrols: Patrol[] = [
  {
    coat: 'chatora',
    size: 0.94,
    // 公園の奥から土管を抜け、塀の向こうの庭で分かれる。
    approach: [
      [10.36, -20.05],
      [9.69, -18.15],
      [9.17, -16.65, 0.12, 0.05],
      [8.86, -15.77, 0.12],
      [8.32, -14.24, 0, 0.05],
      [7.43, -12.15],
      [0.55, -12.15],
      [-0.25, -7.45],
      [-1.42, -5.35, 1.65],
      [-3.52, -2.9],
    ],
    branches: [
      // 庭を横切って裏の平屋へ。板塀の外へ降り、家と家の隙間を縫う。
      [
        [-4.2, -0.7],
        [-6.85, 2.7],
        [-6.86, 6.8],
        [-7.1, 8.6, 1.65],
        [-9.12, 8.29, 2.58, 0.38],
        [-10.55, 7.57, 2.93, 0],
        [-16, 7.12, 3.14, 0],
        [-17.3, 6.65, 2.95, 0.48, 'ridge'],
        [-18.05, 6.95, 2.6, 0],
        [-20.45, 9.12, 1.52],
        [-21.42, 12.16],
        [-30.45, 12.16],
        [-30.45, 1.67],
        [-19.72, 1.67],
        [-19.72, -8],
        [-19.5, -23.45],
        [3.5, -23.45],
        [8.8, -25.2],
        [11.33, -24.35],
        [13.4, -22.285, 1.83],
      ],
      // 庭の門から商店街の抜け道へ。自販機とひさしを伝い、茶舗の屋根を越える。
      [
        [-3.85, 1.05],
        [-0.7, 0.98],
        [2.45, 1.65],
        [24.98, 1.65],
        [26.58, 1.08],
        [28.34, -0.57, 1.89],
        [28.29, -0.82, 1.89],
        [27.67, -1.75, 2.84, 0.27],
        [27.88, -6.95, 2.87],
        [28, -8.7, 2.9, 0.25],
        [30.8, -10.5, 4.19, 0],
        [32.95, -10.6, 4.26, 0.89, 'ridge'],
        [36.45, -11.92, 2.65, 0],
        [36.95, -16.9],
        [36.95, -23.72],
        [27.95, -23.72],
        [24, -25.4],
        [15.85, -25.36],
        [12.25, -24.2],
        [13.4, -22.285, 1.83],
      ],
    ],
  },
  {
    coat: 'kijishiro',
    size: 0.97,
    // 西の路地の塀に上がり、屋根と家の裏の二手に分かれる。
    approach: [
      [-18.65, -13.4],
      [-19.1, -11.6],
      [-18, -9.62, 1.86],
      [-18, -8.02, 1.86],
    ],
    branches: [
      // 平屋の屋根を越えて南の庭へ。東の細道から公園に入り、隣の土管を逆に抜ける。
      [
        [-18.06, -5.1, 2.6, 0.35],
        [-15.53, -2.5, 3.8, 0],
        [-15.53, 3.5, 3.8, 0],
        [-14.3, 5.21, 4.1, 0.85, 'ridge'],
        [-12.65, 8.26, 2.57, 0],
        [-11.8, 12.95],
        [-11.45, 16.6],
        [-14.35, 19.8],
        [-14.65, 22.3, 1.65],
        [-11.35, 23.81],
        [0.73, 23.81],
        [0.73, 11.65],
        [14.3, 11.65],
        [15.95, 6.45],
        [15.95, -0.1],
        [14.4, -7.15],
        [13.4, -9.75, 1.65],
        [10.04, -11.75],
        [9.32, -13.6],
        [9.99, -15.53, 0.12, 0.06],
        [10.285, -16.36, 0.12],
        [10.85, -18, 0, 0.06],
        [10.75, -19.5],
        [7.35, -20.38],
        [6.65, -22.285, 1.83],
        [4.25, -25.58],
        [-18.65, -25.58],
      ],
      // 軒下から庭の門を抜け、商店の間を通って東端へ。公園の裏から西へ戻る。
      [
        [-14.25, -6.97],
        [-6.75, -6.97],
        [-5.8, -6.08, 1.45],
        [-5.6, -2.4],
        [-4.65, 1.02],
        [-0.7, 0.97],
        [2.5, 1.66],
        [24.95, 1.66],
        [25, -5.6],
        [26.75, -9.5],
        [26.24, -14.18],
        [34.45, -13.66],
        [36.95, -13.68],
        [36.95, -23.75],
        [16.25, -23.85],
        [15.35, -22.285, 1.83],
        [14.24, -18.75],
        [11.87, -16.82],
        [11.83, -12.56],
        [5.1, -12.55],
        [-0.72, -17.35],
        [-0.72, -21.54],
        [-13.8, -21.54],
        [-15.68, -18.22],
        [-18, -16.85, 1.86],
      ],
    ],
  },
  {
    coat: 'sabashiro',
    size: 0.94,
    // 商店街の店先から、自販機へ向かうか向かいの店の間に入る。
    approach: [
      [26.75, -8.05],
      [26.75, -2.95],
    ],
    branches: [
      // 店の屋根を越えて裏路地へ。南通りは長い直線を残し、塀を越えて住宅地に入る。
      [
        [26.75, 0.4],
        [28.36, 2.39, 1.89],
        [28.3, 2.54, 1.89],
        [27.015, 3.45, 2.69],
        [27.11, 3.57, 2.71],
        [27.77, 3.61, 4.48, 0.27],
        [31.24, 6.25, 5.73, 0],
        [32.82, 6.83, 5.67, 0.6, 'ridge'],
        [36.3, 7.5, 4.42, 0],
        [37.05, 11.45],
        [36.75, 14.5],
        [36.95, 18],
        [36.95, 23.65],
        [-15.28, 23.65],
        [-17.5, 22.3, 1.65],
        [-16.16, 19.1],
        [-12.24, 15.76],
        [-11.5, 9.16],
        [-3.12, 9.52],
        [-0.45, 9.65],
        [-0.45, 1.65],
        [14.25, 1.65],
        [14.25, -7.23],
        [14.82, -9.75, 1.65],
        [15.85, -13.26],
        [15.88, -19.7],
        [15.66, -22.285, 1.83],
        [19.5, -23.63],
        [26.75, -23.63],
      ],
      // 南の家並みの間を抜けて西へ。裏路地から神社の境内を横切る。
      [
        [26.75, 1.61],
        [15.8, 1.61],
        [15.8, 6.62],
        [14.32, 13.14],
        [11.75, 16.12],
        [11.77, 20.1],
        [11.2, 22.3, 1.65],
        [9.19, 24.96],
        [10.06, 26.75, 1.51],
        [9.67, 30.1],
        [9.61, 38.13],
        [-10.26, 38.13],
        [-10.26, 28.66],
        [-8.55, 26.74, 1.37],
        [-10.93, 23.65],
        [-26.85, 23.65],
        [-29.45, 22.3, 1.51],
        [-30.55, 18.8],
        [-30.55, 1.68],
        [-19.65, 1.68],
        [-19.65, -8.5],
        [-19.76, -14.5],
        [-19.76, -23.7],
        [-10.55, -24.6],
        [-8.7, -26.65, 2.31],
        [-8.65, -29.15, 1.35],
        [-8.02, -34.85, 1.35],
        [5, -35.85, 1.35],
        [13.5, -35.73, 1.35],
        [15.8, -32.7, 1.35],
        [17.05, -31.8, 2.31],
        [18.1, -27.6],
        [18.1, -25.5],
        [26.75, -25.5],
      ],
    ],
  },
  {
    coat: 'mike',
    size: 0.9,
    // 路地の南口から、左右の家の室外機を足場にして二階の屋根へ。
    approach: [
      [0.72, 18.25],
      [0.72, 20.32],
    ],
    branches: [
      // 桃色の家から医院、角の平屋へ渡る。東の裏路地から公園の上段の土管へ。
      [
        [0.72, 25.6],
        [10.3, 25.6],
        [12.45, 26.75, 1.51],
        [13.65, 26.75, 1.51],
        [14, 27.62, 3.51],
        [14.3, 27.62, 3.51],
        [14.5, 28.25, 5.29],
        [14.55, 31.25, 6.64, 0],
        [16.25, 32.2, 6.15, 0.38, 'ridge'],
        [18.06, 32.25, 5.34, 0],
        [19.65, 32.35, 5.3, 0.36],
        [23.35, 32.5, 6.84, 0],
        [25.3, 33.05, 6.73, 0.8, 'ridge'],
        [28.8, 33.4, 5.28, 0],
        [32.45, 33.47, 3.51],
        [33.25, 33.3, 3.8, 0],
        [34.3, 32.45, 3.75, 0.44, 'ridge'],
        [35.6, 28.6, 3.28, 0],
        [36.25, 23.55],
        [36.95, 21],
        [36.95, 18],
        [36.75, 14.5],
        [36.95, 11],
        [36.95, 1.64],
        [14.15, 1.64],
        [14.15, -7.15],
        [13.38, -9.75, 1.65],
        [10.85, -11.68],
        [8.43, -12.82],
        [9.31, -15.35, 1.09, 0.07],
        [9.88, -16.95, 1.09],
        [10.82, -19.65],
        [5.63, -18.45],
        [0.65, -18.15],
        [0.65, -11],
        [-0.25, -7.45],
        [-1.42, -5.35, 1.65],
        [-3.52, -2.9],
        [-3.85, 1.05],
        [-0.7, 0.98],
        [0.72, 0.98],
      ],
      // 西の家の棟を越え、平屋を挟んで土蔵まで渡る。裏庭の反対側から路地へ戻る。
      [
        [0.72, 23.6],
        [-15.65, 23.6],
        [-18, 22.23, 1.86],
        [-18, 17.6, 1.86],
        [-19.78, 17.27, 3.45],
        [-19.78, 16.93, 3.45],
        [-20.4, 16.7, 5.21],
        [-23.85, 15.6, 6.77, 0],
        [-25.28, 14.7, 6.75, 0.62, 'ridge'],
        [-25.7, 12.44, 6.58, 0],
        [-25.78, 8.22, 3.86],
        [-25.85, 7.8, 4.06, 0],
        [-25.85, 5.05, 4.08, 0.83, 'ridge'],
        [-25.7, 3.4, 3.31, 0],
        [-25.7, -0.1, 5.28],
        [-24.65, -3.2, 6.66, 0],
        [-24.1, -6.1, 6.61, 1.03, 'ridge'],
        [-23.55, -9.04, 5.3, 0],
        [-23.05, -11.25, 5.18, 0.32],
        [-24.65, -15.05, 7.08, 0],
        [-25.45, -16.9, 7, 0.83, 'ridge'],
        [-26.3, -20.82, 5.04, 0],
        [-21.75, -22.45, 1.56],
        [-19.45, -25.55],
        [-14, -25.55],
        [-11.55, -24.2],
        [-11.45, -22.55, 1.85],
        [-11.7, -18.73],
        [-11.7, -6.97],
        [-6.75, -6.97],
        [-5.8, -6.08, 1.45],
        [-5.6, -2.4],
        [-6.87, 1.52],
        [-6.45, 5.95],
        [-6.6, 8.6, 1.65],
        [-2.55, 8.6, 1.65],
        [-0.57, 11.25],
        [0.72, 13.5],
      ],
    ],
  },
]

const down = new Vector3(0, -1, 0),
  up = new Vector3(0, 1, 0)
type Flight = ReturnType<typeof ballistic>
const horizontal = (flight: Flight) => Math.hypot(flight.velocity.x, flight.velocity.z)
interface Leg {
  path: LineCurve3 | QuadraticBezierCurve3
  length: number
  limit: number
  flight?: Flight
  drop?: Flight
  toRoof?: boolean
}

/** 交差点の角を丸める。踏み切りと着地はずらさず、実際の足場から放物線を決めておく。 */
function course(col: Collider, marks: Mark[]): Leg[] {
  const floors = marks.map(([x, z, y = 0]) => {
    const floor = col.raycast(new Vector3(x, y + 0.15, z), down, 0.3)
    if (!floor || floor.normal.y < 0.7) throw new Error(`猫の足場がありません (${x}, ${z})`)
    return floor
  })
  const points = floors.map((floor) => floor.point)
  const jumps = points.map((p, i) => marks[i][3] ?? (i && Math.abs(p.y - points[i - 1].y) > 0.3 ? 0.16 : 0))
  const legs: Leg[] = []
  let from = points[0]
  function straight(to: Vector3, height = 0, roof = false, ridge = false) {
    const flight = height ? ballistic(from, to, Math.max(from.y, to.y) + height) : undefined
    // 逃げているときは縁からほぼ水平に飛び出す。棟や土管のふちを越す高さは残す。
    const drop = flight && !ridge && from.y - to.y > 0.3 ? ballistic(from, to, from.y + 0.01) : undefined
    const limit = flight ? horizontal(drop ?? flight) : Infinity
    const toRoof = !!flight && roof && !ridge
    legs.push({ path: new LineCurve3(from, to), length: from.distanceTo(to), limit, flight, drop, toRoof })
    from = to
  }
  for (let i = 1; i < points.length; i++) {
    const p = points[i],
      next = points[i + 1]
    if (next && !jumps[i] && !jumps[i + 1]) {
      const back = from.clone().sub(p),
        ahead = next.clone().sub(p)
      const r = Math.min(3.2, back.length() * 0.45, ahead.length() * 0.45)
      const turn = back.normalize().dot(ahead.normalize())
      if (turn > -0.999) {
        const enter = p.clone().addScaledVector(back, r),
          leave = p.clone().addScaledVector(ahead, r)
        const bend = new QuadraticBezierCurve3(enter, p, leave)
        straight(enter)
        legs.push({ path: bend, length: bend.getLength(), limit: turn > -0.7 ? Math.sqrt(10 * r) : Infinity })
        from = leave
        continue
      }
    }
    const roof = floors[i].tag === 'tile' || floors[i].tag === 'tin'
    straight(p, jumps[i], roof, marks[i][4] === 'ridge')
  }
  return legs
}

const WALK = 0.35,
  ROOF_PAUSE = 0.3
type State = 'walk' | 'run' | 'wait' | 'brake' | 'rest'

export class Neighbor {
  readonly routes: Leg[][]
  private readonly fork: number
  private readonly exits: Vector3[]
  readonly pos: Vector3
  readonly normal = new Vector3(0, 1, 0)
  ground?: Tag
  yaw: number
  gaze = 0
  motion: Motion = 'Walk'
  speed = WALK
  state: State = 'walk'
  route = 0
  private index = 0
  private progress = 0
  private grace = 0
  /** 踏み切りで選んだ軌道。途中で捕まったり、追い手が離れたりしても着地まで変えない。 */
  private flight?: Flight
  private deceleration = 0
  private rest = 0
  private pause = 0
  private readonly last = new Vector3()
  private readonly probe = new Vector3()
  private readonly target = new Vector3()

  constructor(
    readonly coat: Coat,
    readonly size: number,
    approach: Mark[],
    branches: [Mark[], Mark[]],
    private readonly col: Collider,
  ) {
    const lead = course(col, approach)
    this.fork = lead.length
    this.routes = branches.map((branch) => [...lead, ...course(col, [approach.at(-1)!, ...branch, approach[0]])])
    // 分岐の 5 m 先で、追い手が回り込んだかを比べる。曲がり始めは両方とも同じ向きのことがある。
    this.exits = this.routes.map((route) => {
      let d = 5
      for (const leg of route.slice(this.fork)) {
        if (d <= leg.length) return leg.path.getPointAt(d / leg.length)
        d -= leg.length
      }
      return route.at(-1)!.path.getPoint(1)
    })
    const path = this.leg.path
    this.pos = path.getPoint(0)
    const dir = path.getTangent(0)
    this.yaw = Math.atan2(dir.x, dir.z)
  }

  private get leg() {
    return this.routes[this.route][this.index]
  }

  private get next() {
    return this.routes[this.route][this.index + 1]
  }

  /** 前足の届く線分と胴体。塀の向こうや、背中側には届かない。 */
  tap(eye: Vector3, dir: Vector3, reach: number): boolean {
    const center = this.target.copy(this.pos)
    center.y += 0.16
    const d = this.probe.subVectors(center, eye).dot(dir)
    if (d < 0 || this.probe.addScaledVector(dir, -Math.min(reach, d)).lengthSq() > 0.2 ** 2 || this.col.blocked(eye, center)) return false
    if (this.state === 'walk' || this.state === 'rest') {
      this.state = 'run'
      this.pause = 0
      this.grace = 0.55 // 誘った前足や、走り出す瞬間の体の重なりでは捕まらない
    } else if (this.state === 'run' && this.grace <= 0) this.caught()
    return true
  }

  private caught() {
    this.state = 'brake'
    this.pause = 0
    // 塀に跳び乗った直後など、遅いときにも半歩ほど踏み出してから止まる。
    this.deceleration = this.speed / 0.46
  }

  update(dt: number, player: Vector3, sprint: number) {
    this.grace -= dt
    if (this.state === 'rest' && (this.rest -= dt) <= 0) {
      // 立ち上がってから歩き出す
      this.state = 'walk'
      this.pause = RISING
    }
    // 屋根へ跳ぶ前のひと呼吸の間も、追いついたかどうかは毎コマ調べる。
    const moving = Math.max(0, dt - this.pause)
    this.pause = Math.max(0, this.pause - dt)
    if (moving > 0) {
      this.pace(moving, sprint)
      this.move(moving, player)
    }
    if (this.pause > 0 && this.state !== 'walk') this.face(this.next.path.getTangent(0, this.probe), dt)

    // 遊び手も町の猫も、同じコマの移動を終えた場所で比べる。
    const d = this.pos.distanceTo(player)
    if (this.state === 'run' && d > 8) this.state = 'wait'
    if (this.state === 'wait' && d < 3.6) this.state = 'run'
    if (this.state === 'run' && this.grace <= 0 && d < 0.4) {
      const a = this.probe.copy(player),
        b = this.target.copy(this.pos)
      a.y += 0.16
      b.y += 0.16
      if (!this.col.blocked(a, b)) this.caught()
    }
    if (this.state === 'brake' && this.speed === 0) {
      this.state = 'rest'
      this.rest = 3
    }
    const look = Math.atan2(player.x - this.pos.x, player.z - this.pos.z) - this.yaw
    this.gaze = approach(this.gaze, this.state === 'run' ? 0 : Math.sin(look) * step(4, 0.5, d) * 0.5, 5, dt)
    if (this.flight) this.motion = 'Leap'
    else if (this.speed > 0) this.motion = this.speed > 1.25 ? 'Run' : 'Walk'
    else if (this.state === 'walk') this.motion = 'Rise'
    else this.motion = this.pause > 0 || this.rest > 2.6 ? 'Idle' : 'Sit'
  }

  /** 直線では遊び手の全力より少しだけ遅く、角や踏み切りの手前から減速する。 */
  private pace(dt: number, sprint: number) {
    if (this.flight) return
    const brake = this.state === 'brake' ? this.deceleration : 15
    let want = 0
    if (this.state === 'run') {
      const next = this.next
      const room = this.leg.length * (1 - this.progress)
      const limit = next?.toRoof && this.progress < 1 ? 0 : (next?.limit ?? Infinity)
      const safe = Math.sqrt(limit ** 2 + 2 * brake * room)
      want = Math.min(sprint - 0.35, this.leg.limit, safe)
    } else if (this.state === 'walk' || this.state === 'wait') want = WALK
    this.speed += clamp(want - this.speed, -brake * dt, 26 * dt)
  }

  private face(dir: Vector3, dt: number) {
    const turn = Math.atan2(dir.x, dir.z) - this.yaw
    this.yaw += clamp(Math.atan2(Math.sin(turn), Math.cos(turn)), -10 * dt, 10 * dt)
  }

  private move(dt: number, player: Vector3) {
    this.last.copy(this.pos)
    let time = dt
    while (time > 0 && this.speed > 0) {
      const { path, length } = this.leg,
        flight = this.flight
      const duration = flight?.time ?? length / this.speed
      const left = duration * (1 - this.progress)
      if (time < left) {
        this.progress += time / duration
        if (flight) arcPoint(path.getPoint(0, this.probe), flight.velocity, flight.time * this.progress, this.pos)
        else path.getPointAt(this.progress, this.pos)
        break
      }
      time -= left
      path.getPoint(1, this.pos)
      this.flight = undefined
      // 進む側を先回りされたときだけ反対側へ。行き先を決めてから、屋根へ跳ぶか判断する。
      if (this.progress < 1 && this.index + 1 === this.fork && this.state === 'run') {
        const other = 1 - this.route
        const ahead = this.exits[this.route].distanceTo(player)
        if (ahead < 3 && ahead + 0.5 < this.exits[other].distanceTo(player)) this.route = other
      }
      // 空中なら必ず着地してから止まる。待ち終わった同じ縁では二度止まらない。
      const pause = this.progress < 1 && this.state === 'run' && this.next?.toRoof
      if (pause || (this.state === 'brake' && this.next?.flight)) {
        if (pause) this.pause = Math.max(0, ROOF_PAUSE - time)
        this.progress = 1
        this.speed = 0
        break
      }
      this.progress = 0
      if (++this.index === this.routes[this.route].length) {
        this.index = 0
        this.route = (this.route + 1) % this.routes.length
      }
      this.flight = this.state === 'run' && this.leg.drop ? this.leg.drop : this.leg.flight
      if (this.flight) this.speed = horizontal(this.flight)
      else if (flight && (this.state === 'walk' || this.state === 'wait')) this.speed = WALK
    }
    this.last.subVectors(this.pos, this.last)
    if (this.last.lengthSq() > 1e-10) this.face(this.last, dt)
    const floor = this.flight ? null : this.col.raycast(this.probe.copy(this.pos).setY(this.pos.y + 0.12), down, 0.24)
    this.ground = floor?.tag
    if (floor) this.pos.y = floor.point.y
    this.normal.lerp(floor?.normal ?? up, 1 - Math.exp(-dt * 20)).normalize()
  }

  get leap() {
    return this.flight ? this.progress : 0
  }
  get pitch() {
    const f = this.flight
    return f ? clamp((G * f.time * this.progress - f.velocity.y) * 0.11, -0.65, 0.65) * Math.sin(Math.PI * this.progress) : 0
  }
}

export class Neighbors {
  readonly cats: Neighbor[]
  constructor(col: Collider) {
    this.cats = patrols.map(({ coat, size, approach, branches }) => new Neighbor(coat, size, approach, branches, col))
  }

  tap(eye: Vector3, dir: Vector3, reach: number) {
    return this.cats.some((cat) => cat.tap(eye, dir, reach))
  }

  update(dt: number, player: Vector3, sprint: number) {
    if (dt <= 0) return
    for (const cat of this.cats) cat.update(dt, player, sprint)
  }
}
