// 写真を使わない材質（ブロック塀・緑青をふいた銅板・遠い屋根の瓦）の絵を作る計算。呼ぶ側は maker.ts、数は made.json（pipeline/made.py が書き出す）。
//   draw（乱数の表） → paint（色と粗さ）
//                    → raise（高さ） → bend（高さの傾きから、凹凸）
//                    → shade（陰）
// 同じ式が pipeline/textures.py（町の下見と、光の焼き込みに使う）と handmade.ts（GPU の計算に失敗したときの控え）にもある。1 つを直したら、残りも直す。
// 乱数は整数だけで作るので、どの GPU でも、むら・染み・穴が同じ所に出る。

struct Params {
  // 出来上がりの一辺（画素）と、それが実物の何 m か
  size: i32,
  span: f32,
  // 材質。0 = ブロック塀、1 = 銅板、2 = 瓦
  kind: i32,
}
@group(0) @binding(0) var<uniform> p: Params;

// 16 桁ずつに分けた、2 進数で 128 桁の整数。下の桁から並べる
alias Big = array<u32, 8>;
struct Stream {
  state: Big,
  inc: Big,
  // 乱数の表の、どこから何個か
  start: u32,
  count: u32,
  // 値の作り方。0 = 0〜1、1 = まばらな点、2 = 釣り鐘形
  how: u32,
  // 升目の数（一辺）
  cells: i32,
  // 4 段を重ねたむらを、0〜1 に伸ばすときの両端
  low: f32,
  high: f32,
}
@group(0) @binding(1) var<storage, read> streams: array<Stream>;

// ---------------------------------------------------------------- 乱数

@group(0) @binding(2) var<storage, read_write> drawn: array<f32>;

// 1 回の計算が続けて引く数
const RUN = 256u;
// NumPy の乱数（PCG64）が、1 つ進むたびに掛ける数
const PACE = Big(0xF645, 0x9FCC, 0xDF64, 0x4385, 0x5DA4, 0x1FC6, 0xED05, 0x2360);

fn times(a: Big, b: Big) -> Big {
  var x = a;
  var y = b;
  var o = Big();
  for (var i = 0; i < 8; i++) {
    var carry = 0u;
    for (var j = 0; i + j < 8; j++) {
      let v = o[i + j] + x[i] * y[j] + carry;
      o[i + j] = v & 0xFFFF;
      carry = v >> 16;
    }
  }
  return o;
}
fn plus(a: Big, b: Big) -> Big {
  var o = a;
  var y = b;
  var carry = 0u;
  for (var i = 0; i < 8; i++) {
    let v = o[i] + y[i] + carry;
    o[i] = v & 0xFFFF;
    carry = v >> 16;
  }
  return o;
}
// 列を n 個ぶん先へ飛ばす。1・2・4… 個ぶん進める掛け算と足し算を作りながら、要る物だけを合わせる
fn skip(state: Big, inc: Big, n: u32) -> Big {
  var at = state;
  var pace = PACE;
  var step = inc;
  for (var left = n; left > 0; left >>= 1) {
    if ((left & 1) == 1) { at = plus(times(at, pace), step); }
    step = plus(times(step, pace), step);
    pace = times(pace, pace);
  }
  return at;
}
// 今の状態から、32 桁の乱数を 2 つ取り出す。1 つ目が、NumPy の 0〜1 の乱数の上の桁に当たる
fn output(state: Big) -> vec2u {
  var s = state;
  let v = vec2u(((s[7] ^ s[3]) << 16) | (s[6] ^ s[2]), ((s[5] ^ s[1]) << 16) | (s[4] ^ s[0]));
  let turn = s[7] >> 10;
  let w = select(v, v.yx, turn >= 32);
  let r = turn % 32;
  return select((w >> vec2u(r)) | (w.yx << vec2u((32 - r) % 32)), w, r == 0);
}

@compute @workgroup_size(64)
fn draw(@builtin(global_invocation_id) id: vec3u) {
  let s = streams[id.y];
  let first = id.x * RUN;
  if (first >= s.count) { return; }
  var state = skip(s.state, s.inc, first);
  for (var i = first; i < min(first + RUN, s.count); i++) {
    state = plus(times(state, PACE), s.inc);
    let r = vec2f(output(state)) / 4294967296.0;
    var v = r.x;
    if (s.how == 1) { v = select(0.0, 1.0, r.x > 0.955); }
    if (s.how == 2) { v = 0.5 * sqrt(-2 * log(max(r.x, 1e-9))) * cos(6.2831853 * (r.y - 0.5)); }
    drawn[s.start + i] = v;
  }
}

// ---------------------------------------------------------------- 模様の部品

@group(0) @binding(3) var<storage, read> grid: array<f32>;
// 1 枚ごとの違い。色むら・色み・高さ（mm）の順に、枚数ずつ並ぶ
@group(0) @binding(4) var<storage, read> pieces: array<f32>;

// 3 次の補間の重み（a = -0.5。Pillow の BICUBIC と同じ）
fn cubic(t: f32) -> vec4f {
  let near = vec2f(t, 1 - t);
  let far = near + 1;
  let n = (1.5 * near - 2.5) * near * near + 1;
  let f = ((-0.5 * far + 2.5) * far - 4) * far + 2;
  return vec4f(f.x, n.x, n.y, f.y);
}
// start から n × n 個並んだ値を、絵の全体になめらかに広げて読む。端は反対側へつながる
fn spread(uv: vec2f, start: u32, n: i32) -> f32 {
  let at = uv * f32(n) - 0.5;
  let i = vec2i(floor(at));
  let x = (vec4i(-1, 0, 1, 2) + i.x + n) % n;
  let y = (vec4i(-1, 0, 1, 2) + i.y + n) % n * n + i32(start);
  let across = cubic(at.x - f32(i.x));
  let down = cubic(at.y - f32(i.y));
  var sum = 0.0;
  for (var k = 0; k < 4; k++) {
    let q = x + y[k];
    sum += down[k] * dot(across, vec4f(grid[q.x], grid[q.y], grid[q.z], grid[q.w]));
  }
  return sum;
}
fn dots(uv: vec2f, stream: i32) -> f32 { return spread(uv, streams[stream].start, streams[stream].cells); }
// 細かさの違う 4 段の乱数を重ねた、0〜1 のむら
fn noise(uv: vec2f, stream: i32) -> f32 {
  var n = streams[stream].cells;
  var start = streams[stream].start;
  var sum = 0.0;
  for (var k = 0; k < 4; k++) {
    sum += spread(uv, start, n) / f32(1 << u32(k));
    start += u32(n * n);
    n *= 2;
  }
  let low = streams[stream].low;
  return saturate((sum - low) / (streams[stream].high - low));
}
fn hill(x: f32) -> f32 { return exp(-x * x); }

// 材質の、場所ごとの性質。height は m
struct Look { color: vec3f, rough: f32, shade: f32, height: f32 }

// 390×190 mm のブロックを、芋目地で積む
fn block(uv: vec2f) -> Look {
  let at = vec2f(uv.x, 1 - uv.y) * vec2f(4, 8);
  let piece = i32(at.x) * 8 + i32(at.y);
  let edge = (0.5 - abs(fract(at) - 0.5)) * vec2f(0.4, 0.2);
  let joint = 1 - smoothstep(0.0042, 0.0085, min(edge.x, edge.y) + (noise(uv, 0) - 0.5) * 0.003);
  let fine = noise(uv, 1);
  let stain = noise(uv, 2);
  let pit = saturate(dots(uv, 3)) * (1 - joint);
  let grain = dots(uv, 4);
  var color = vec3f(0.285, 0.277, 0.258) * (1 + 0.16 * grain + 0.30 * (stain - 0.5));
  color *= pieces[piece] * (1 + pieces[piece + 32] * vec3f(1, 0, -1));
  color *= (1 - 0.42 * pit) * (0.86 + 0.28 * fine);
  color = mix(color, vec3f(0.235, 0.228, 0.212) * (0.8 + 0.4 * fine), joint);
  let height = -0.0055 * joint - 0.0014 * pit + 0.0009 * fine + 0.00028 * grain + pieces[piece + 64] / 1000;
  return Look(color, 0.86 + 0.1 * fine, 1 - 0.55 * joint - 0.4 * pit, height);
}

// 緑青をふいた銅板の、一文字葺き。1 枚 450×180 mm を半分ずつずらして重ねる
fn copper(uv: vec2f) -> Look {
  let row = i32((1 - uv.y) * 10);
  let at = vec2f((uv.x * 4 + f32(row % 2) * 0.5) % 4, (1 - uv.y) * 10);
  let piece = row * 4 + i32(at.x);
  let f = fract(at);
  let fine = noise(uv, 0);
  let lap = smoothstep(0, 0.06, f.y);
  let seam = smoothstep(0, 0.012, min(f.x, 1 - f.x));
  let wear = smoothstep(0.52, 0.80, 0.55 * noise(uv, 1) + 0.45 * noise(uv, 2) + pieces[piece + 40]);
  let green = vec3f(0.255, 0.385, 0.325) * (0.72 + 0.5 * fine);
  let brown = vec3f(0.135, 0.095, 0.070) * (0.7 + 0.6 * fine);
  let color = mix(green, brown, wear * 0.75) * pieces[piece] * (0.45 + 0.55 * lap) * (0.7 + 0.3 * seam);
  let height = 0.0035 * (1 - f.y) - 0.0012 * (1 - seam) + 0.0010 * (fine - 0.5) + pieces[piece + 80] / 1000;
  return Look(color, 0.62 + 0.2 * (fine - 0.5) - 0.12 * wear, (0.4 + 0.6 * lap) * (0.6 + 0.4 * seam), height);
}

// 遠い屋根の桟瓦。8 列 × 9 段
fn kawara(uv: vec2f) -> Look {
  let at = vec2f(uv.x * 8, (1 - uv.y) * 9);
  let f = fract(at);
  let fine = noise(uv, 0);
  let wave = select(0.030 * sin(3.14159265 * (f.x - 0.72) / 0.28), -0.018 * sin(3.14159265 * f.x / 0.72), f.x < 0.72);
  let lip = 1 - smoothstep(0, 0.10, 1 - f.y);
  let shade = (1 - 0.75 * lip) * (1 - 0.35 * hill((f.x - 0.70) / 0.05)) * (1 - 0.3 * hill(f.x / 0.05));
  let color = vec3f(0.115, 0.122, 0.130) * pieces[i32(at.x) * 9 + i32(at.y)] * (0.75 + 0.5 * fine) * (0.35 + 0.65 * shade);
  return Look(color, 0.42 + 0.2 * fine, shade, wave + 0.030 * (1 - f.y));
}

fn look(q: vec2u) -> Look {
  let uv = (vec2f(q) + 0.5) / f32(p.size);
  if (p.kind == 0) { return block(uv); }
  if (p.kind == 1) { return copper(uv); }
  return kawara(uv);
}

// ---------------------------------------------------------------- 絵にする

@group(0) @binding(5) var dst: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(6) var<storage, read_write> heights: array<f32>;

@compute @workgroup_size(8, 8)
fn paint(@builtin(global_invocation_id) id: vec3u) {
  let l = look(id.xy);
  let c = saturate(l.color);
  let color = select(1.055 * pow(c, vec3f(1 / 2.4)) - 0.055, c * 12.92, c <= vec3f(0.0031308));
  textureStore(dst, id.xy, vec4f(color, saturate(l.rough)));
}

@compute @workgroup_size(8, 8)
fn shade(@builtin(global_invocation_id) id: vec3u) {
  textureStore(dst, id.xy, vec4f(look(id.xy).shade, 0, 0, 1));
}

@compute @workgroup_size(8, 8)
fn raise(@builtin(global_invocation_id) id: vec3u) {
  heights[id.y * u32(p.size) + id.x] = look(id.xy).height;
}

// 画素ごとの高さから、面の向きの x と y を求める。端は反対側へつながる
fn height(q: vec2i) -> f32 {
  let w = q & vec2i(p.size - 1);
  return heights[w.y * p.size + w.x];
}
@compute @workgroup_size(8, 8)
fn bend(@builtin(global_invocation_id) id: vec3u) {
  let q = vec2i(id.xy);
  let slope = vec2f(height(q - vec2i(1, 0)) - height(q + vec2i(1, 0)), height(q + vec2i(0, 1)) - height(q - vec2i(0, 1)));
  let n = normalize(vec3f(slope * f32(p.size) / (2 * p.span), 1));
  textureStore(dst, q, vec4f(n.xy * 0.5 + 0.5, 0, 1));
}
