// 色と凹凸だけが届く材質の、残りを作る計算。呼ぶ側は guesser.ts、作る側は pipeline/guess.py、控えは guesswork.ts。1 つを直したら、残りも直す。
//   spread → turn → gather_waves（凹凸を元の 2 枚に戻す）→ copy_dent
//   → pool → halve（縮めた絵）→ sense（粗い段から順に）→ finish_color・finish_mask（見当に、送られた「外れた分」を足す）

struct Params {
  // 書き出す絵の一辺（画素）
  size: u32,
  // 凹凸の絵の一辺と、その 2 進数の桁数
  relief: u32,
  digits: u32,
  // この段で読む面の数（色だけなら 3、凹凸も読むなら 5）
  planes: u32,
  // この段の重みの始まりと、見当を付けるなら 1
  start: u32,
  guessed: u32,
  // 外れた分の絵があれば 1
  rest: u32,
  // 凹凸を組み替えてあれば、縦の傾きの向き（1 か −1）。組み替えていなければ 0
  down: f32,
  // 凹凸の平均と、縮めた割合
  mean: vec2f,
  gain: f32,
  // いちばん細かい段の後ろに続く、切片と出口の重みの始まり
  tail: u32,
  // 色の主成分を、赤・緑・青に戻す。base の 4 つめは、主成分で届いたら 1、ふつうの色の絵で届いたら 0
  base: vec4f,
  back: array<vec4f, 3>,
  // 見当に使う面の、平均と幅
  middle: array<vec4f, 2>,
  scale: array<vec4f, 2>,
  // 見当の平均と幅
  exit: vec4f,
}
@group(0) @binding(0) var<uniform> p: Params;
@group(0) @binding(1) var source: texture_2d<f32>;
@group(0) @binding(2) var<storage, read_write> waves: array<vec2f>;
@group(0) @binding(3) var<storage, read> circle: array<vec2f>;
@group(0) @binding(4) var result: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(5) var dent: texture_2d<f32>;
@group(0) @binding(6) var tone_out: texture_storage_2d<rgba16float, write>;
@group(0) @binding(7) var dent_out: texture_storage_2d<rgba16float, write>;
@group(0) @binding(8) var tones: texture_2d<f32>;
@group(0) @binding(9) var dents: texture_2d<f32>;
@group(0) @binding(10) var<storage, read> weights: array<vec4f>;
@group(0) @binding(11) var coarse: texture_2d_array<f32>;
@group(0) @binding(12) var smoothly: sampler;
@group(0) @binding(13) var sum_out: texture_storage_2d_array<rgba16float, write>;
@group(0) @binding(14) var rest: texture_2d<f32>;

// ---------------------------------------------------------------- 凹凸を元の 2 枚に戻す（波に分ける計算を、横・縦・縦・横の順に行う）

// 1 行の長さの上限。1 行を、作業用のメモリに載せて計算する
const LINE = 2048;
const TEAM = 64u;
var<workgroup> line: array<vec2f, LINE>;

fn product(a: vec2f, b: vec2f) -> vec2f { return vec2f(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }
fn mirrored(i: u32) -> u32 { return reverseBits(i) >> (32 - p.digits); }

// line を波に分ける（way が 1）か、波から戻す（−1）。値は、番号の桁を裏返した順に入れておく
fn transform(me: u32, way: f32) {
  let half = p.relief / 2;
  for (var stage = 0u; stage < p.digits; stage++) {
    let step = 1u << stage;
    for (var i = me; i < half; i += TEAM) {
      let k = i & (step - 1);
      let a = ((i >> stage) << (stage + 1)) + k;
      let turn = circle[k * (half >> stage)] * vec2f(1, way);
      let x = line[a];
      let y = product(line[a + step], turn);
      line[a] = x + y;
      line[a + step] = x - y;
    }
    workgroupBarrier();
  }
}

// 届いた絵を読み、横の 1 行ずつを波に分ける
@compute @workgroup_size(TEAM)
fn spread(@builtin(local_invocation_index) me: u32, @builtin(workgroup_id) id: vec3u) {
  let h = p.relief;
  for (var i = me; i < h; i += TEAM) {
    let q = vec2u(i, id.x);
    let v = vec2f(textureLoad(source, q, 0).r, textureLoad(source, q + vec2u(0, h), 0).r);
    line[mirrored(i)] = (v * 255 - 127.5) / p.gain;
  }
  workgroupBarrier();
  transform(me, 1);
  for (var i = me; i < h; i += TEAM) { waves[id.x * h + i] = line[i]; }
}

// 縦の 1 列ずつを波に分け、波の進む向きの傾きと、それに直角な傾きを、横と縦の傾きに直してから、縦に戻す
@compute @workgroup_size(TEAM)
fn turn(@builtin(local_invocation_index) me: u32, @builtin(workgroup_id) id: vec3u) {
  let h = p.relief;
  for (var i = me; i < h; i += TEAM) { line[mirrored(i)] = waves[i * h + id.x]; }
  workgroupBarrier();
  transform(me, 1);
  for (var i = me; i < h; i += TEAM) {
    var f = vec2f(vec2u(id.x, i));
    f -= select(vec2f(0), vec2f(f32(h)), f >= vec2f(f32(h / 2)));
    // いちばん細かい波は、向きが決まらないので 0 とみなす
    let k = select(f, vec2f(0), f == vec2f(-f32(h / 2)));
    line[i] = product(line[i], vec2f(-k.y, k.x) / max(length(f), 1));
  }
  workgroupBarrier();
  // 番号の桁を裏返した順に並べ直す
  for (var i = me; i < h; i += TEAM) {
    let j = mirrored(i);
    if (i < j) {
      let t = line[i];
      line[i] = line[j];
      line[j] = t;
    }
  }
  workgroupBarrier();
  transform(me, -1);
  for (var i = me; i < h; i += TEAM) { waves[i * h + id.x] = line[i]; }
}

// 横に戻し、2 枚の絵にする
@compute @workgroup_size(TEAM)
fn gather_waves(@builtin(local_invocation_index) me: u32, @builtin(workgroup_id) id: vec3u) {
  let h = p.relief;
  for (var i = me; i < h; i += TEAM) { line[mirrored(i)] = waves[id.x * h + i]; }
  workgroupBarrier();
  transform(me, -1);
  for (var i = me; i < h; i += TEAM) {
    let v = line[i] / f32(h * h) * vec2f(1, p.down) + p.mean;
    textureStore(result, vec2u(i, id.x), vec4f(v / 255, 0, 1));
  }
}

// 組み替えずに届いた凹凸。縦に積んだ 2 枚を、赤と緑に入れる
@compute @workgroup_size(8, 8)
fn stack_dent(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= vec2u(p.relief))) { return; }
  textureStore(result, id.xy, vec4f(textureLoad(source, id.xy, 0).r, textureLoad(source, id.xy + vec2u(0, p.relief), 0).r, 0, 1));
}

@compute @workgroup_size(8, 8)
fn copy_dent(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= vec2u(p.relief))) { return; }
  textureStore(result, id.xy, textureLoad(dent, id.xy, 0));
}

// ---------------------------------------------------------------- 見当に使う、縮めた絵

// ふつうの色の絵を、明るさと 2 つの色みに直す
const YUV = mat3x3f(0.299, -0.168736, 0.5, 0.587, -0.331264, -0.418688, 0.114, 0.5, -0.081312);

// 色を表す 3 つの値（0〜255）。縦に積んだ主成分か、明るさと色み
fn tone(q: vec2u) -> vec3f {
  if (p.base.w == 0) { return YUV * textureLoad(source, q, 0).rgb * 255; }
  let n = textureDimensions(source).x;
  return vec3f(textureLoad(source, q, 0).r, textureLoad(source, q + vec2u(0, n), 0).r, textureLoad(source, q + vec2u(0, 2 * n), 0).r) * 255;
}

// 凹凸の絵と同じ大きさの、いちばん細かい段
@compute @workgroup_size(8, 8)
fn pool(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= vec2u(p.relief))) { return; }
  let k = textureDimensions(source).x / p.relief;
  var c = vec3f(0);
  for (var y = 0u; y < k; y++) {
    for (var x = 0u; x < k; x++) { c += tone(id.xy * k + vec2u(x, y)); }
  }
  let d = textureLoad(dent, id.xy, 0).rg * 255;
  textureStore(tone_out, id.xy, vec4f((c / f32(k * k) - p.middle[0].xyz) / p.scale[0].xyz, 0));
  textureStore(dent_out, id.xy, vec4f((d - vec2f(p.middle[0].w, p.middle[1].x)) / vec2f(p.scale[0].w, p.scale[1].x), 0, 0));
}

fn mean4(t: texture_2d<f32>, q: vec2u) -> vec4f {
  return (textureLoad(t, q, 0) + textureLoad(t, q + vec2u(1, 0), 0) + textureLoad(t, q + vec2u(0, 1), 0) + textureLoad(t, q + vec2u(1, 1), 0)) / 4;
}
@compute @workgroup_size(8, 8)
fn halve(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= textureDimensions(tone_out))) { return; }
  textureStore(tone_out, id.xy, mean4(tones, id.xy * 2));
  textureStore(dent_out, id.xy, mean4(dents, id.xy * 2));
}

// ---------------------------------------------------------------- 見当

// この段で読む 5 枚。色の絵が凹凸より細かいときの、いちばん細かい段では、届いた絵の色だけを読む
struct Pixel { tone: vec4f, dent: vec4f }
fn pixel(q: vec2u) -> Pixel {
  if (p.planes == 3) { return Pixel(vec4f((tone(q) - p.middle[0].xyz) / p.scale[0].xyz, 0), vec4f(0)); }
  return Pixel(textureLoad(tones, q, 0), textureLoad(dents, q, 0));
}

// 回路の 1 段の枚数を 4 で割った数。組み立てるときに決めておくと、繰り返しがほどけて数倍速い
override LAYERS: u32 = 1;
var<private> total: array<vec4f, 4>;
// まわりの 3×3 画素に重みを掛けて足し、粗い段の結果を 2 倍に広げて加える
fn weigh(id: vec2u) {
  let n = p.size;
  for (var l = 0u; l < LAYERS; l++) {
    total[l] = textureSampleLevel(coarse, smoothly, (vec2f(id) + 0.5) / f32(n), l, 0);
  }
  var at = p.start;
  for (var y = 0u; y < 3; y++) {
    for (var x = 0u; x < 3; x++) {
      let v = pixel((id + vec2u(x, y) + n - 1) % n);
      for (var l = 0u; l < LAYERS; l++) {
        total[l] += v.tone.x * weights[at + l] + v.tone.y * weights[at + LAYERS + l] + v.tone.z * weights[at + 2 * LAYERS + l];
      }
      if (p.planes == 5) {
        for (var l = 0u; l < LAYERS; l++) {
          total[l] += v.dent.x * weights[at + 3 * LAYERS + l] + v.dent.y * weights[at + 4 * LAYERS + l];
        }
      }
      at += p.planes * LAYERS;
    }
  }
}

@compute @workgroup_size(8, 8)
fn sense(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= vec2u(p.size))) { return; }
  weigh(id.xy);
  for (var l = 0u; l < LAYERS; l++) { textureStore(sum_out, id.xy, l, total[l]); }
}

// いちばん細かい段。負の値を 0 にし（最後の 1 枚は、そのまま）、重みを掛けて 1 つにまとめ、外れた分を足す。0〜1
fn value(id: vec2u) -> f32 {
  var v = 127.5;
  if (p.guessed == 1) {
    weigh(id);
    var sum = 0.0;
    for (var l = 0u; l < LAYERS; l++) {
      let h = total[l] + weights[p.tail + l];
      let straight = vec4<bool>(false, false, false, l == LAYERS - 1);
      sum += dot(select(max(h, vec4f(0)), h, straight), weights[p.tail + LAYERS + l]);
    }
    v = sum * p.exit.y + p.exit.x;
  }
  if (p.rest == 1) { v += textureLoad(rest, id, 0).r * 255 - 127.5; }
  return v / 255;
}

@compute @workgroup_size(8, 8)
fn finish_color(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= vec2u(p.size))) { return; }
  var rgb = textureLoad(source, id.xy, 0).rgb * 255;
  if (p.base.w == 1) {
    let c = tone(id.xy);
    rgb = p.back[0].xyz * c.x + p.back[1].xyz * c.y + p.back[2].xyz * c.z + p.base.xyz;
  }
  textureStore(result, id.xy, vec4f(rgb / 255, value(id.xy)));
}

@compute @workgroup_size(8, 8)
fn finish_mask(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= vec2u(p.size))) { return; }
  textureStore(result, id.xy, vec4f(value(id.xy), 0, 0, 1));
}
