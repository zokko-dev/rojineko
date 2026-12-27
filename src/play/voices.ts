/** 遊びの音の波形をその場で作る。描画にも WebAudio にも触れないので、単体で書き出して確かめられる。 */
const { PI, abs, cos, exp, floor, max, min, random, sin, tanh } = Math
const TAU = PI * 2
const span = (a: number, b: number) => a + (b - a) * random()
const hump = (t: number) => (t <= 0 || t >= 1 ? 0 : sin(PI * t))

/** 決まった高さを通す、2 次の共鳴。 */
function ring(x: Float32Array, rate: number, hz: number, q: number): Float32Array {
  const w = (TAU * hz) / rate,
    a = sin(w) / (2 * q),
    b0 = a / (1 + a),
    a1 = (-2 * cos(w)) / (1 + a),
    a2 = (1 - a) / (1 + a),
    y = new Float32Array(x.length)
  let x1 = 0,
    x2 = 0,
    y1 = 0,
    y2 = 0
  for (let i = 0; i < x.length; i++) {
    const v = b0 * (x[i] - x2) - a1 * y1 - a2 * y2
    x2 = x1
    x1 = x[i]
    y2 = y1
    y1 = v
    y[i] = v
  }
  return y
}
function level(x: Float32Array, peak: number): Float32Array {
  let m = 1e-9
  for (const v of x) m = max(m, abs(v))
  for (let i = 0; i < x.length; i++) x[i] *= peak / m
  return x
}

/** スズメの「チュン」。山なりに上がって落ちる高い声に、倍音が重なる。 */
export function chirp(rate: number, kind: 'call' | 'pair' | 'alarm'): Float32Array {
  const n = kind === 'call' ? 1 : kind === 'pair' ? 2 : 4 + floor(random() * 3),
    out = new Float32Array(floor(rate * (kind === 'alarm' ? 0.75 : 0.34)))
  const base = span(3000, 3700)
  let at = 0.004
  for (let k = 0; k < n; k++) {
    const len = kind === 'alarm' ? span(0.045, 0.07) : span(0.07, 0.115),
      top = base * span(1.35, 1.6),
      low = base * (kind === 'alarm' ? 0.72 : span(0.75, 0.95)),
      skew = span(0.25, 0.42),
      rough = kind === 'alarm' ? 0.55 : 0.12,
      buzz = span(170, 230)
    let ph = 0
    for (let i = 0; i < len * rate; i++) {
      const t = i / (len * rate),
        up = t < skew ? 1 - (1 - t / skew) ** 2 : 1 - ((t - skew) / (1 - skew)) ** 1.5,
        f = low + (top - low) * up
      ph += (TAU * f) / rate
      const env = min(1, t * 14) * (1 - t) ** 0.8 * (1 - rough * (0.5 + 0.5 * sin((TAU * buzz * i) / rate))),
        j = floor(at * rate) + i
      if (j < out.length)
        out[j] += env * (sin(ph) + 0.3 * sin(2 * ph + 0.6) + 0.07 * sin(3 * ph)) * (kind === 'alarm' ? 0.8 : 1) * (1 - k * 0.12)
    }
    at += len + (kind === 'alarm' ? span(0.03, 0.055) : span(0.05, 0.08))
  }
  return level(out, 0.8)
}

/** 高さが from から to へ移る、澄んだひと声を足す。 */
function tone(
  out: Float32Array,
  rate: number,
  at: number,
  len: number,
  from: number,
  to: number,
  gain: number,
  over: number,
  rough = 0,
  buzz = 30,
): void {
  let ph = 0
  for (let i = 0, j = floor(at * rate); i < len * rate && j < out.length; i++, j++) {
    const t = i / (len * rate),
      f = from + (to - from) * t
    ph += (TAU * f) / rate
    out[j] +=
      gain *
      min(1, t * 7, (1 - t) * 4) ** 1.3 *
      (1 - rough * (0.5 + 0.5 * sin((TAU * buzz * i) / rate))) *
      (sin(ph) + over * sin(2 * ph + 0.4))
  }
}

/** キジバトの「デデッ ポッポー」。低くこもった 4 つの音を 1 組にして、3〜5 回繰り返す。 */
export function dove(rate: number): Float32Array {
  const n = 3 + floor(random() * 3),
    beat = span(1.62, 1.78),
    f = span(0.96, 1.05),
    out = new Float32Array(floor(rate * (n * beat + 0.2)))
  for (let k = 0; k < n; k++) {
    const t = 0.02 + k * beat,
      g = k === 0 ? 0.7 : 1
    tone(out, rate, t, 0.17, 418 * f, 440 * f, 0.62 * g, 0.22, 0.6, 34)
    tone(out, rate, t + 0.25, 0.22, 452 * f, 430 * f, 0.75 * g, 0.2, 0.45, 32)
    tone(out, rate, t + 0.62, 0.21, 548 * f, 535 * f, 0.9 * g, 0.1)
    tone(out, rate, t + 0.96, 0.4, 545 * f, 498 * f, g, 0.09)
  }
  return level(out, 0.8)
}

/** シジュウカラの「ツピ、ツピ、ツピ」。高く短い音と、少し低く長い音の組。 */
export function tit(rate: number): Float32Array {
  const n = 4 + floor(random() * 4),
    beat = span(0.29, 0.34),
    hi = span(5700, 6300),
    lo = span(3900, 4300),
    out = new Float32Array(floor(rate * (n * beat + 0.1)))
  for (let k = 0; k < n; k++) {
    const t = 0.01 + k * beat
    tone(out, rate, t, 0.058, hi * 1.03, hi * 0.97, 0.7, 0.03)
    tone(out, rate, t + 0.085, 0.125, lo * 1.02, lo * 0.985, 1, 0.05)
  }
  return level(out, 0.8)
}

/** 1 羽の羽音。羽ばたきの数だけ空気を打つ。 */
export function flutter(rate: number): Float32Array {
  const len = 1.25,
    x = new Float32Array(floor(rate * len)),
    loud = span(0.6, 1)
  let t = 0,
    hz = span(20, 23)
  for (let k = 0; k < 17 && t < len - 0.05; k++) {
    const wide = span(0.018, 0.026),
      g = loud * (k < 2 ? 1.1 : 1) * exp(-t * 2.9)
    for (let i = 0; i < wide * rate; i++) {
      const u = i / (wide * rate),
        j = floor(t * rate) + i
      if (j < x.length) x[j] += (random() * 2 - 1) * g * min(1, u * 5) * (1 - u) ** 1.4
    }
    // 翼が前で打ち合う、小さな「ぱたっ」
    if (k < 5)
      for (let i = 0; i < 0.004 * rate; i++) {
        const j = floor((t + 0.006) * rate) + i
        if (j < x.length) x[j] += (random() * 2 - 1) * g * 1.3 * exp(-i / (0.0009 * rate))
      }
    t += 1 / hz
    hz = max(14.5, hz - 0.45)
  }
  const lo = ring(x, rate, span(520, 700), 0.6),
    hi = ring(x, rate, span(1900, 2600), 0.55)
  return level(
    x.map((_, i) => lo[i] * 0.9 + hi[i] * 0.55),
    0.8,
  )
}

/** 葉や草をはたく「かさっ」。乾いた細かいこすれが、2〜3 回に分かれて鳴る。 */
export function rustle(rate: number): Float32Array {
  const x = new Float32Array(floor(rate * 0.5)),
    n = 26 + floor(random() * 14),
    waves = [0.004, span(0.07, 0.11), span(0.17, 0.24)]
  for (let k = 0; k < n; k++) {
    const w = floor(random() * waves.length),
      at = waves[w] + random() ** 1.5 * 0.1,
      wide = span(0.002, 0.011),
      g = random() ** 1.6 * 0.72 ** w
    for (let i = 0, j = floor(at * rate); i < wide * rate && j < x.length; i++, j++)
      x[j] += (random() * 2 - 1) * g * hump(i / (wide * rate))
  }
  const parts: [number, number, number][] = [
      [span(1700, 2300), 0.6, 0.6],
      [span(4200, 5400), 0.55, 1],
      [span(7600, 9000), 0.7, 0.55],
    ],
    out = new Float32Array(x.length)
  for (const [hz, q, g] of parts) {
    const y = ring(x, rate, hz, q)
    for (let i = 0; i < out.length; i++) out[i] += y[i] * g
  }
  return level(out, 0.7)
}

/** 干した布をはたく「ばふっ」。こもった空気の音のあと、布のすれる音が波打って消える。 */
export function flap(rate: number): Float32Array {
  const len = 0.9,
    puff = new Float32Array(floor(rate * len)),
    rub = new Float32Array(puff.length),
    beats = [0.004, span(0.16, 0.2), span(0.36, 0.44), span(0.58, 0.68)]
  for (const [k, at] of beats.entries())
    for (let i = floor(at * rate); i < puff.length; i++) {
      const t = i / rate - at,
        g = 0.62 ** k * (random() * 2 - 1)
      puff[i] += g * min(1, t * 90) * exp(-t * 26)
      rub[i] += g * min(1, t * 40) * exp(-t * 12)
    }
  const parts: [Float32Array, number, number, number][] = [
      [puff, span(120, 160), 0.8, 1.6],
      [puff, span(330, 420), 0.7, 0.9],
      [rub, span(1100, 1500), 0.5, 0.3],
      [rub, span(3200, 4200), 0.5, 0.16],
    ],
    out = new Float32Array(puff.length)
  for (const [x, hz, q, g] of parts) {
    const y = ring(x, rate, hz, q)
    for (let i = 0; i < out.length; i++) out[i] += y[i] * g
  }
  return level(out, 0.8)
}

/**
 * 葉物をつぶす「グシャッ」。水気のある葉脈が、短い間に次々と折れる。
 * 折れる音は 1〜3 ミリ秒の硬い粒で、はじめに集まり、まばらになって終わる。下に、玉がへこむ低い音を敷く。
 */
export function crunch(rate: number): Float32Array {
  const len = span(0.36, 0.48),
    snap = new Float32Array(floor(rate * len)),
    wet = new Float32Array(snap.length),
    body = new Float32Array(snap.length)
  // 大きく 2〜3 回に分かれてつぶれる
  const waves = Array.from({ length: 2 + floor(random() * 2) }, (_, k) => [0.006 + k * span(0.045, 0.085), 1 - k * 0.24] as const)
  for (const [at, loud] of waves) {
    const n = 34 + floor(random() * 18)
    for (let k = 0; k < n; k++) {
      const t = at - Math.log(1 - random() * 0.98) * 0.026,
        g = loud * random() ** 2.2 * exp(-(t - at) * 9),
        wide = span(0.0005, 0.0026),
        j = floor(t * rate)
      for (let i = 0; i < wide * rate * 4 && j + i < snap.length; i++) snap[j + i] += (random() * 2 - 1) * g * exp(-i / (wide * rate))
    }
    for (let i = floor(at * rate); i < body.length; i++) {
      const t = i / rate - at
      body[i] += loud * (random() * 2 - 1) * min(1, t * 500) * exp(-t * 34)
      wet[i] += loud * (random() * 2 - 1) * min(1, t * 160) * exp(-t * 21)
    }
  }
  const parts: [Float32Array, number, number, number][] = [
      [snap, span(950, 1300), 0.8, 1.0],
      [snap, span(2300, 3100), 0.7, 1.25],
      [snap, span(5200, 6800), 0.6, 0.75],
      [body, span(150, 210), 0.9, 1.5],
      [wet, span(1500, 2100), 0.6, 0.16],
    ],
    out = new Float32Array(snap.length)
  for (const [x, hz, q, g] of parts) {
    const y = ring(x, rate, hz, q)
    for (let i = 0; i < out.length; i++) out[i] += y[i] * g
  }
  const fade = 0.03 * rate
  for (let i = 0; i < out.length; i++) out[i] = tanh(out[i] * 1.5) * min(1, (out.length - i) / fade)
  return level(out, 0.85)
}

/** 生乾きのコンクリートから足を抜く、湿った短い音。細かい泡がはじけながら、すき間が開くにつれて高くなる。 */
export function squelch(rate: number): Float32Array {
  const len = span(0.13, 0.19),
    n = floor(rate * len),
    pops = new Float32Array(n),
    suck = new Float32Array(n)
  for (let k = 0; k < 26; k++) {
    const j = floor(random() ** 0.8 * n * 0.85),
      g = random() ** 1.6
    for (let i = 0; i < rate * 0.0016 && j + i < n; i++) pops[j + i] += g * (random() * 2 - 1) * exp((-i / rate) * 1900)
  }
  for (let i = 0; i < n; i++) suck[i] = (random() * 2 - 1) * hump(i / n) ** 1.5
  // 高さを変えていくため、低い響きと高い響きを、時間でつなぐ
  const [a, b, c, d] = [
      ring(suck, rate, span(420, 520), 2.2),
      ring(suck, rate, span(1050, 1300), 2.6),
      ring(pops, rate, 900, 3),
      ring(pops, rate, 2100, 2.4),
    ],
    out = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const t = i / n
    out[i] = (a[i] * (1 - t) + b[i] * t * 0.7) * 0.8 + (c[i] * (1 - t) + d[i] * t) * 1.3
    out[i] *= min(1, (n - i) / (0.012 * rate))
  }
  return level(out, 0.8)
}

/** 砂利を踏む音。小石どうしがこすれる、乾いた細かい音の集まり。 */
export function grit(rate: number): Float32Array {
  const len = span(0.16, 0.24),
    n = floor(rate * len),
    clicks = new Float32Array(n)
  for (let k = 0; k < 90; k++) {
    const t = -Math.log(1 - random() * 0.97) * 0.045,
      j = floor(t * rate),
      g = random() ** 2 * exp(-t * 7),
      wide = span(0.0002, 0.0009)
    for (let i = 0; i < wide * rate * 4 && j + i < n; i++) clicks[j + i] += (random() * 2 - 1) * g * exp(-i / (wide * rate))
  }
  const low = ring(clicks, rate, span(900, 1300), 0.8),
    mid = ring(clicks, rate, span(2400, 3200), 1),
    high = ring(clicks, rate, span(5200, 6800), 0.8),
    out = new Float32Array(n)
  for (let i = 0; i < n; i++) out[i] = (low[i] * 0.9 + mid[i] * 1.1 + high[i] * 0.7) * min(1, (n - i) / (0.02 * rate))
  return level(out, 0.8)
}

/** 喉を鳴らす音。吸う息と吐く息で速さと明るさが変わる、1 秒に 25 回ほどの脈。はじめと終わりが無音なので、そのまま繰り返せる。 */
export function purr(rate: number): Float32Array {
  const phases: [len: number, hz: number, loud: number, bright: number][] = []
  for (let k = 0; k < 3; k++) phases.push([span(1.15, 1.35), span(26, 27.5), 0.82, 0.55], [span(0.85, 1.0), span(23, 24.5), 1, 1])
  const gap = 0.07,
    len = phases.reduce((s, p) => s + p[0] + gap, 0),
    hit = new Float32Array(floor(rate * len)),
    air = new Float32Array(hit.length)
  let at = 0
  for (const [L, hz, loud, bright] of phases) {
    let t = 0
    while (t < L) {
      const env = min(1, t / 0.12, (L - t) / 0.16) ** 0.8 * loud * span(0.86, 1.1),
        j = floor((at + t) * rate)
      if (env > 0)
        for (let i = 0; i < 0.016 * rate && j + i < hit.length; i++) {
          const u = i / (0.016 * rate)
          hit[j + i] += env * hump(u * 1.6) * (u < 0.625 ? 1 : 0)
          air[j + i] += env * bright * (random() * 2 - 1) * (1 - u) ** 2
        }
      t += (1 / hz) * span(0.97, 1.03)
    }
    for (let i = 0; i < L * rate; i++) {
      const u = i / (L * rate),
        j = floor(at * rate) + i
      if (j < air.length) air[j] += (random() * 2 - 1) * 0.05 * bright * hump(u)
    }
    at += L + gap
  }
  const parts: [Float32Array, number, number, number][] = [
      [hit, 52, 1.2, 1.5],
      [hit, 118, 2.2, 1.3],
      [hit, 235, 2.6, 0.9],
      [air, 330, 1.6, 0.9],
      [air, 720, 1.4, 0.55],
      [air, 1500, 1.0, 0.22],
    ],
    out = new Float32Array(hit.length)
  for (const [x, hz, q, g] of parts) {
    const y = ring(x, rate, hz, q)
    for (let i = 0; i < out.length; i++) out[i] += y[i] * g
  }
  level(out, 1)
  for (let i = 0; i < out.length; i++) out[i] = tanh(out[i] * 1.6)
  return level(out, 0.85)
}

/** 減衰する共鳴の集まりを、x の at 秒から足す。modes は [高さ, 大きさ, 長さ(秒)]。 */
function strike(x: Float32Array, rate: number, at: number, gain: number, modes: number[][], tune = 1): void {
  const from = floor(at * rate)
  for (const [hz, g, long] of modes) {
    const w = (TAU * hz * tune * span(0.994, 1.006)) / rate,
      ph = span(0, TAU),
      n = min(x.length - from, floor(long * 7 * rate))
    for (let i = 0; i < n; i++) x[from + i] += gain * g * min(1, i / (0.0008 * rate)) * exp(-i / (long * rate)) * sin(w * i + ph)
  }
}
/** 短い雑音の当たりを、x の at 秒から足す。 */
function tick(x: Float32Array, rate: number, at: number, gain: number, long: number): void {
  const from = floor(at * rate)
  for (let i = 0; i < long * 7 * rate && from + i < x.length; i++) x[from + i] += gain * (random() * 2 - 1) * exp(-i / (long * rate))
}
/** 雑音を帯域ごとに通して重ねる。parts は [高さ, 鋭さ, 大きさ]。 */
function bands(x: Float32Array, rate: number, parts: number[][]): Float32Array {
  const out = new Float32Array(x.length)
  for (const [hz, q, g] of parts) {
    const y = ring(x, rate, hz, q)
    for (let i = 0; i < out.length; i++) out[i] += y[i] * g
  }
  return out
}

/** 障子紙が破れる「びりっ」。太鼓のように張った紙が鳴ってから、繊維の切れる細かい音が続く。 */
export function paper(rate: number): Float32Array {
  const x = new Float32Array(floor(rate * 0.42)),
    len = span(0.1, 0.24)
  let t = 0.012
  while (t < len) {
    tick(x, rate, t, span(0.25, 1) * (1 - (t / len) * 0.5), span(0.0006, 0.0022))
    t += span(0.0012, 0.006)
  }
  const out = bands(x, rate, [
    [span(1500, 2100), 0.6, 0.55],
    [span(3600, 4600), 0.5, 1],
    [span(7200, 9000), 0.6, 0.7],
  ])
  strike(out, rate, 0.003, 0.1, [
    [span(170, 215), 1, 0.03],
    [span(330, 390), 0.5, 0.018],
  ])
  return level(out, 0.75)
}

/** シャッターの「がしゃがしゃ」。羽根がつぎつぎにぶつかり、揺れがおさまるまで鳴り続ける。 */
export function shutter(rate: number): Float32Array {
  const x = new Float32Array(floor(rate * 1.7)),
    beat = span(0.075, 0.095)
  for (let k = 0; k < 13; k++)
    for (let j = 0; j < 7; j++) {
      const at = 0.003 + k * beat * span(0.94, 1.06) + random() ** 1.6 * 0.05,
        g = 0.79 ** k * span(0.3, 1)
      tick(x, rate, at, g, span(0.0015, 0.004))
    }
  const out = bands(x, rate, [
    [span(260, 320), 2.2, 1.1],
    [span(620, 760), 2.5, 0.9],
    [span(1350, 1600), 2, 0.8],
    [span(2900, 3500), 1.4, 0.7],
    [span(5600, 6600), 1, 0.4],
  ])
  strike(out, rate, 0.003, 0.05, [
    [74, 1, 0.1],
    [118, 0.8, 0.08],
  ])
  return level(out, 0.85)
}

/** 自動販売機の「どん」。大きな箱がこもって鳴り、中の缶がかたかた揺れる。 */
export function vend(rate: number): Float32Array {
  const x = new Float32Array(floor(rate * 0.9))
  strike(x, rate, 0.002, 1, [
    [62, 1, 0.09],
    [97, 0.8, 0.075],
    [158, 0.45, 0.06],
    [274, 0.25, 0.05],
    [431, 0.13, 0.05],
  ])
  tick(x, rate, 0.002, 0.35, 0.003)
  for (let k = 0; k < 9; k++)
    strike(x, rate, span(0.03, 0.34), 0.09 * 0.86 ** k, [
      [span(1500, 2100), 1, 0.02],
      [span(3000, 4100), 0.6, 0.014],
    ])
  return level(x, 0.85)
}

/** 鋳物の郵便ポストの「ごん」。厚い筒なので低く、尾を引く。 */
export function postbox(rate: number): Float32Array {
  const x = new Float32Array(floor(rate * 1.3))
  strike(x, rate, 0.002, 1, [
    [136, 1, 0.24],
    [221, 0.7, 0.2],
    [367, 0.5, 0.16],
    [592, 0.3, 0.12],
    [987, 0.18, 0.09],
    [1630, 0.08, 0.06],
  ])
  tick(x, rate, 0.002, 0.5, 0.002)
  return level(x, 0.8)
}

/** 計器の箱の「こん」。薄い板と、中の部品のふるえ。 */
export function box(rate: number): Float32Array {
  const x = new Float32Array(floor(rate * 0.45)),
    k = span(0.92, 1.1)
  strike(
    x,
    rate,
    0.002,
    1,
    [
      [240, 0.8, 0.05],
      [515, 0.7, 0.045],
      [910, 0.4, 0.035],
      [1720, 0.2, 0.022],
    ],
    k,
  )
  for (let i = 0; i < 5; i++) strike(x, rate, span(0.02, 0.14), 0.08, [[span(2300, 3400), 1, 0.01]])
  tick(x, rate, 0.002, 0.4, 0.002)
  return level(x, 0.7)
}

/** 呼び鈴の「ピンポン」。 */
export function chime(rate: number): Float32Array {
  const x = new Float32Array(floor(rate * 2.1)),
    bar = (hz: number, at: number) =>
      strike(x, rate, at, 1, [
        [hz, 1, 0.42],
        [hz * 2.01, 0.16, 0.2],
        [hz * 3.02, 0.1, 0.1],
        [hz * 5.4, 0.04, 0.04],
      ])
  bar(784, 0.004)
  bar(622, 0.46)
  // 小さなスピーカーを通した、細い音
  return level(
    bands(x, rate, [
      [760, 0.5, 1],
      [1900, 0.7, 0.4],
    ]),
    0.7,
  )
}

/** 呼び鈴に気付いて、家の奥で人が立ち、廊下を歩いてくる足音。壁ごしなので低く、こもる。 */
export function steps(rate: number): Float32Array {
  const x = new Float32Array(floor(rate * 3.4)),
    pace = span(0.4, 0.5)
  for (let k = 0; k < 6; k++) {
    const at = 0.05 + k * pace * span(0.95, 1.05),
      g = 0.35 + 0.1 * k
    strike(x, rate, at, g, [
      [span(68, 80), 1, 0.045],
      [span(120, 140), 0.5, 0.03],
    ])
    // 板のきしみ
    if (random() < 0.35) strike(x, rate, at + 0.08, g * 0.05, [[span(420, 620), 1, 0.05]])
  }
  return level(
    bands(x, rate, [
      [90, 0.6, 1],
      [240, 0.8, 0.35],
    ]),
    0.75,
  )
}

/** さい銭箱の中で、硬貨が 2、3 枚こすれて鳴る「ちゃりん」。 */
export function coins(rate: number): Float32Array {
  const x = new Float32Array(floor(rate * 0.95))
  strike(x, rate, 0.002, 0.5, [
    [168, 1, 0.05],
    [344, 0.6, 0.035],
  ])
  const n = 5 + floor(random() * 4)
  for (let k = 0; k < n; k++) {
    const hz = span(3600, 5600)
    strike(x, rate, 0.05 + random() ** 1.5 * 0.42, 0.3 * 0.85 ** k, [
      [hz, 1, 0.055],
      [hz * 1.63, 0.6, 0.04],
      [hz * 2.27, 0.35, 0.025],
    ])
  }
  return level(x, 0.7)
}

/** 拝殿の大きな鈴の「がらんがらん」。中の玉が転がって、胴の内側を何度も打つ。 */
export function bigbell(rate: number): Float32Array {
  const x = new Float32Array(floor(rate * 2.6)),
    body = [
      [412, 0.8, 0.16],
      [655, 1, 0.2],
      [1018, 0.7, 0.16],
      [1540, 0.5, 0.12],
      [2310, 0.3, 0.09],
      [3480, 0.16, 0.05],
    ]
  let t = 0.01,
    g = 0.7
  while (t < 1.9) {
    // 1 度の揺れで、玉が続けて 2〜4 回当たる
    const n = 2 + floor(random() * 3)
    for (let k = 0; k < n; k++) strike(x, rate, t + k * span(0.022, 0.045), g * span(0.4, 1), body, span(0.985, 1.015))
    t += span(0.15, 0.24)
    g *= 0.82
  }
  return level(x, 0.8)
}

/** 鉄の風鈴の「ちりーん」。2 つの近い高さがうなって、長く残る。 */
export function windbell(rate: number): Float32Array {
  const x = new Float32Array(floor(rate * 3.2)),
    hz = 2480,
    n = 2 + floor(random() * 3)
  let at = 0.004
  for (let k = 0; k < n; k++) {
    strike(x, rate, at, 0.75 ** k * span(0.6, 1), [
      [hz, 1, 0.7],
      [hz * 1.0022, 0.7, 0.8],
      [hz * 2.41, 0.28, 0.26],
      [hz * 4.1, 0.08, 0.08],
    ])
    at += span(0.16, 0.42)
  }
  return level(x, 0.55)
}

/** 水面をはたく「ぱしゃっ」。短いしぶきのあと、落ちたしずくが、ぽちゃ、ぽちゃと鳴る。 */
export function splash(rate: number): Float32Array {
  const x = new Float32Array(floor(rate * 1))
  for (let i = 0; i < 0.22 * rate; i++) x[i] += (random() * 2 - 1) * hump(i / (0.22 * rate)) ** 2 * 0.6
  const out = bands(x, rate, [
      [span(900, 1300), 0.6, 0.8],
      [span(2600, 3400), 0.5, 0.8],
      [span(6000, 7500), 0.6, 0.4],
    ]),
    n = 6 + floor(random() * 4)
  for (let k = 0; k < n; k++) {
    // 泡の声。小さな泡ほど高く、鳴りながら少し上がる
    const at = floor((0.05 + random() ** 1.4 * 0.6) * rate),
      hz = span(520, 1500),
      long = span(0.012, 0.03),
      g = span(0.1, 0.32)
    let ph = 0
    for (let i = 0; i < long * 7 * rate && at + i < out.length; i++) {
      ph += (TAU * hz * (1 + (0.35 * i) / (long * 5 * rate))) / rate
      out[at + i] += g * min(1, i / 40) * exp(-i / (long * rate)) * sin(ph)
    }
  }
  return level(out, 0.75)
}

/** 絵馬どうしがぶつかる「からから」。薄い板の乾いた音が、ばらばらに続く。 */
export function plaques(rate: number): Float32Array {
  const x = new Float32Array(floor(rate * 1.1)),
    n = 16 + floor(random() * 10)
  for (let k = 0; k < n; k++) {
    const at = 0.004 + random() ** 1.8 * 0.85,
      hz = span(880, 1700)
    strike(x, rate, at, (1 - at) * span(0.25, 1), [
      [hz, 1, 0.013],
      [hz * 2.3, 0.45, 0.008],
      [hz * 0.52, 0.4, 0.016],
    ])
  }
  return level(x, 0.7)
}

/** 自転車のベルの「ちりん」。倒れたときや、はたいたときに鳴る。 */
export function bikebell(rate: number): Float32Array {
  const x = new Float32Array(floor(rate * 1.6)),
    hz = span(2150, 2350)
  for (let k = 0; k < 2 + floor(random() * 2); k++)
    strike(x, rate, 0.004 + k * span(0.07, 0.1), 0.8 ** k, [
      [hz, 1, 0.32],
      [hz * 1.007, 0.6, 0.3],
      [hz * 2.76, 0.4, 0.12],
      [hz * 5.1, 0.12, 0.05],
    ])
  return level(x, 0.6)
}

/** 段ボール箱を踏む「ぼこっ」。空の箱の低いこもりと、紙の折れる音。 */
export function carton(rate: number): Float32Array {
  const x = new Float32Array(floor(rate * 0.55)),
    folds = 5 + floor(random() * 4)
  for (let k = 0; k < folds; k++) tick(x, rate, 0.004 + random() ** 1.5 * 0.2, span(0.3, 1), span(0.004, 0.014))
  const out = bands(x, rate, [
    [span(420, 560), 0.7, 0.8],
    [span(1100, 1500), 0.7, 0.7],
    [span(2600, 3300), 0.7, 0.3],
  ])
  strike(out, rate, 0.002, 0.55, [
    [span(92, 108), 1, 0.05],
    [span(180, 205), 0.6, 0.035],
  ])
  return level(out, 0.8)
}
