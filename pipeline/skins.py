"""小物の絵を、配る形に書き出す。 uv run --with numpy --with scipy --with 'pillow>=13' pipeline/skins.py [小物の絵 …]   （省くと全部。もうある絵は、使う所が変わっていなければ飛ばす）
build/tex/p_*.png（export.py tex が作る原本）と build/spread/（spread.mjs が調べた、形が使う所） -> public/tex/p_*.avif

  使う所だけを残す … 展開図のうち、形が使うのは平均で 6 割ほど。残りは、縁の色をなめらかに広げて塗る。模様がなくなる分だけ軽くなる
  10 ビットで書く … 色と凹凸は、同じ誤差で 1〜2 割軽い（av1.py）。透過は 0 と 255 がほとんどなので、8 ビットのままにする
  粗さは粗く … 粗さと金属の誤差は、描いた色にはほとんど出ない。描いた色の誤差が、色と凹凸の分から増えないところまで粗くする
画質は、絵ごとに決めてある（skins.json）。"""

import io, json, os, sys
from concurrent.futures import ProcessPoolExecutor
from functools import cache
import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import distance_transform_edt, gaussian_filter
import av1
from avif import lift

R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TEX = f'{R}/public/tex/p_'
# 絵ごとの画質。色 c・凹凸 n・粗さと金属 m は [割り当て方, 粗さ 0〜63, 弱い模様を先に強める割合]、透過 a は 0〜100 で、大きいほど細かい。
# 前に配っていた絵と比べて、いちばん軽い所を選んだ。色と凹凸は、使う所の誤差、場所ごとの模様の似方、弱い模様の明るさの強さが前に並ぶ所。
# 粗さと金属は、絵そのものは前より粗い。10 通りの光で塗った色の誤差が、前に並ぶ所
QUALITY = json.load(open(f'{R}/pipeline/skins.json'))
FRESH = dict(c=['iq', 20, 0.25], n=['ssim', 28, 0.5], m=['psnr', 44, 0], a=60)  # skins.json にない、新しい小物の画質
# 割り当て方。ssim と iq は、弱い模様に多めに割り当てる
STYLES = dict(psnr=('--tune=psnr',), ssim=('--tune=ssim', '--deltaq-mode=3'), iq=('--tune=iq',))
TWINS = {  # 中身が同じか、ほとんど同じ絵。両方の使う所を残した 1 枚を、両方の名前で置く（束ねるときに 1 つになる）
    'plastic_broom_bristles': ('plastic_broom', 'nm'),
    'exterior_aircon_unit_rusted_02': ('exterior_aircon_unit_02', 'na'),
}
MARGIN = {1024: 3, 512: 2}  # 使う所のまわりに、元のまま残す幅（画素）。縮小版と 4×4 画素の塊に、塗った色がにじまないため
EDGE = 48  # 透過で、同じように残す幅。葉の途中で切ってある形では、切り口の先まで消すと、縮小版で縁が痩せ、遠くの葉と影が細くなる
CLEAR = 40  # 透過がこれより低い所は、近くに見える画素がなければ、色も凹凸も要らない
SPEED = 3


# ---------------------------------------------------------------- 使う所


def paint(uv, n):
    """展開図の三角形が掛かる画素。0〜1 の外の座標は、繰り返しとして折り返す。"""
    uv = uv - np.floor(uv.min(1) + 1e-5)[:, None]
    k = int(np.clip(np.ceil(uv.max(initial=0) - 1e-4), 1, 4))
    im = Image.new('L', (n * k, n * k))
    d = ImageDraw.Draw(im)
    for t in uv * n - 0.5:
        d.polygon([tuple(p) for p in t], fill=255, outline=255)
    return (np.asarray(im) > 0).reshape(k, n, k, n).any((0, 2))


def grow(m, r):
    """r 画素だけ広げる。絵は繰り返して貼るので、端の外は反対側に続く。"""
    k = int(np.ceil(r))
    return (distance_transform_edt(~np.pad(m, k, mode='wrap')) <= r)[k:-k, k:-k]


@cache
def spread(name, n):
    """近くの形が使う所と、遠くの軽い形だけが使う所。画面の 1 点は 2×2 画素を混ぜて読むので、1 画素あまり広げる。"""
    out = []
    for far in 'near', 'far':
        path = f'{R}/build/spread/{name}_{far}.f32'
        if far == 'far' and not os.path.exists(path):  # 遠くの形がない小物
            uv = np.zeros((0, 3, 2))
        else:
            uv = np.fromfile(path, np.float32).reshape(-1, 3, 2)
        out.append(grow(paint(uv, n), 1.5))
    return out


def used(name, n, whole=False):
    """n 画素の絵で、要る所（近く, 遠くだけ）。whole は、透けて見えない所も含める。"""
    names = [name] + [k for k, (to, _) in TWINS.items() if to == name]
    near, far = (np.any([spread(k, 1024)[i] for k in names], 0) for i in (0, 1))
    alpha = picture(name, '_c')[..., 3]
    if not whole and alpha.min() < 250:
        shown = grow(np.asarray(Image.fromarray(alpha).resize((1024, 1024), Image.BILINEAR)) > CLEAR, 3)
        near, far = near & shown, far & shown
    f = 1024 // n
    near, far = (m.reshape(n, f, n, f).any((1, 3)) for m in (near, far))
    return near, far & ~near


# ---------------------------------------------------------------- 原本


@cache
def picture(name, part):
    return np.asarray(Image.open(f'{R}/build/tex/p_{name}{part}.png'))


def source(name, kind):
    """原本。色は (縦, 横, 3)、ほかは灰色。凹凸は x と y、粗さは（金属があれば）粗さと金属を、縦に積む。"""
    a = picture(name, '_c' if kind in 'ca' else '_n').astype(np.float32)
    if kind == 'c':
        return a[..., :3]
    if kind == 'a':
        return a[..., 3]
    if kind == 'n':
        return np.vstack([a[..., 0], a[..., 1]])
    return a[..., 2] if a[..., 3].max() < 4 else np.vstack([a[..., 2], a[..., 3]])


def layers(a):
    """灰色の絵に積んである、正方形の 1 枚ずつ。"""
    return np.split(a, a.shape[0] // a.shape[1])


def blend(p, known):
    """known の外を、近くの色からなめらかに広げて埋める。半分ずつ縮めながら平均し、広げながら戻す。"""
    p = p[..., None] if p.ndim == 2 else p
    w = known[..., None].astype(np.float32)
    steps = [(p * w, w)]
    while len(steps[-1][0]) > 1:
        c, w = (x.reshape(len(x) // 2, 2, len(x) // 2, 2, -1).sum((1, 3)) for x in steps[-1])
        steps.append((c / np.maximum(w, 1e-6), (w > 0).astype(np.float32)))
    out = steps.pop()[0]
    for c, w in reversed(steps):
        wide = [np.asarray(Image.fromarray(out[..., k]).resize(c.shape[:2], Image.BILINEAR)) for k in range(c.shape[2])]
        out = np.where(w > 0, c, np.stack(wide, -1))
    return out[..., 0] if out.shape[2] == 1 else out


def filled(a, near, far):
    """使わない所を塗った絵。遠くの形だけが使う所は、ぼかした元の色にする。"""
    n = a.shape[1]
    keep = grow(near, MARGIN.get(n, 2))

    def one(p):
        soft = np.stack([gaussian_filter(q, n / 256, mode='wrap') for q in np.atleast_3d(p).transpose(2, 0, 1)], -1).reshape(p.shape)
        return blend(np.where(keep.reshape(n, n, *[1] * (p.ndim - 2)), p, soft), keep | far)

    return one(a) if a.ndim == 3 else np.vstack([one(p) for p in layers(a)])


# ---------------------------------------------------------------- 書き出し


def alpha(a, near, far, q):
    """透過。ほとんどが 0 か 255 なので、色数の少ない絵のための道具が使える 8 ビットの方が軽い。"""
    whole = grow(near | far, EDGE)
    f = io.BytesIO()
    options = {'tune': 'psnr', 'tune-content': 'screen'}
    Image.fromarray(np.where(whole, a, 0).astype(np.uint8)).save(f, 'AVIF', quality=q, speed=SPEED, max_threads=1, advanced=options)
    return f.getvalue(), np.asarray(Image.open(f).convert('L'), np.float32)


def off(a, b, use):
    """使う所での、誤差の大きさ（255 段階）。"""
    use = use if a.ndim == 3 else np.vstack([use] * len(layers(a)))
    return float(np.sqrt(np.mean((b - a)[use] ** 2, dtype=np.float64)))


def write(job):
    """1 枚を書き出す。戻り値は、記録の 1 行。"""
    name, kind = job
    path = f'{TEX}{name}_{kind}.avif'
    to, shared = TWINS.get(name, ('', ''))
    if kind in shared:
        name = to
    a = source(name, kind)
    near, far = used(name, a.shape[1], whole=kind == 'a')
    how = QUALITY.get(name, {}).get(kind, FRESH[kind])
    if kind == 'a':
        data, b = alpha(a, near, far, how)
    else:
        style, q, gain = how
        x = filled(a, near, far)
        if gain:  # 弱い模様は、圧縮でならされて弱まる。先に少し強めておくと釣り合う。色みは控えめにする
            x = np.clip(lift(x, (gain, 0.7 * gain, 0.7 * gain) if kind == 'c' else (gain,) * len(layers(a))), 0, 255)
        data, b = av1.encode(x, q, SPEED, STYLES[style])
    with open(path, 'wb') as f:
        f.write(data)
    return f'{os.path.basename(path)} {len(data) / 1e3:.1f} kB 画質 {how} 使う所 {near.mean():.2f} 誤差 {off(a, b, near):.2f}'


def current(name, kind):
    """もう書き出してあって、その後、使う所が変わっていない絵。"""
    path = f'{TEX}{name}_{kind}.avif'
    group = {name, TWINS.get(name, (name,))[0]} | {k for k, (to, _) in TWINS.items() if to == name}
    files = [f'{R}/build/spread/{k}_{part}.f32' for k in group for part in ('near', 'far')]
    return os.path.exists(path) and os.path.getmtime(path) > max(os.path.getmtime(f) for f in files if os.path.exists(f))


def main(only):
    names = sorted(f[:-9] for f in os.listdir(f'{R}/build/spread') if f.endswith('_near.f32'))  # 形が使っている絵だけ
    jobs = [(n, k) for n in names for k in 'canm' if (not only or n in only) and (k != 'a' or picture(n, '_c')[..., 3].min() < 250)]
    jobs = [j for j in jobs if not current(*j)]
    with ProcessPoolExecutor(int(os.environ.get('THREADS', 0)) or None) as ex:
        for line in ex.map(write, jobs):
            print(line, flush=True)


if __name__ == '__main__':
    main(sys.argv[1:])
