// 絵を、GPU がそのまま読める圧縮形式（BC7・BC5・BC4）に変える計算。呼ぶ側は bc.ts。
//   gather → shrink（縮小版の段数だけ） → encode_* の順に使う。
// どの形式も 4×4 画素を 1 つの塊とし、塊ごとに「両端の値」と「各画素が両端の間のどこか」だけを書く。

struct Params {
  // 書き出す段の大きさ（画素）
  size: vec2u,
  // 1 なら色の絵。縮めるときに、明るさを光の量（線形）に直してから混ぜる
  color: u32,
  // 圧縮した塊の 1 行の長さ（u32 の数）
  stride: u32,
}

@group(0) @binding(0) var<uniform> p: Params;
@group(0) @binding(1) var src: texture_2d<f32>;
@group(0) @binding(2) var alpha: texture_2d<f32>;
@group(0) @binding(3) var dst: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(4) var<storage, read_write> blocks: array<u32>;

// ---------------------------------------------------------------- 元の絵をまとめる

// 色の絵と、別に配られた灰色の絵（粗さや透過）を、1 枚の色と α にまとめる
@compute @workgroup_size(8, 8)
fn gather_color(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= p.size)) { return; }
  let q = vec2i(id.xy);
  textureStore(dst, q, vec4f(textureLoad(src, q, 0).rgb, textureLoad(alpha, q, 0).r));
}

// 粗さや透過のない、色だけの絵
@compute @workgroup_size(8, 8)
fn gather_opaque(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= p.size)) { return; }
  let q = vec2i(id.xy);
  textureStore(dst, q, vec4f(textureLoad(src, q, 0).rgb, 1));
}

// 灰色の絵。縦に 2 枚積まれていれば、上を赤、下を緑に入れる
@compute @workgroup_size(8, 8)
fn gather_stack(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= p.size)) { return; }
  let q = vec2i(id.xy);
  var c = vec4f(textureLoad(src, q, 0).r, 0, 0, 1);
  if (textureDimensions(src).y > p.size.y) { c.g = textureLoad(src, q + vec2i(0, i32(p.size.y)), 0).r; }
  textureStore(dst, q, c);
}

// ---------------------------------------------------------------- 半分に縮める

fn to_linear(c: vec3f) -> vec3f {
  return select(pow((c + 0.055) / 1.055, vec3f(2.4)), c / 12.92, c <= vec3f(0.04045));
}
fn to_srgb(c: vec3f) -> vec3f {
  let v = clamp(c, vec3f(0), vec3f(1));
  return select(1.055 * pow(v, vec3f(1 / 2.4)) - 0.055, v * 12.92, v <= vec3f(0.0031308));
}

// 輪郭を残すフィルター（Lanczos 3）の重み。半分に縮めるときの、いちばん近い画素から遠い画素へ
const LANCZOS = array<f32, 6>(0.44638539, 0.13550528, -0.06663732, -0.03399863, 0.01505614, 0.00368914);

// 半分に縮める。横と縦の重みを掛けて、まわりの 12×12 画素を混ぜる。模様は繰り返して貼るので、端の外は反対側から読む
@compute @workgroup_size(8, 8)
fn shrink(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= p.size)) { return; }
  let n = vec2i(textureDimensions(src));
  var sum = vec4f(0);
  for (var y = 0; y < 12; y++) {
    var row = vec4f(0);
    for (var x = 0; x < 12; x++) {
      var c = textureLoad(src, (vec2i(id.xy) * 2 + vec2i(x, y) - 5 + n * 5) % n, 0);
      if (p.color == 1u) { c = vec4f(to_linear(c.rgb), c.a); }
      row += c * LANCZOS[select(5 - x, x - 6, x > 5)];
    }
    sum += row * LANCZOS[select(5 - y, y - 6, y > 5)];
  }
  if (p.color == 1u) { sum = vec4f(to_srgb(sum.rgb), sum.a); }
  textureStore(dst, vec2i(id.xy), clamp(sum, vec4f(0), vec4f(1)));
}

// ---------------------------------------------------------------- 塊を読む

var<private> px: array<vec4f, 16>;

// 塊の 16 画素を px に読む（0〜255）。false なら、絵の外の塊
fn read_block(id: vec2u) -> bool {
  if (any(id * 4 >= p.size)) { return false; }
  for (var i = 0u; i < 16; i++) {
    px[i] = textureLoad(src, vec2i(min(id * 4 + vec2u(i % 4, i / 4), p.size - 1)), 0) * 255;
  }
  return true;
}

// ---------------------------------------------------------------- BC4・BC5（1 成分を 8 段階）

fn bc4(c: u32) -> vec2u {
  var lo = 255.0;
  var hi = 0.0;
  for (var i = 0; i < 16; i++) {
    lo = min(lo, px[i][c]);
    hi = max(hi, px[i][c]);
  }
  lo = round(lo);
  hi = round(hi);
  var w = vec2u(u32(hi) | (u32(lo) << 8), 0);
  if (lo == hi) { return w; }
  for (var i = 0u; i < 16; i++) {
    let k = u32(round(clamp((px[i][c] - lo) / (hi - lo), 0, 1) * 7));
    // 番号の並びは 0 = 上の端、1 = 下の端、2〜7 = 上から下へ
    let code = select(select(8 - k, 1u, k == 0), 0u, k == 7);
    let at = 16 + i * 3;
    if (at < 32) {
      w.x |= code << at;
      if (at > 29) { w.y |= code >> (32 - at); }
    } else {
      w.y |= code << (at - 32);
    }
  }
  return w;
}

@compute @workgroup_size(8, 8)
fn encode_one(@builtin(global_invocation_id) id: vec3u) {
  if (!read_block(id.xy)) { return; }
  let at = id.y * p.stride + id.x * 2;
  let r = bc4(0);
  blocks[at] = r.x;
  blocks[at + 1] = r.y;
}

@compute @workgroup_size(8, 8)
fn encode_two(@builtin(global_invocation_id) id: vec3u) {
  if (!read_block(id.xy)) { return; }
  let at = id.y * p.stride + id.x * 4;
  let r = bc4(0);
  let g = bc4(1);
  blocks[at] = r.x;
  blocks[at + 1] = r.y;
  blocks[at + 2] = g.x;
  blocks[at + 3] = g.y;
}

// ---------------------------------------------------------------- BC7（色と粗さ・透過）

// 塊の書き出し先。下の桁から順に詰める
var<private> bits: vec4u;
var<private> cursor: u32;
fn put(v: u32, n: u32) {
  let i = cursor / 32;
  let s = cursor % 32;
  bits[i] |= v << s;
  if (s + n > 32) { bits[i + 1] |= v >> (32 - s); }
  cursor += n;
}

// α（粗さ・透過）の誤差を、色の 1 成分の何倍に数えるか
const ALPHA_WEIGHT = 8.0;
// 塊の全体が同じ色みに偏る誤差を、画素ごとの誤差の何倍に数えるか。偏りがそろうと、離れて見たときに色のむらになる
const TINT_WEIGHT = 16.0;
fn tint(sum: vec3f) -> f32 {
  let drift = sum / 16;
  let hue = drift - dot(drift, vec3f(0.299, 0.587, 0.114));
  return dot(hue, hue) * 16 * TINT_WEIGHT;
}
const STEPS4 = array<f32, 4>(0, 21, 43, 64);
const STEPS8 = array<f32, 8>(0, 9, 18, 27, 37, 46, 55, 64);
const STEPS16 = array<f32, 16>(0, 4, 9, 13, 17, 21, 26, 30, 34, 38, 43, 47, 51, 55, 60, 64);

// 桁を減らして書いた値を、GPU が 8 桁に戻すのと同じ計算
fn widen(q: vec3u, digits: u32) -> vec3f { return vec3f((q << vec3u(8 - digits)) | (q >> vec3u(2 * digits - 8))); }

struct Ends { a: vec4f, b: vec4f }

// 16 画素の散らばりにいちばん沿う線分。scale は成分ごとの重み（0 の成分は見ない）
fn principal(scale: vec4f) -> Ends {
  var mean = vec4f(0);
  for (var i = 0; i < 16; i++) { mean += px[i] / 16; }
  var cov = mat4x4f();
  for (var i = 0; i < 16; i++) {
    let d = (px[i] - mean) * scale;
    cov += mat4x4f(d * d.x, d * d.y, d * d.z, d * d.w);
  }
  var axis = scale;
  for (var i = 0; i < 6; i++) {
    let n = cov * axis;
    let l = length(n);
    if (l < 1e-6) { break; }
    axis = n / l;
  }
  axis /= max(length(axis), 1e-6);
  var lo = 1e9;
  var hi = -1e9;
  for (var i = 0; i < 16; i++) {
    let t = dot((px[i] - mean) * scale, axis);
    lo = min(lo, t);
    hi = max(hi, t);
  }
  let back = axis / max(scale, vec4f(1e-6)) * vec4f(scale > vec4f(0));
  return Ends(mean + back * lo, mean + back * hi);
}

// 各画素の位置 w（0〜1）が決まったときに、誤差が最小になる両端を求め直すための和
struct Fit { aa: f32, ab: f32, bb: f32, x: vec4f, y: vec4f }
fn gather_fit(f: ptr<function, Fit>, c: vec4f, w: f32) {
  let z = 1 - w;
  (*f).aa += z * z;
  (*f).ab += z * w;
  (*f).bb += w * w;
  (*f).x += c * z;
  (*f).y += c * w;
}
fn solve(f: Fit, now: Ends) -> Ends {
  let det = f.aa * f.bb - f.ab * f.ab;
  if (abs(det) < 1e-3) { return now; }
  return Ends((f.bb * f.x - f.ab * f.y) / det, (f.aa * f.y - f.ab * f.x) / det);
}

// モード 6: 色と α を 1 本の線分にのせ、位置を 16 段階で書く。両端は 7 桁 + 共通の 1 桁
struct End6 { v: vec4u, low: u32 }
fn quantize6(e: vec4f) -> End6 {
  let v = clamp(e, vec4f(0), vec4f(255));
  let even = clamp(round(v / 2), vec4f(0), vec4f(127));
  let odd = clamp(round((v - 1) / 2), vec4f(0), vec4f(127));
  let far = dot(abs(even * 2 - v), vec4f(1, 1, 1, 2)) - dot(abs(odd * 2 + 1 - v), vec4f(1, 1, 1, 2));
  if (far > 0) { return End6(vec4u(odd), 1); }
  return End6(vec4u(even), 0);
}

struct Block { bits: vec4u, err: f32 }

fn mode6() -> Block {
  let weight = vec4f(1, 1, 1, ALPHA_WEIGHT);
  var ends = principal(sqrt(weight));
  var best = Block(vec4u(0), 1e30);
  for (var turn = 0; turn < 3; turn++) {
    var e0 = quantize6(ends.a);
    var e1 = quantize6(ends.b);
    let a = vec4f(e0.v * 2 + e0.low);
    let d = vec4f(e1.v * 2 + e1.low) - a;
    let len = max(dot(d * d, weight), 1e-6);
    var at: array<u32, 16>;
    var err = 0.0;
    var sum = vec3f(0);
    var f = Fit();
    for (var i = 0; i < 16; i++) {
      let t = clamp(dot((px[i] - a) * d, weight) / len, 0, 1) * 64;
      var k = u32(round(t * 15 / 64));
      if (k > 0 && abs(STEPS16[k - 1] - t) < abs(STEPS16[k] - t)) { k -= 1; }
      if (k < 15 && abs(STEPS16[k + 1] - t) < abs(STEPS16[k] - t)) { k += 1; }
      let w = STEPS16[k] / 64;
      let miss = px[i] - floor(a + d * w + 0.5);
      err += dot(miss * miss, weight);
      sum += miss.rgb;
      at[i] = k;
      gather_fit(&f, px[i], w);
    }
    err += tint(sum);
    if (err < best.err) {
      // 先頭の画素の番号は、前半（0〜7）と決まっている。後半なら両端を入れ替える
      if (at[0] > 7) {
        let t = e0;
        e0 = e1;
        e1 = t;
        for (var i = 0; i < 16; i++) { at[i] = 15 - at[i]; }
      }
      bits = vec4u(0);
      cursor = 0;
      put(64, 7);
      for (var c = 0; c < 4; c++) {
        put(e0.v[c], 7);
        put(e1.v[c], 7);
      }
      put(e0.low, 1);
      put(e1.low, 1);
      put(at[0], 3);
      for (var i = 1; i < 16; i++) { put(at[i], 4); }
      best = Block(bits, err);
    }
    ends = solve(f, ends);
  }
  return best;
}

// モード 5 と 4: 色と α を別々の線分にのせる。粗さや透過が、色と関係なく変わる塊に向く。
//   モード 5 … 両端は色 7 桁・α 8 桁、位置はどちらも 4 段階。モード 4 … 色 5 桁・α 6 桁、位置は色が 4 段階、α が 8 段階
fn split(four: bool) -> Block {
  let color_digits = select(7u, 5u, four);
  let alpha_digits = select(8u, 6u, four);
  let color_top = f32((1u << color_digits) - 1);
  let alpha_top = f32((1u << alpha_digits) - 1);
  let last = select(3u, 7u, four);

  var ends = principal(vec4f(1, 1, 1, 0));
  var color_err = 1e30;
  var c0 = vec3u(0);
  var c1 = vec3u(0);
  var at: array<u32, 16>;
  for (var turn = 0; turn < 3; turn++) {
    let q0 = vec3u(round(clamp(ends.a.rgb / 255, vec3f(0), vec3f(1)) * color_top));
    let q1 = vec3u(round(clamp(ends.b.rgb / 255, vec3f(0), vec3f(1)) * color_top));
    let a = widen(q0, color_digits);
    let d = widen(q1, color_digits) - a;
    let len = max(dot(d, d), 1e-6);
    var now: array<u32, 16>;
    var err = 0.0;
    var sum = vec3f(0);
    var f = Fit();
    for (var i = 0; i < 16; i++) {
      let k = u32(round(clamp(dot(px[i].rgb - a, d) / len, 0, 1) * 3));
      let w = STEPS4[k] / 64;
      let miss = px[i].rgb - floor(a + d * w + 0.5);
      err += dot(miss, miss);
      sum += miss;
      now[i] = k;
      gather_fit(&f, px[i], w);
    }
    err += tint(sum);
    if (err < color_err) {
      color_err = err;
      c0 = q0;
      c1 = q1;
      at = now;
    }
    ends = solve(f, ends);
  }

  var lo = 255.0;
  var hi = 0.0;
  for (var i = 0; i < 16; i++) {
    lo = min(lo, px[i].a);
    hi = max(hi, px[i].a);
  }
  var a0 = u32(round(lo / 255 * alpha_top));
  var a1 = u32(round(hi / 255 * alpha_top));
  let from_a = widen(vec3u(a0), alpha_digits).x;
  let to_a = widen(vec3u(a1), alpha_digits).x;
  var alpha_at: array<u32, 16>;
  var alpha_err = 0.0;
  for (var i = 0; i < 16; i++) {
    let k = u32(round(clamp((px[i].a - from_a) / max(to_a - from_a, 1), 0, 1) * f32(last)));
    let w = select(STEPS4[k & 3], STEPS8[k], four) / 64;
    let miss = px[i].a - floor(mix(from_a, to_a, w) + 0.5);
    alpha_err += miss * miss;
    alpha_at[i] = k;
  }

  // 先頭の画素の番号は、前半と決まっている。後半なら両端を入れ替える
  if (at[0] > 1) {
    let t = c0;
    c0 = c1;
    c1 = t;
    for (var i = 0; i < 16; i++) { at[i] = 3 - at[i]; }
  }
  if (alpha_at[0] > last / 2) {
    let t = a0;
    a0 = a1;
    a1 = t;
    for (var i = 0; i < 16; i++) { alpha_at[i] = last - alpha_at[i]; }
  }
  bits = vec4u(0);
  cursor = 0;
  put(select(32u, 16u, four), 8);
  for (var c = 0; c < 3; c++) {
    put(c0[c], color_digits);
    put(c1[c], color_digits);
  }
  put(a0, alpha_digits);
  put(a1, alpha_digits);
  put(at[0], 1);
  for (var i = 1; i < 16; i++) { put(at[i], 2); }
  let alpha_bits = select(2u, 3u, four);
  put(alpha_at[0], alpha_bits - 1);
  for (var i = 1; i < 16; i++) { put(alpha_at[i], alpha_bits); }
  return Block(bits, color_err + alpha_err * ALPHA_WEIGHT);
}

@compute @workgroup_size(8, 8)
fn encode_color(@builtin(global_invocation_id) id: vec3u) {
  if (!read_block(id.xy)) { return; }
  var best = mode6();
  for (var four = 0; four < 2; four++) {
    let other = split(four == 1);
    if (other.err < best.err) { best = other; }
  }
  let at = id.y * p.stride + id.x * 4;
  for (var i = 0u; i < 4; i++) { blocks[at + i] = best.bits[i]; }
}
