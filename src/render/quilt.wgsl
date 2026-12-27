// 写真の一部だけから、大きな 1 枚を作る計算。呼ぶ側は quilter.ts、何を配り、どこを写すかを決めるのは pipeline/quilt.py。
//   出来上がり = 粗い絵 + 写す元の細かい模様
// 写す元の絵は、写真と同じ大きさで、使わない所は平らになっている。どの画素がどこを写すかは、地図と、ずれの表で決まる。
// 粗さ・凹凸・陰は、先に届いた絵から当てた値に、当たらなかった残りを足して戻す。
// CPU で同じ計算をする控えが patchwork.ts にある。式を直すときは、quilt.py と合わせて 3 つとも直す。

struct Params {
  // 出来上がりの一辺（画素）
  size: i32,
  // 絵の種類。0 = 色と粗さ、1 = 凹凸、2 = 陰
  kind: i32,
  // 緑の色みを、何倍に強めて入れてあるか
  green: f32,
  // 粗い絵の値を、元の値に戻すための始まりと幅（成分ごと）
  low: vec4f,
  span: vec4f,
}
@group(0) @binding(0) var<uniform> p: Params;

// 細かい模様の絵で、差のない所の値
const EVEN = 128.0 / 255;

// 端で反対側へ折り返す。n は 2 の累乗
fn wrap(q: vec2i, n: i32) -> vec2i { return q & vec2i(n - 1); }

// ---------------------------------------------------------------- 下ごしらえ

// 配られた粗い絵。明るさ・色み 2 つ・粗さ・凹凸 2 つ・陰の順に、7 枚を縦に積んだ灰色の絵
@group(0) @binding(1) var planes: texture_2d<f32>;
@group(0) @binding(2) var lifted: texture_storage_2d<rgba16float, write>;

// 粗い絵の、使う成分だけを元の値に戻しておく
@compute @workgroup_size(8, 8)
fn lift(@builtin(global_invocation_id) id: vec3u) {
  let q = vec2i(id.xy);
  let n = i32(textureDimensions(planes).x);
  let first = array(0, 4, 6)[p.kind];
  var v = vec4f(0);
  for (var i = 0; i < 4 && first + i < 7; i++) { v[i] = textureLoad(planes, q + vec2i(0, (first + i) * n), 0).r; }
  textureStore(lifted, q, p.low + v * p.span);
}

// ---------------------------------------------------------------- 写す

// 写す元の絵。どれも灰色。色みは 2 成分を縦に積んである
@group(0) @binding(3) var light: texture_2d<f32>;
@group(0) @binding(4) var tint: texture_2d<f32>;
@group(0) @binding(5) var rough: texture_2d<f32>;
@group(0) @binding(6) var across: texture_2d<f32>;
@group(0) @binding(7) var down: texture_2d<f32>;
@group(0) @binding(8) var shade: texture_2d<f32>;
// lift が書いた粗い絵
@group(0) @binding(9) var low: texture_2d<f32>;
@group(0) @binding(10) var repeating: sampler;
// 地図（ずれの番号）、ずれの表（地図の画素を 1 とする）、当てる式の重み
@group(0) @binding(11) var places: texture_2d<u32>;
@group(0) @binding(12) var<storage, read> moves: array<vec2f>;
@group(0) @binding(13) var<storage, read> guess: array<f32>;
@group(0) @binding(14) var dst: texture_storage_2d<rgba8unorm, write>;

// 明るさ。凹凸の絵が半分の大きさなら、4 画素の平均になる
fn bright(q: vec2i) -> f32 { return textureSampleLevel(light, repeating, (vec2f(q) + 0.5) / f32(p.size), 0).r - EVEN; }
fn fine(t: texture_2d<f32>, q: vec2i) -> f32 { return textureLoad(t, wrap(q, p.size), 0).r - EVEN; }

// 明るさの、まわり 5×5 画素から当てた値。first は重みの始まり
fn byLight(q: vec2i, first: i32) -> f32 {
  var sum = 0.0;
  for (var i = 0; i < 25; i++) { sum += guess[first + i] * bright(q + vec2i(i % 5, i / 5) - 2); }
  return sum;
}
// ほかの絵 t の、まわり side×side 画素から当てた値
fn by(t: texture_2d<f32>, q: vec2i, first: i32, side: i32) -> f32 {
  var sum = 0.0;
  for (var i = 0; i < side * side; i++) { sum += guess[first + i] * fine(t, q + vec2i(i % side, i / side) - side / 2); }
  return sum;
}
// 色みの 1 成分。絵は、色の絵の半分の大きさのことがある。part は積んだ絵の上（0）か下（1）
fn hue(q: vec2i, part: i32) -> f32 {
  let n = i32(textureDimensions(tint).x);
  let at = (vec2f(q) + 0.5) * f32(n) / f32(p.size) - 0.5;
  let i = vec2i(floor(at));
  let f = at - floor(at);
  let below = vec2i(0, part * n);
  let top = mix(textureLoad(tint, wrap(i, n) + below, 0).r, textureLoad(tint, wrap(i + vec2i(1, 0), n) + below, 0).r, f.x);
  let bottom = mix(textureLoad(tint, wrap(i + vec2i(0, 1), n) + below, 0).r, textureLoad(tint, wrap(i + 1, n) + below, 0).r, f.x);
  return mix(top, bottom, f.y) - EVEN;
}

// 写す元の、q の画素の細かい模様
fn pick(q: vec2i) -> vec4f {
  if (p.kind == 0) { return vec4f(bright(q), hue(q, 0), hue(q, 1) / p.green, fine(rough, q) + byLight(q, 0)); }
  if (p.kind == 1) { return vec4f(fine(across, q) + byLight(q, 0), fine(down, q) + byLight(q, 25) + by(across, q, 50, 9), 0, 0); }
  return vec4f(fine(shade, q) + byLight(q, 0) + by(across, q, 25, 5) + by(down, q, 50, 5), 0, 0, 0);
}

// 粗い絵を、なめらかな曲線（3 次の B スプライン）で伸ばして読む。GPU が 2 点の間を補う働きを使い、縦横 4 点ずつの和を 4 回の読み取りで済ませる
fn coarse(q: vec2i) -> vec4f {
  let n = f32(textureDimensions(low).x);
  let t = (vec2f(q) + 0.5) * n / f32(p.size) - 0.5;
  let i = floor(t);
  let f = t - i;
  let g = 1 - f;
  let near = (g * g * g + 3 * f * f * f - 6 * f * f + 4) / 6;
  let a = (i - 0.5 + (3 * f * f * f - 6 * f * f + 4) / 6 / near) / n;
  let b = (i + 1.5 + f * f * f / 6 / (1 - near)) / n;
  return mix(
    mix(textureSampleLevel(low, repeating, b, 0), textureSampleLevel(low, repeating, vec2f(a.x, b.y), 0), near.x),
    mix(textureSampleLevel(low, repeating, vec2f(b.x, a.y), 0), textureSampleLevel(low, repeating, a, 0), near.x),
    near.y,
  );
}

@compute @workgroup_size(8, 8)
fn quilt(@builtin(global_invocation_id) id: vec3u) {
  let q = vec2i(id.xy);
  if (any(q >= vec2i(p.size))) { return; }

  // 地図は色の絵の半分の細かさ。まわりの 4 点が別の所を指すときは、近さに応じて混ぜ、つなぎ目をなじませる
  let n = i32(textureDimensions(places).x);
  let at = (vec2f(q) + 0.5) * f32(n) / f32(p.size) - 0.5;
  let f = at - floor(at);
  let reach = vec4f((1 - f.x) * (1 - f.y), f.x * (1 - f.y), (1 - f.x) * f.y, f.x * f.y);
  var spots: array<i32, 4>;
  var share = array<f32, 4>();
  for (var k = 0; k < 4; k++) {
    spots[k] = i32(textureLoad(places, wrap(vec2i(floor(at)) + vec2i(k & 1, k >> 1), n), 0).r);
    var same = 0;
    while (spots[same] != spots[k]) { same++; } // 同じ所を指す点は、まとめて 1 回で読む
    share[same] += reach[k];
  }
  var v = coarse(q);
  for (var k = 0; k < 4; k++) {
    if (share[k] > 0) { v += share[k] * pick(q + vec2i(moves[spots[k]]) * p.size / n); }
  }

  if (p.kind == 0) {
    // 明るさと色みから、赤・緑・青に戻す
    let pale = v.x - v.z / 2;
    v = vec4f(pale + v.y / 2, v.x + v.z / 2, pale - v.y / 2, v.w);
  }
  textureStore(dst, q, clamp(v, vec4f(0), vec4f(1)));
}
