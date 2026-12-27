"""素材写真をゲーム用の 2 枚組に詰め替える。 *_c = 色 + 粗さ(α)、 *_n = 凹凸 XY + 陰(B)。
ブロック塀（cblock）・銅板（dohan）・遠景の瓦（kawara_far）は、写真を使わず、式から作る。ゲームでは、同じ式を
src/render/made.wgsl が起動時に計算する（控えは handmade.ts）。1 つを直したら、残りも直し、made.py を走らせる（合っているかは tests/made.mjs で分かる）。
使い方: python3 textures.py [名前 ...]   -> build/tex/*.png"""

import os, sys
import numpy as np
from PIL import Image
from materials import MATERIALS

R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC, OUT = R + '/assets/tex/', R + '/build/tex/'
os.makedirs(OUT, exist_ok=True)
BIG = {
    'asphalt',
    'cblock',
    'concrete_dirty',
    'yakisugi',
    'mortar_white',
    'mortar_beige',
    'mortar_yellow',
    'planks_dark',
    'planks_grey',
    'soil',
    'grass',
    'concrete',
}


def load(p, n):
    return np.asarray(Image.open(p).convert('RGB').resize((n, n), Image.LANCZOS), np.float32) / 255


def lin(c):
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


def save(name, col, rough, nor, ao):
    q = lambda *a: Image.fromarray((np.clip(np.dstack(a), 0, 1) * 255 + 0.5).astype(np.uint8))
    q(col, rough).save(f'{OUT}{name}_c.png')
    q(nor[..., 0], nor[..., 1], ao).save(f'{OUT}{name}_n.png')


def normal(h, m):
    """高さ h (m)、一辺 m メートルの繰り返し模様から法線（OpenGL 向き、画像は上が +v）。"""
    n = h.shape[0]
    d = m / n
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) / (2 * d)
    dy = -(np.roll(h, -1, 0) - np.roll(h, 1, 0)) / (2 * d)
    N = np.dstack([-dx, -dy, np.ones_like(h)])
    return N / np.linalg.norm(N, axis=2, keepdims=True)


def waves(n, f, seed):
    """細かさの違う 4 段の乱数を重ねた、なめらかなむら。"""
    g = np.random.default_rng(seed)
    o = np.zeros((n, n), np.float32)
    for k in range(4):
        m = f * 2**k
        a = Image.fromarray(np.tile(g.random((m, m)).astype(np.float32), (3, 3)))
        o += np.asarray(a.resize((3 * n, 3 * n), Image.BICUBIC))[n : 2 * n, n : 2 * n] / 2**k
    return o


def noise(n, f, seed):
    o = waves(n, f, seed)
    return (o - o.min()) / np.ptp(o)


def bell(n, seed):
    """釣り鐘形に散らばる n × n 個の値（標準偏差 0.5）。GPU でも同じ値を作れるように、2 進数で 64 桁の乱数 1 つを、半分ずつ使う。"""
    r = np.random.default_rng(seed).bit_generator.random_raw((n, n))
    far, turn = (r >> 32) / 2**32, (r & 0xFFFFFFFF) / 2**32
    return 0.5 * np.sqrt(-2 * np.log(np.maximum(far, 1e-9))) * np.cos(2 * np.pi * (turn - 0.5))


def ss(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def plain(t):
    n = 2048 if t in BIG else 1024
    c, a, o = load(f'{SRC}{t}_diff.jpg', n), load(f'{SRC}{t}_arm.jpg', n), load(f'{SRC}{t}_nor.jpg', n)
    save(t, c, a[..., 1], o, a[..., 0])


def cblock(n=2048, m=1.6):
    """390×190 mm のブロックを 200 mm ごとに芋目地で積む（日本の塀の普通の積み方）。"""
    g = np.random.default_rng(4)
    g.normal(0, 1, (n, n))  # 使わない値。ブロックの色と穴の並びを変えないように、前にざらつきで使っていた分だけ進める
    grain = np.asarray(Image.fromarray(bell(n // 2, 4).astype(np.float32)).resize((n, n), Image.BICUBIC))
    y, x = np.meshgrid((np.arange(n) + 0.5) / n * m, (np.arange(n) + 0.5) / n * m, indexing='ij')
    v = m - y
    wob = (noise(n, 24, 1) - 0.5) * 0.003
    d = np.minimum(0.2 - np.abs((x % 0.4) - 0.2), 0.1 - np.abs((v % 0.2) - 0.1)) + wob
    joint = 1 - ss(0.0042, 0.0085, d)
    i, j = (x // 0.4).astype(int) % 4, (v // 0.2).astype(int) % 8
    tone = g.normal(1, 0.085, (4, 8))[i, j]
    warm = g.normal(0, 0.022, (4, 8))[i, j]
    pore = np.asarray(Image.fromarray((g.random((n // 2, n // 2)) > 0.955).astype(np.float32)).resize((n, n), Image.BICUBIC))
    fine = noise(n, 128, 2)
    stain = noise(n, 5, 7)
    pit = np.clip(pore, 0, 1) * (1 - joint)
    h = -0.0055 * joint - 0.0014 * pit + 0.0009 * fine + 0.00028 * grain + g.normal(0, 0.0012, (4, 8))[i, j]
    base = (
        np.array([0.285, 0.277, 0.258])
        * (1 + 0.16 * grain + 0.30 * (stain - 0.5))[..., None]
        * tone[..., None]
        * (1 + warm[..., None] * [1, 0, -1])
    )
    base = base * (1 - 0.42 * pit[..., None]) * (0.86 + 0.28 * fine[..., None])
    base = base * (1 - joint[..., None]) + np.array([0.235, 0.228, 0.212]) * (0.8 + 0.4 * fine[..., None]) * joint[..., None]
    save('cblock', srgb(base), np.clip(0.86 + 0.1 * fine, 0, 1), normal(h, m) * 0.5 + 0.5, 1 - 0.55 * joint - 0.4 * pit)


def kawara_far(n=1024):
    """桟瓦 8 列 × 9 段。横 2.12 m、縦 2.115 m。"""
    m = 2.12
    y, x = np.meshgrid((np.arange(n) + 0.5) / n * 9, (np.arange(n) + 0.5) / n * 8, indexing='ij')
    v = 9 - y
    i, j = x.astype(int) % 8, v.astype(int) % 9
    t, s = x % 1, v % 1
    g = np.random.default_rng(6)
    prof = np.where(t < 0.72, -0.018 * np.sin(np.pi * t / 0.72), 0.030 * np.sin(np.pi * (t - 0.72) / 0.28))
    h = prof + 0.030 * (1 - s)
    nn = normal(h.astype(np.float32), m)
    tone = g.normal(1, 0.13, (8, 9))[i, j]
    lip = 1 - ss(0.0, 0.10, 1 - s)
    ao = (1 - 0.75 * lip) * (1 - 0.35 * np.exp(-(((t - 0.70) / 0.05) ** 2))) * (1 - 0.3 * np.exp(-((t / 0.05) ** 2)))
    f = noise(n, 32, 9)
    base = np.array([0.115, 0.122, 0.130]) * (tone * (0.75 + 0.5 * f) * (0.35 + 0.65 * ao))[..., None]
    save('kawara_far', srgb(base), 0.42 + 0.2 * f, nn * 0.5 + 0.5, ao)


def grey(t, n=1024, base=0.42, k=1.0):
    """色を抜いて明るさだけの模様にする。材質の側で好きな色を掛ける。"""
    c, a, o = lin(load(f'{SRC}{t}_diff.jpg', n)), load(f'{SRC}{t}_arm.jpg', n), load(f'{SRC}{t}_nor.jpg', n)
    L = c @ np.array([0.3, 0.55, 0.15], np.float32)
    L = base * (1 + k * (L / L.mean() - 1))
    save(t, srgb(np.repeat(L[..., None], 3, 2)), a[..., 1], o, a[..., 0])


def dohan(n=1024, m=1.8):
    """緑青をふいた銅板の一文字葺き。1 枚 450×180 mm を半分ずつずらして重ねる。"""
    g = np.random.default_rng(11)
    y, x = np.meshgrid((np.arange(n) + 0.5) / n * m, (np.arange(n) + 0.5) / n * m, indexing='ij')
    v = m - y
    r = (v // 0.18).astype(int) % 10
    u = (x + (r % 2) * 0.225) % m
    c = (u // 0.45).astype(int) % 4
    s, t = (v % 0.18) / 0.18, (u % 0.45) / 0.45
    f, big, st = noise(n, 32, 21), noise(n, 5, 22), noise(n, 12, 23)
    lap = ss(0.0, 0.06, s)
    seam = ss(0.0, 0.012, np.minimum(t, 1 - t))
    tone = g.normal(1, 0.08, (10, 4))[r, c]
    hue = g.normal(0, 0.06, (10, 4))[r, c]
    h = 0.0035 * (1 - s) - 0.0012 * (1 - seam) + 0.0010 * (f - 0.5) + g.normal(0, 0.0006, (10, 4))[r, c]
    wear = ss(0.52, 0.80, 0.55 * big + 0.45 * st + hue)
    pat = np.array([0.255, 0.385, 0.325]) * (0.72 + 0.5 * f)[..., None]
    brown = np.array([0.135, 0.095, 0.070]) * (0.7 + 0.6 * f)[..., None]
    base = pat * (1 - wear[..., None] * 0.75) + brown * wear[..., None] * 0.75
    base = base * (tone * (0.45 + 0.55 * lap) * (0.7 + 0.3 * seam))[..., None]
    save(
        'dohan',
        srgb(base),
        np.clip(0.62 + 0.2 * (f - 0.5) - 0.12 * wear, 0, 1),
        normal(h.astype(np.float32), m) * 0.5 + 0.5,
        (0.4 + 0.6 * lap) * (0.6 + 0.4 * seam),
    )


def signs():
    import signs as S

    c, r = S.draw()
    n = 64
    Image.fromarray((np.dstack([c, r]) * 255 + 0.5).astype(np.uint8)).save(OUT + 'signs_c.png')
    q = np.zeros((n, n, 3), np.uint8)
    q[..., :2] = 128
    q[..., 2] = 255
    Image.fromarray(q).save(OUT + 'signs_n.png')


if __name__ == '__main__':
    for t in sys.argv[1:] or sorted({m['tex'] for m in MATERIALS.values() if m['tex']} | {'moss'}):
        {
            'cblock': cblock,
            'kawara_far': kawara_far,
            'dohan': dohan,
            'signs': signs,
            'shutter': lambda: grey('shutter'),
            'siding': lambda: grey('siding', k=0.8),
            'ftile': lambda: grey('ftile', k=0.9),
        }.get(t, lambda t=t: plain(t))()
        print(t, flush=True)
