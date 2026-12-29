import { Vector3, type Camera } from 'three'
import { read } from '../core/files'
import { GROUND, type Mode, type Tag } from '../core/ground'
import type { VoiceDef } from './chorus'
import type { Indoor } from './hush'
import * as made from './voices'
import { chirp, crunch, dove, flap, flutter, purr, rustle, tit } from './voices'

/** Sound から借りる出口。out は町の響きがつく口、near は響きも遠ざかりもない、耳もとの口。 */
export interface Line {
  ctx: AudioContext
  out: AudioNode
  near: AudioNode
  noise: AudioBuffer
}
interface Voice {
  modes: Mode[]
  thud: number
  thudHz: number
  click: number
  clickHz: number
  full: number
}

/** 物ごとの響き。full は、いちばん大きく鳴る速さ（m/s）。 */
export const VOICES: Record<string, Voice> = {
  planter: {
    modes: [
      [330, 0.22, 0.04],
      [870, 0.18, 0.028],
      [1690, 0.09, 0.018],
    ],
    thud: 0.5,
    thudHz: 380,
    click: 0.14,
    clickHz: 2400,
    full: 5,
  },
  can: {
    modes: [
      [1190, 0.16, 0.085],
      [2370, 0.24, 0.12],
      [3510, 0.17, 0.085],
      [5280, 0.13, 0.06],
      [7420, 0.07, 0.042],
    ],
    thud: 0.1,
    thudHz: 900,
    click: 0.22,
    clickHz: 5600,
    full: 5,
  },
  jouro: {
    modes: [
      [395, 0.26, 0.24],
      [870, 0.22, 0.22],
      [1540, 0.16, 0.17],
      [2510, 0.11, 0.12],
      [3890, 0.06, 0.08],
    ],
    thud: 0.3,
    thudHz: 420,
    click: 0.18,
    clickHz: 4200,
    full: 4,
  },
  ball: {
    modes: [
      [168, 0.42, 0.045],
      [352, 0.14, 0.026],
    ],
    thud: 0.42,
    thudHz: 760,
    click: 0.05,
    clickHz: 1800,
    full: 6,
  },
  rubber: {
    modes: [
      [142, 0.46, 0.085],
      [298, 0.2, 0.055],
      [610, 0.06, 0.03],
    ],
    thud: 0.32,
    thudHz: 620,
    click: 0.05,
    clickHz: 1500,
    full: 6,
  },
  // 陶器の花瓶。中が空なので、倒れるとこもった音がする
  vase: {
    modes: [
      [740, 0.26, 0.07],
      [1620, 0.2, 0.05],
      [2890, 0.12, 0.034],
      [4700, 0.06, 0.02],
    ],
    thud: 0.42,
    thudHz: 460,
    click: 0.2,
    clickHz: 3600,
    full: 4,
  },
  // ---- 倒れる小物（topple.ts）
  broom: {
    modes: [
      [610, 0.3, 0.05],
      [1320, 0.2, 0.04],
      [2510, 0.1, 0.025],
    ],
    thud: 0.3,
    thudHz: 700,
    click: 0.2,
    clickHz: 3200,
    full: 4,
  },
  stool: {
    modes: [
      [248, 0.42, 0.07],
      [532, 0.3, 0.055],
      [980, 0.16, 0.04],
      [1710, 0.07, 0.025],
    ],
    thud: 0.5,
    thudHz: 300,
    click: 0.14,
    clickHz: 2400,
    full: 4,
  },
  chair: {
    modes: [
      [315, 0.3, 0.05],
      [690, 0.26, 0.045],
      [1240, 0.16, 0.035],
    ],
    thud: 0.4,
    thudHz: 480,
    click: 0.2,
    clickHz: 2900,
    full: 4,
  },
  bucket: {
    modes: [
      [205, 0.44, 0.09],
      [436, 0.3, 0.07],
      [845, 0.15, 0.045],
    ],
    thud: 0.45,
    thudHz: 260,
    click: 0.14,
    clickHz: 2200,
    full: 4,
  },
  tub: {
    modes: [
      [142, 0.5, 0.11],
      [298, 0.32, 0.08],
      [610, 0.15, 0.05],
    ],
    thud: 0.5,
    thudHz: 200,
    click: 0.12,
    clickHz: 1900,
    full: 4,
  },
  bin: {
    modes: [
      [118, 0.34, 0.32],
      [236, 0.3, 0.36],
      [391, 0.26, 0.3],
      [640, 0.2, 0.26],
      [1070, 0.15, 0.2],
      [1880, 0.09, 0.14],
    ],
    thud: 0.4,
    thudHz: 220,
    click: 0.2,
    clickHz: 3600,
    full: 4,
  },
  sign: {
    modes: [
      [172, 0.42, 0.08],
      [365, 0.32, 0.07],
      [720, 0.18, 0.05],
      [1390, 0.08, 0.03],
    ],
    thud: 0.5,
    thudHz: 280,
    click: 0.2,
    clickHz: 2600,
    full: 4,
  },
  bike: {
    modes: [
      [232, 0.28, 0.1],
      [610, 0.26, 0.14],
      [1340, 0.22, 0.12],
      [2280, 0.16, 0.1],
      [3900, 0.1, 0.07],
    ],
    thud: 0.42,
    thudHz: 300,
    click: 0.3,
    clickHz: 4200,
    full: 4,
  },
  // 縁台の碁盤と碁石、銭湯の桶、本
  goban: {
    modes: [
      [212, 0.46, 0.06],
      [447, 0.3, 0.05],
      [905, 0.16, 0.035],
    ],
    thud: 0.5,
    thudHz: 260,
    click: 0.12,
    clickHz: 2300,
    full: 4,
  },
  bowl: {
    modes: [
      [520, 0.34, 0.045],
      [1180, 0.2, 0.035],
    ],
    thud: 0.3,
    thudHz: 420,
    click: 0.14,
    clickHz: 2800,
    full: 4,
  },
  stone: {
    modes: [
      [2350, 0.16, 0.016],
      [4100, 0.12, 0.012],
      [6900, 0.05, 0.008],
    ],
    thud: 0.05,
    thudHz: 1500,
    click: 0.2,
    clickHz: 5600,
    full: 3.5,
  },
  pail: {
    modes: [
      [348, 0.46, 0.06],
      [742, 0.32, 0.05],
      [1330, 0.14, 0.03],
    ],
    thud: 0.35,
    thudHz: 380,
    click: 0.1,
    clickHz: 2400,
    full: 4,
  },
  book: { modes: [[128, 0.1, 0.02]], thud: 0.62, thudHz: 330, click: 0.18, clickHz: 1700, full: 4 },
  basket: { modes: [[420, 0.12, 0.03]], thud: 0.35, thudHz: 520, click: 0.4, clickHz: 3400, full: 4 },
  // ---- 前足ではたいた面（touch.ts）。肉球は柔らかいので、低い音が主で、面の響きが少し乗る
  wall: { modes: [], thud: 0.62, thudHz: 860, click: 0.2, clickHz: 2500, full: 3 },
  road: { modes: [], thud: 0.6, thudHz: 620, click: 0.16, clickHz: 2000, full: 3 },
  dirt: { modes: [], thud: 0.7, thudHz: 260, click: 0.08, clickHz: 1500, full: 3 },
  board: {
    modes: [
      [186, 0.4, 0.06],
      [402, 0.22, 0.045],
      [770, 0.09, 0.03],
    ],
    thud: 0.42,
    thudHz: 420,
    click: 0.07,
    clickHz: 2200,
    full: 3,
  },
  trunk: { modes: [[208, 0.16, 0.035]], thud: 0.55, thudHz: 360, click: 0.24, clickHz: 2600, full: 3 },
  roof: {
    modes: [
      [1320, 0.24, 0.05],
      [2480, 0.15, 0.036],
      [3910, 0.07, 0.022],
    ],
    thud: 0.26,
    thudHz: 900,
    click: 0.16,
    clickHz: 4200,
    full: 3,
  },
  sheet: {
    modes: [
      [148, 0.4, 0.4],
      [263, 0.3, 0.36],
      [421, 0.24, 0.3],
      [688, 0.15, 0.24],
      [1130, 0.09, 0.16],
    ],
    thud: 0.35,
    thudHz: 250,
    click: 0.1,
    clickHz: 3000,
    full: 3,
  },
  steel: {
    modes: [
      [720, 0.26, 0.28],
      [1660, 0.21, 0.24],
      [2950, 0.12, 0.18],
      [4600, 0.06, 0.1],
    ],
    thud: 0.2,
    thudHz: 600,
    click: 0.16,
    clickHz: 5000,
    full: 3,
  },
  pane: {
    modes: [
      [980, 0.3, 0.085],
      [2150, 0.15, 0.065],
      [3700, 0.05, 0.04],
    ],
    thud: 0.26,
    thudHz: 700,
    click: 0.05,
    clickHz: 5000,
    full: 3,
  },
  // 土の入った鉢。響きは短く、低い
  pot: {
    modes: [
      [430, 0.3, 0.045],
      [1010, 0.22, 0.034],
      [1870, 0.12, 0.022],
      [3100, 0.05, 0.014],
    ],
    thud: 0.6,
    thudHz: 300,
    click: 0.2,
    clickHz: 2600,
    full: 4,
  },
  // 陶器のかけら。小さいので高く、短い
  shard: {
    modes: [
      [3150, 0.1, 0.03],
      [4870, 0.09, 0.024],
      [7300, 0.05, 0.016],
    ],
    thud: 0.05,
    thudHz: 1200,
    click: 0.16,
    clickHz: 5200,
    full: 4,
  },
  // 三角コーン。中が空の、やわらかい樹脂
  cone: {
    modes: [
      [172, 0.34, 0.055],
      [395, 0.16, 0.036],
      [810, 0.06, 0.02],
    ],
    thud: 0.46,
    thudHz: 330,
    click: 0.06,
    clickHz: 1500,
    full: 5,
  },
  // 金ごて。薄い鉄の板が、床をたたく
  trowel: {
    modes: [
      [1480, 0.2, 0.07],
      [2790, 0.2, 0.09],
      [4630, 0.12, 0.06],
      [6900, 0.06, 0.04],
    ],
    thud: 0.16,
    thudHz: 700,
    click: 0.24,
    clickHz: 5200,
    full: 4,
  },
  // 中身の入ったペンキの缶と、はけ
  paint: {
    modes: [
      [286, 0.24, 0.1],
      [655, 0.18, 0.08],
      [1420, 0.14, 0.07],
      [2650, 0.08, 0.05],
    ],
    thud: 0.4,
    thudHz: 380,
    click: 0.14,
    clickHz: 3900,
    full: 4,
  },
  brush: { modes: [[620, 0.2, 0.02]], thud: 0.2, thudHz: 700, click: 0.12, clickHz: 2600, full: 4 },
  // 八百屋の品物。実の詰まった、短く低い音
  apple: {
    modes: [
      [205, 0.3, 0.03],
      [460, 0.1, 0.018],
    ],
    thud: 0.5,
    thudHz: 420,
    click: 0.05,
    clickHz: 1900,
    full: 5,
  },
  fish: { modes: [[168, 0.2, 0.02]], thud: 0.55, thudHz: 760, click: 0.24, clickHz: 2100, full: 4 },
  yuzu: { modes: [[240, 0.2, 0.024]], thud: 0.42, thudHz: 480, click: 0.03, clickHz: 1500, full: 5 },
  onion: { modes: [[260, 0.24, 0.026]], thud: 0.4, thudHz: 520, click: 0.1, clickHz: 3000, full: 5 },
  daikon: { modes: [[132, 0.3, 0.035]], thud: 0.6, thudHz: 260, click: 0.03, clickHz: 1300, full: 4 },
  potato: { modes: [[170, 0.26, 0.026]], thud: 0.5, thudHz: 330, click: 0.03, clickHz: 1400, full: 5 },
  leaf: { modes: [], thud: 0.12, thudHz: 500, click: 0.05, clickHz: 2600, full: 5 },
  temari: { modes: [[118, 0.3, 0.04]], thud: 0.46, thudHz: 420, click: 0.03, clickHz: 1500, full: 6 },
}

/** 鳴っている音。follow があれば、動く鳥を追いかける。 */
interface Spot {
  pan: PannerNode
  dull: BiquadFilterNode
  follow: Vector3 | null
}

/**
 * 雀・倒れる物・喉の音。
 * 鳥と物の音は、それぞれの場所に置いた PannerNode から鳴らし、耳（AudioListener）をカメラに合わせる。
 */
export class Noises {
  private line: Line | null = null
  private readonly bank = new Map<string, AudioBuffer[]>()
  private purring: GainNode | null = null
  private lastChirp = 0
  private readonly spots = new Set<Spot>()
  private readonly ear = new Vector3()
  private placed = false

  async load(line: Line): Promise<void> {
    this.line = line
    const { ctx } = line,
      own = (n: string, x: Float32Array[]) =>
        this.bank.set(
          n,
          x.map((d) => {
            const b = ctx.createBuffer(1, d.length, ctx.sampleRate)
            b.getChannelData(0).set(d)
            return b
          }),
        ),
      R = ctx.sampleRate,
      /** その場で作る音。同じ音が続かないように、いくつかずつ用意する。 */
      kinds: [name: string, n: number, make: () => Float32Array][] = [
        ['call', 6, () => chirp(R, 'call')],
        ['pair', 3, () => chirp(R, 'pair')],
        ['alarm', 4, () => chirp(R, 'alarm')],
        ['wing', 5, () => flutter(R)],
        ['dove', 2, () => dove(R)],
        ['tit', 3, () => tit(R)],
        ['rustle', 4, () => rustle(R)],
        ['flap', 4, () => flap(R)],
        ['crunch', 5, () => crunch(R)],
        ['grit', 6, () => made.grit(R)],
        ['squelch', 5, () => made.squelch(R)],
        ['paper', 4, () => made.paper(R)],
        ['shutter', 2, () => made.shutter(R)],
        ['vend', 2, () => made.vend(R)],
        ['postbox', 1, () => made.postbox(R)],
        ['case', 2, () => made.box(R)],
        ['chime', 1, () => made.chime(R)],
        ['steps', 2, () => made.steps(R)],
        ['coins', 3, () => made.coins(R)],
        ['bigbell', 2, () => made.bigbell(R)],
        ['windbell', 2, () => made.windbell(R)],
        ['splash', 3, () => made.splash(R)],
        ['plaques', 2, () => made.plaques(R)],
        ['bikebell', 2, () => made.bikebell(R)],
        ['carton', 3, () => made.carton(R)],
      ]
    for (const [name, n, make] of kinds) {
      own(name, Array.from({ length: n }, make))
      // 画面を止めないよう、1 種類ごとに間を空ける
      await new Promise((r) => setTimeout(r, 20))
    }
    const file = async (name: string) => {
      const data = await read(`audio/${name}.opus`)
      return ctx.decodeAudioData(await data.arrayBuffer())
    }
    for (const [name, files] of [
      ['break', ['pot1', 'pot2', 'pot3']],
      ['open', ['door1', 'door2']],
      ['shut', ['door3']],
      ['steps', ['steps']],
    ] as const)
      this.bank.set(name, await Promise.all(files.map(file)))
    const s = ctx.createBufferSource(),
      g = ctx.createGain()
    own('purr', [purr(R)])
    s.buffer = this.bank.get('purr')![0]
    s.loop = true
    g.gain.value = 0
    s.connect(g).connect(line.near)
    s.start()
    this.purring = g
  }

  /** 耳をカメラの位置と向きに合わせ、鳴っている鳥の場所を追う。毎フレーム呼ぶ。 */
  hear(camera: Camera): void {
    const l = this.line
    if (!l) return
    const e = camera.matrixWorld.elements,
      L = l.ctx.listener,
      t = l.ctx.currentTime,
      jump = !this.placed || this.ear.distanceToSquared(EAR.set(e[12], e[13], e[14])) > 4
    this.ear.set(e[12], e[13], e[14])
    this.placed = true
    if (!L.positionX) {
      L.setPosition(e[12], e[13], e[14])
      L.setOrientation(-e[8], -e[9], -e[10], e[4], e[5], e[6])
    } // 古い Firefox
    else
      for (const [p, v] of [
        [L.positionX, e[12]],
        [L.positionY, e[13]],
        [L.positionZ, e[14]],
        [L.forwardX, -e[8]],
        [L.forwardY, -e[9]],
        [L.forwardZ, -e[10]],
        [L.upX, e[4]],
        [L.upY, e[5]],
        [L.upZ, e[6]],
      ] as const)
        if (jump) p.value = v
        else p.setTargetAtTime(v, t, 0.012)
    for (const s of this.spots)
      if (s.follow) {
        move(s.pan, s.follow, t)
        s.dull.frequency.setTargetAtTime(this.air(s.follow), t, 0.05)
      }
  }

  /** 遠いほど、空気に高い音が吸われてこもる。 */
  private air(p: Vector3): number {
    return 1500 + 17500 * Math.exp(-this.ear.distanceTo(p) / 20)
  }

  /** 町の中の 1 点に、音の出口を置く。ref は、もとの大きさで聞こえる距離（m）。 */
  private at(p: Vector3, ref: number, follow = false): { input: AudioNode; close: () => void } {
    const c = this.line!.ctx,
      pan = c.createPanner(),
      dull = c.createBiquadFilter(),
      s: Spot = { pan, dull, follow: follow ? p : null }
    pan.panningModel = 'HRTF'
    pan.distanceModel = 'inverse'
    pan.refDistance = ref
    pan.rolloffFactor = 1.1
    pan.maxDistance = 200
    pan.positionX.value = p.x
    pan.positionY.value = p.y
    pan.positionZ.value = p.z
    dull.type = 'lowpass'
    dull.frequency.value = this.air(p)
    dull.Q.value = 0.4
    dull.connect(pan).connect(this.line!.out)
    this.spots.add(s)
    return {
      input: dull,
      close: () => {
        this.spots.delete(s)
        pan.disconnect()
      },
    }
  }

  private get ready(): boolean {
    return this.line?.ctx.state === 'running'
  }

  private play(name: string, p: Vector3, gain: number, ref: number, rate = 1, follow = false): void {
    const list = this.bank.get(name)
    if (!list?.length || !this.ready) return
    const c = this.line!.ctx,
      to = this.at(p, ref, follow),
      s = c.createBufferSource(),
      g = c.createGain()
    s.buffer = list[Math.floor(Math.random() * list.length)]
    s.playbackRate.value = rate * (0.95 + Math.random() * 0.1)
    g.gain.value = gain
    s.connect(g).connect(to.input)
    s.start()
    s.onended = () => to.close()
  }

  /** 雀。p は鳥の位置そのものを渡す（飛んでいく間、音も一緒に動く）。 */
  bird(type: 'flutter' | 'chirp' | 'alarm', p: Vector3, power: number): void {
    const t = this.line?.ctx.currentTime ?? 0
    if (type === 'flutter') {
      this.play('wing', p, 0.42 * power, 1.4, 1, true)
      return
    }
    if (type === 'chirp') {
      if (t - this.lastChirp < 0.16) return
      this.lastChirp = t
    }
    this.play(type === 'alarm' ? 'alarm' : Math.random() < 0.3 ? 'pair' : 'call', p, (type === 'alarm' ? 0.26 : 0.24) * power, 2.2, 1, true)
  }

  /** 姿の見えない遠くの鳥。環境音の録音にいる鳥より小さく、低い声や短い声を選んで重ならないようにする。 */
  distant(d: VoiceDef): void {
    const p = new Vector3(...d.at)
    if (d.kind === 'dove') this.play('dove', p, 0.13, 12)
    else if (d.kind === 'tit') this.play('tit', p, 0.075, 12)
    else {
      const n = 1 + Math.floor(Math.random() * 4)
      for (let i = 0, t = 0; i < n; i++, t += 280 + Math.random() * 700)
        setTimeout(() => this.play(Math.random() < 0.35 ? 'pair' : 'call', p, 0.09 + 0.03 * Math.random(), 12), t)
    }
  }

  /** 物がぶつかる・転がる。tag はぶつかった面、pitch は音の高さの倍率。 */
  hit(what: string, tag: Tag, p: Vector3, speed: number, rolling = false, pitch = 1): void {
    const v = VOICES[what]
    if (!v || !this.ready) return
    const c = this.line!.ctx,
      noise = this.line!.noise,
      power = rolling ? Math.min(0.1, 0.03 + speed * 0.035) : Math.min(1, speed / v.full) ** 1.25
    if (power / (1 + this.ear.distanceTo(p) / 1.5) < 0.004) return
    const t = c.currentTime,
      soft = GROUND[tag].ring,
      to = this.at(p.clone(), 1.5),
      tune = pitch * (0.95 + Math.random() * 0.1)
    const env = (g: number, d: number) => {
      const n = c.createGain()
      n.gain.setValueAtTime(Math.max(g, 1e-4), t)
      n.gain.exponentialRampToValueAtTime(1e-4, t + d * 5)
      n.connect(to.input)
      return n
    }
    // 当たる場所で響き方が変わるよう、毎回それぞれの強さを変える。強く当たるほど高い響きが増える
    for (const [i, [hz, g, d]] of v.modes.entries()) {
      const o = c.createOscillator(),
        a = g * power * soft * (0.45 + Math.random() * 1.1) * (0.55 + 0.45 * power) ** (i * 0.7) * 1.6,
        k = d * (0.7 + 0.5 * power) * (0.5 + 0.5 * soft)
      o.frequency.value = hz * tune * (1 + (Math.random() - 0.5) * 0.02)
      o.connect(env(a, k))
      o.start(t)
      o.stop(t + k * 5 + 0.02)
    }
    const burst = (type: BiquadFilterType, hz: number, g: number, d: number) => {
      const s = c.createBufferSource(),
        b = c.createBiquadFilter()
      s.buffer = noise
      b.type = type
      b.frequency.value = hz
      s.connect(b).connect(env(g * power * 1.5, d))
      s.start(t, Math.random() * 3, d * 5 + 0.02)
    }
    if (!rolling) burst('lowpass', v.thudHz * tune * (0.8 + 0.4 * power), v.thud, 0.012 + 0.012 * power)
    burst('bandpass', v.clickHz * tune, v.click * (0.4 + 0.6 * soft), 0.004 + 0.003 * power)
    setTimeout(() => to.close(), 1800)
  }

  /** 焼き物が割れる。speed はぶつかった速さ（m/s）、rate は音の高さで、厚い鉢ほど低い。 */
  smash(p: Vector3, speed: number, rate: number): void {
    this.play('break', p.clone(), Math.min(1.1, 0.55 + speed * 0.1), 1.6, rate)
  }

  /** 家の中の人の音。壁と戸を通るので、高い音は届かない。 */
  indoors(s: Indoor): void {
    const { at, in: into } = s.door,
      far = s.type === 'step' ? s.far : 0.05,
      p = new Vector3(at[0] + into[0] * far, at[1] + (s.type === 'step' ? 0.1 : 0.9), at[2] + into[1] * far)
    if (s.type === 'open') this.play('open', p, 0.42, 2.2, 0.95)
    // 閉めるときは、そっと
    else if (s.type === 'shut') this.play('shut', p, 0.2, 2.2, 0.88)
    else this.tread(p, 0.34)
  }

  /** 家の中の足音を 1 歩。録音には、8 歩ぶんが 0.5 秒おきに並んでいる。 */
  private tread(p: Vector3, gain: number): void {
    const b = this.bank.get('steps')?.[0]
    if (!b || !this.ready) return
    const c = this.line!.ctx,
      to = this.at(p, 2.4),
      s = c.createBufferSource(),
      wall = c.createBiquadFilter(),
      g = c.createGain()
    s.buffer = b
    s.playbackRate.value = 0.86 + 0.08 * Math.random()
    wall.type = 'lowpass'
    wall.frequency.value = 520
    g.gain.value = gain * (0.85 + 0.3 * Math.random())
    s.connect(wall).connect(g).connect(to.input)
    s.start(0, Math.floor(Math.random() * 8) * 0.5, 0.48)
    s.onended = () => to.close()
  }

  /** 面をはたいた音。name は touch.ts の sound。同じ所でも少しずつ変え、場所が変わると高さも変わる。 */
  tap(name: string, p: Vector3): void {
    const spot = Math.abs((Math.sin(Math.round(p.x * 1.5) * 12.9 + Math.round(p.y * 2) * 4.1 + Math.round(p.z * 1.5) * 78.2) * 43758.5) % 1)
    if (name === 'leaves') this.play('rustle', p.clone(), 0.32 + 0.12 * Math.random(), 1.4, 0.9 + 0.25 * spot)
    else if (name === 'cloth') this.flap(p, 0.25 + 0.15 * Math.random())
    else this.hit(name, 'concrete', p, 1.9 + 1.1 * Math.random(), false, 0.86 + 0.28 * spot)
  }

  /** 町の仕掛けの音（gadgets.ts の sound）。pitch は、強さによる高さの違い。 */
  gadget(name: string, p: Vector3, gain: number, pitch = 1): void {
    this.play(name, p.clone(), gain * (0.85 + 0.15 * Math.random()), 2, pitch)
  }

  /** 大きな布がはためく。power は 0〜1。 */
  flap(p: Vector3, power: number): void {
    this.play('flap', p.clone(), 0.2 + 0.6 * power, 1.6, 1.15 - 0.25 * power)
  }

  /** 葉がつぶれる。power は 0〜1。 */
  crunch(p: Vector3, power: number): void {
    this.play('crunch', p.clone(), 0.25 + 0.75 * power, 1.5, 1.12 - 0.2 * power)
  }

  /** 草をかき分ける。power は進む勢い（0〜1）。 */
  brush(p: Vector3, power: number): void {
    this.play('rustle', p.clone(), 0.05 + 0.2 * power, 1.2, 1.1 - 0.22 * power + 0.16 * Math.random())
  }

  /** 砂利を踏む。power は 0〜1。 */
  grit(p: Vector3, power: number): void {
    this.play('grit', p.clone(), 0.05 + 0.2 * power, 1.3, 1.08 - 0.16 * power)
  }

  /** 前足で土をかく。 */
  scratch(p: Vector3): void {
    this.play('grit', p.clone(), 0.24, 1.3, 0.55 + 0.1 * Math.random())
  }

  /** 壁で爪をとぐ 1 かき。3 本の爪が少しずつずれて掛かり、細かく引っかかりながら滑り落ちる。 */
  claw(p: Vector3, tag: Tag): void {
    if (!this.ready) return
    const { ctx, noise } = this.line!,
      to = this.at(p, 1.2),
      t = ctx.currentTime,
      len = 0.12 + Math.random() * 0.02,
      hz = GROUND[tag].footfall.scratchHz * (0.9 + 0.2 * Math.random())
    for (let i = 0; i < 3; i++) {
      const s = ctx.createBufferSource(),
        b = ctx.createBiquadFilter(),
        g = ctx.createGain(),
        start = t + i * 0.007,
        curve = new Float32Array(48)
      s.buffer = noise
      b.type = 'bandpass'
      b.Q.value = 1.6
      b.frequency.setValueAtTime(hz * (0.24 + 0.34 * i), start)
      b.frequency.exponentialRampToValueAtTime(hz * (0.16 + 0.24 * i), start + len)
      curve[1] = 0.17
      for (let j = 2; j < curve.length - 1; j++) curve[j] = (0.018 + 0.14 * Math.random() ** 2) * Math.min(1, (curve.length - j) / 14)
      g.gain.setValueCurveAtTime(curve, start, len)
      s.connect(b).connect(g).connect(to.input)
      s.start(start, Math.random() * 3, len)
      if (i === 2) s.onended = to.close
    }
  }

  /** 生乾きのコンクリートから足を抜く。power は踏む強さ（0〜1）。 */
  squelch(p: Vector3, power: number): void {
    this.play('squelch', p.clone(), 0.1 + 0.16 * power, 1.2)
  }

  /** 物が面をこする。speed（m/s）が 0 なら黙る。毎フレーム呼ぶ。 */
  scrape(what: string, tag: Tag, p: Vector3, speed: number): void {
    if (!this.ready) return
    const c = this.line!.ctx,
      t = c.currentTime
    if (speed > 0.004 && !this.rub) {
      // ざらつく低い音と、底がきしむ高い音。物の響きで、陶器か金物かが分かる
      const to = this.at(p, 1.2, true),
        s = c.createBufferSource(),
        g = c.createGain(),
        hz = VOICES[what]?.modes[0]?.[0] ?? 500,
        band = (f: number, q: number, v: number) => {
          const b = c.createBiquadFilter(),
            k = c.createGain()
          b.type = 'bandpass'
          b.frequency.value = f
          b.Q.value = q
          k.gain.value = v
          s.connect(b).connect(k).connect(g)
        }
      band(260, 0.7, 0.8)
      band(Math.min(hz * 2, 1700), 2.5, 0.5 * GROUND[tag].ring)
      band(3300, 0.8, 0.16 * GROUND[tag].ring)
      s.buffer = this.line!.noise
      s.loop = true
      s.playbackRate.value = 0.62
      g.gain.value = 0
      g.connect(to.input)
      s.start(t, Math.random() * 3)
      this.rub = { gain: g.gain, stop: () => (s.stop(), to.close()) }
    }
    if (!this.rub) return
    // 細かく引っかかりながら滑るので、大きさも揺れる
    this.rub.gain.setTargetAtTime(0.5 * Math.min(1, speed / 0.09) * (0.55 + 0.9 * Math.random()), t, 0.018)
    this.hushed = speed > 0.004 ? 0 : this.hushed + 1
    if (this.hushed > 40) {
      this.rub.stop()
      this.rub = null
    }
  }
  private rub: { gain: AudioParam; stop: () => void } | null = null
  /** こする音が止まってからのコマ数。 */
  private hushed = 0

  purr(x: number): void {
    const l = this.line
    if (l && this.purring) this.purring.gain.setTargetAtTime(0.28 * x ** 1.4, l.ctx.currentTime, 0.12)
  }
}
const EAR = new Vector3()
function move(n: PannerNode, p: Vector3, t: number): void {
  n.positionX.setTargetAtTime(p.x, t, 0.012)
  n.positionY.setTargetAtTime(p.y, t, 0.012)
  n.positionZ.setTargetAtTime(p.z, t, 0.012)
}
