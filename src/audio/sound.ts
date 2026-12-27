import type { Cat, CatEvent } from '../core/cat'
import { read } from '../core/files'
import { GROUND, type Tag } from '../core/ground'

const VOICES = ['meow1', 'meow2', 'meow3', 'meow4', 'meow5', 'meow6', 'meow7', 'meow8', 'trill']

/** 音。曲と環境音は録音、足音・風・跳躍はその場で合成する。 */
export class Sound {
  volume = 0.8
  /** 昼寝で、まわりの音が遠くなる度合い（0〜1）。 */
  distant = 0
  /** 大きな音の後、鳥や虫の声が消えている度合い（0〜1）。 */
  hush = 0
  private readonly ctx = new AudioContext({ latencyHint: 'interactive' })
  private readonly master: GainNode
  /** 昼寝の間、まわりの音をこもらせる。 */
  private readonly farPass: BiquadFilterNode
  private readonly dry: GainNode
  /** 鳥や虫の声の録音。 */
  private readonly air: GainNode
  private readonly bgm: GainNode
  private readonly bgmPass: BiquadFilterNode
  private readonly wind: GainNode
  private readonly windPass: BiquadFilterNode
  private readonly noise: AudioBuffer
  private readonly clips = new Map<string, AudioBuffer>()
  private lastMeow = -9
  /** 同じ声が続かないよう、ひと回りしてから混ぜ直す。 */
  private bag: string[] = []
  private quiet = 0
  private nextIdle = 30

  constructor() {
    const c = this.ctx
    this.master = c.createGain()
    this.master.gain.value = 0
    const limit = c.createDynamicsCompressor()
    limit.threshold.value = -9
    limit.ratio.value = 8
    limit.attack.value = 0.004
    limit.release.value = 0.2
    this.farPass = c.createBiquadFilter()
    this.farPass.type = 'lowpass'
    this.farPass.frequency.value = 20000
    this.farPass.connect(this.master).connect(limit).connect(c.destination)
    this.noise = c.createBuffer(1, c.sampleRate * 4, c.sampleRate)
    const d = this.noise.getChannelData(0)
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1
    // 路地の壁に跳ね返る、ごく短い響き
    this.dry = c.createGain()
    const ir = c.createBuffer(2, Math.floor(c.sampleRate * 0.42), c.sampleRate),
      room = c.createConvolver(),
      wet = c.createGain()
    for (let k = 0; k < 2; k++) {
      const r = ir.getChannelData(k)
      for (let i = 0; i < r.length; i++) {
        const t = i / c.sampleRate
        r[i] = (Math.random() * 2 - 1) * Math.exp(-t * 15) * (t < 0.006 ? 0 : 0.5)
      }
    }
    room.buffer = ir
    wet.gain.value = 0.3
    this.dry.connect(this.farPass)
    this.dry.connect(room).connect(wet).connect(this.farPass)
    this.air = c.createGain()
    this.air.connect(this.farPass)
    this.bgm = c.createGain()
    this.bgm.gain.value = 0
    this.bgmPass = c.createBiquadFilter()
    this.bgmPass.type = 'lowpass'
    this.bgmPass.frequency.value = 900
    this.bgm.connect(this.bgmPass).connect(this.farPass)
    this.wind = c.createGain()
    this.wind.gain.value = 0
    this.windPass = c.createBiquadFilter()
    this.windPass.type = 'bandpass'
    this.windPass.Q.value = 0.55
    const air = c.createBufferSource()
    air.buffer = this.noise
    air.loop = true
    air.connect(this.windPass).connect(this.wind).connect(this.farPass)
    air.start()
  }

  async load(): Promise<void> {
    await Promise.all(
      ['bgm', 'ambience', ...VOICES].map(async (n) => {
        this.clips.set(n, await this.ctx.decodeAudioData(await (await read(`audio/${n}.opus`)).arrayBuffer()))
      }),
    )
    this.loop('ambience', this.air, 0.85, 3)
    this.loop('bgm', this.bgm, 1, 4)
  }

  /** 遊びの音（play/noises.ts）に貸す出口。out は路地の響きがつき、near は耳もとで鳴る。 */
  get line(): { ctx: AudioContext; out: AudioNode; near: AudioNode; noise: AudioBuffer } {
    return { ctx: this.ctx, out: this.dry, near: this.master, noise: this.noise }
  }
  state(): AudioContextState {
    return this.ctx.state
  }
  resume(): void {
    void this.ctx.resume()
  }

  /** 終わりと始まりを重ねて、切れ目なく繰り返す。 */
  private loop(name: string, out: AudioNode, gain: number, fade: number): void {
    const b = this.clips.get(name)
    if (!b) return
    const play = (at: number) => {
      const s = this.ctx.createBufferSource(),
        g = this.ctx.createGain(),
        end = at + b.duration
      s.buffer = b
      g.gain.setValueAtTime(0, at)
      g.gain.linearRampToValueAtTime(gain, at + fade)
      g.gain.setValueAtTime(gain, end - fade)
      g.gain.linearRampToValueAtTime(0, end)
      s.connect(g).connect(out)
      s.start(at)
      s.onended = () => g.disconnect()
      const next = end - fade
      const arm = () => {
        if (this.ctx.currentTime > next - 2) play(Math.max(next, this.ctx.currentTime + 0.05))
        else setTimeout(arm, 500)
      }
      arm()
    }
    play(this.ctx.currentTime + 0.05)
  }

  private burst(
    t: number,
    type: BiquadFilterType,
    hz: number,
    q: number,
    gain: number,
    attack: number,
    decay: number,
    pan: number,
    to?: number,
  ): void {
    const c = this.ctx,
      s = c.createBufferSource(),
      f = c.createBiquadFilter(),
      g = c.createGain(),
      p = c.createStereoPanner()
    s.buffer = this.noise
    f.type = type
    f.frequency.setValueAtTime(hz, t)
    f.Q.value = q
    if (to) f.frequency.exponentialRampToValueAtTime(to, t + attack + decay)
    g.gain.setValueAtTime(0.0001, t)
    g.gain.linearRampToValueAtTime(gain, t + attack)
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay)
    p.pan.value = pan
    s.connect(f).connect(g).connect(p).connect(this.dry)
    s.start(t, Math.random() * 3, attack + decay + 0.05)
    s.onended = () => p.disconnect()
  }

  private touch(tag: Tag, power: number, pan: number, t = this.ctx.currentTime): void {
    const m = GROUND[tag].footfall,
      v = 0.9 + Math.random() * 0.2,
      c = this.ctx
    this.burst(t, 'lowpass', m.thudHz * v * (0.8 + power * 0.5), 0.8, m.thud * power * 0.62, 0.002, 0.035 + power * 0.035, pan)
    this.burst(t + 0.004, 'bandpass', m.scratchHz * v, 0.7, m.scratch * power * 0.42, m.tail * 0.25, m.tail * (1 + power), pan)
    for (const [hz, gain, decay] of m.modes) {
      const o = c.createOscillator(),
        g = c.createGain(),
        p = c.createStereoPanner()
      o.frequency.value = hz * v * (1 + (Math.random() - 0.5) * 0.03)
      g.gain.setValueAtTime(gain * power * 0.55, t)
      g.gain.exponentialRampToValueAtTime(0.0001, t + decay * (1 + power * 1.4))
      p.pan.value = pan
      o.connect(g).connect(p).connect(this.dry)
      o.start(t)
      o.stop(t + decay * (1 + power * 1.4) + 0.02)
      o.onended = () => p.disconnect()
    }
  }

  event(e: CatEvent): void {
    if (this.ctx.state !== 'running') return
    const t = this.ctx.currentTime
    if (e.type === 'step') this.touch(e.tag, e.strength * (e.foot < 2 ? 0.55 : 0.42), e.foot % 2 ? 0.18 : -0.18)
    else if (e.type === 'land') {
      // 前足が左右わずかにずれて着き、後ろ足が重く追いつく
      const p = Math.min(1.35, 0.22 + e.speed * 0.13)
      if (e.part === 'fore') {
        this.touch(e.tag, p, -0.14)
        this.touch(e.tag, p * 0.75, 0.14, t + 0.021)
      } else {
        this.touch(e.tag, p * 0.85, 0)
        this.burst(t, 'lowpass', 130, 0.8, 0.16 * p, 0.006, 0.09, 0)
      }
    } else if (e.type === 'grab') {
      this.touch(e.tag, 0.5, -0.1)
      this.touch(e.tag, 0.42, 0.1, t + 0.03)
      this.scratch(t + 0.02, 3)
    } else if (e.type === 'leap') {
      this.burst(t, 'lowpass', 240, 0.8, 0.1 + 0.16 * e.power, 0.004, 0.06, 0)
      this.scratch(t, 2)
      if (e.power > 0.75 && Math.random() < 0.14) this.voice('trill', 0.3)
    } else if (e.type === 'climb') {
      if (e.tag === 'bark') {
        this.touch('bark', 0.55, Math.random() < 0.5 ? -0.16 : 0.16)
        this.scratch(t + 0.03, 3)
      } else this.scratch(t, 4)
    } else if (e.type === 'bump') this.burst(t, 'lowpass', 190, 0.7, Math.min(0.7, e.speed * 0.07), 0.003, 0.1, 0)
  }

  /** 爪が面をひっかく音。 */
  private scratch(t: number, n: number): void {
    for (let i = 0; i < n; i++)
      this.burst(
        t + i * 0.034 + Math.random() * 0.012,
        'highpass',
        2600 + Math.random() * 1600,
        0.6,
        0.045,
        0.002,
        0.016,
        (i % 2 ? 1 : -1) * 0.15,
      )
  }

  /** 9 種類の声から、ひと回りするまで同じものを選ばずに鳴く。 */
  meow(): void {
    if (!this.bag.length) {
      this.bag = [...VOICES]
      for (let i = this.bag.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[this.bag[i], this.bag[j]] = [this.bag[j], this.bag[i]]
      }
    }
    if (this.voice(this.bag[this.bag.length - 1], 0.55)) this.bag.pop()
  }

  private voice(name: string, gain: number): boolean {
    const t = this.ctx.currentTime,
      b = this.clips.get(name)
    if (!b || t < this.lastMeow) return false
    // 同じ猫の声に聞こえる範囲で、高さと強さをわずかに変える
    const s = this.ctx.createBufferSource(),
      g = this.ctx.createGain(),
      rate = 0.97 + Math.random() * 0.07
    s.buffer = b
    s.playbackRate.value = rate
    g.gain.value = gain * (0.85 + Math.random() * 0.3)
    s.connect(g).connect(this.dry)
    s.start()
    this.lastMeow = t + (b.duration / rate) * 0.9
    return true
  }

  /** 毎フレーム呼ぶ。on は遊んでいるか（止まっている間は小さく鳴らす）、dt は遊びの時間。 */
  update(cat: Cat, on: boolean, dt: number): void {
    // 長くじっとしていると、思い出したように鳴く（うとうとしている間は鳴かない）
    this.quiet = on && this.distant < 0.1 && cat.speed < 0.2 && cat.mode === 'ground' ? this.quiet + dt : 0
    if (this.quiet > this.nextIdle) {
      this.quiet = 0
      this.nextIdle = 35 + Math.random() * 50
      this.meow()
    }
    const t = this.ctx.currentTime,
      v = Math.hypot(cat.speed, cat.vel.y),
      rush = Math.min(1, Math.max(0, (v - 2.5) / 8)),
      set = (p: AudioParam, x: number, k: number) => p.setTargetAtTime(x, t, k)
    set(this.master.gain, on ? this.volume ** 1.6 : 0.12 * this.volume, 0.12)
    set(this.wind.gain, 0.34 * rush ** 1.7 * (cat.mode === 'air' ? 1.25 : 1), 0.09)
    set(this.windPass.frequency, 260 + 950 * rush, 0.1)
    // 歩いている間は曲を遠く小さく、勢いに乗るほど近く明るく
    const lift = Math.min(1, cat.flow * 0.75 + rush * 0.45)
    set(this.bgm.gain, (0.13 + 0.33 * lift) * (1 - 0.45 * this.distant) * (1 - 0.75 * this.hush), this.hush > 0.5 ? 0.2 : 0.9)
    set(this.air.gain, 1 - 0.94 * this.hush, 0.08)
    set(this.bgmPass.frequency, 1100 * 14 ** lift, 0.7)
    set(this.farPass.frequency, 20000 * 0.026 ** this.distant, 0.05)
  }
}
