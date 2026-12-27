"""壁・板・石の材質の絵を、色と凹凸だけで配れる形にする。粗さと陰は、ゲームの側が色と凹凸から見当を付け、外れた分だけを送る。

ほどく側は src/render/guess.wgsl（控えは guesswork.ts）。計算を変えたら、両方を直す。
使い方: uv run --with numpy --with scipy --with 'pillow>=13' guess.py [名前 ...]
        -> public/tex/{材質}_{c,n,a,m}.avif と、src/render/guesses.json

  c … 色。赤・緑・青を、その絵でいちばんよく変わる向きから順に 3 枚へ組み替え、縦に積む。色みの 2 枚はほとんど平らになる。
      得のない材質では、ふつうの色の絵（avif.py の write）のまま
  n … 凹凸。横と縦の傾きを、高さから来る成分と残りに組み替え、縦に積む。残りはほとんど平らになる。得のない材質では、傾きのまま
  a・m … 粗さと陰の、見当から外れた分。画面で分からないほど小さければ、送らない

合格の線は limits.json にある。前に配っていた絵より、元との差が大きくならず、薄い模様の残り方も劣らないように決めた。
  {材質}_c・_n … 差（error）、薄い模様の相関（faint）、色のむら（tint）。avif.py と同じ。power は、薄い模様の強さの比の下限、
    worn は、細かい模様が消えた升の割合の上限
  {材質}_a・_m … 差。画面の上での差が増えなければ、粗さは ROUGH_SLACK 倍、陰は MASK_SLACK 倍まで超えてよい
  {材質} … 画面の上での差（seen.py）。その絵を使う材質のうち、いちばん明るい物といちばんつやのある物を、5 通りの光で調べた値
この線を守る組み合わせのうち、いちばん軽い物を選ぶ。線のない新しい材質では、模様の細かさから決める。"""

import glob, json, os, sys
from concurrent.futures import ProcessPoolExecutor
from functools import cache
import numpy as np
from PIL import Image
import avif
from av1 import encode
from avif import LIMITS, SHARE, YUV, faint, layers, lift, tint
from materials import MATERIALS
from seen import LIGHTS, looks

R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TABLE = R + '/src/render/guesses.json'
NAMES = [
    'yakisugi', 'mortar_beige', 'mortar_yellow', 'mortar_grey', 'planks_grey', 'planks_dark', 'planks_brown', 'deck', 'beam', 'hinoki',
    'paver', 'concrete', 'stone', 'ishigaki', 'siding', 'shutter', 'ftile', 'metal_rust', 'metal_green',
]  # fmt: skip
HERO = {'yakisugi'}  # 凹凸を 2K で持つ材質（export.py の HERO のうち、NAMES にある物）
ROUGH_SLACK, MASK_SLACK = 2, 1.6  # 粗さと陰の差を、線の何倍まで粗くしてよいか
ROUNDING = 12**-0.5  # 画面が値を整数に丸めるだけで出る差（段）。画面の上での差が、線からこれだけ外れるのは許す
UNSEEN = 0.025  # 明るさに対する割合で、これより小さい（1 段にも満たない）差は、見えないとみなす
# ふつうの書き出し方で、線のない絵に許す差（avif.py の write の keep と least）
RULES = dict(c=(0.32, 1.5), a=(0.4, 0.8), n=(0.25, 0.8), m=(0.45, 1.0))
LIGHTER = 0.92  # 仕上げの速さで書き出すと、見当を付けるときの、およそ何倍の大きさになるか
LEVELS = 6  # 見当に使う絵の段数。1 段ごとに半分の大きさ
FAST, FINE = 6, 3  # 見当を付けるときと、仕上げの、書き出しの速さ
TAPS = [(y, x) for y in (-1, 0, 1) for x in (-1, 0, 1)]

rms = lambda a, b: float(np.sqrt(np.mean((a.astype(np.float64) - b) ** 2)))
whole = lambda a: np.clip(np.round(a), 0, 255).astype(np.float32)
stack = lambda a: np.concatenate(list(np.moveaxis(a, 2, 0)))
unstack = lambda p, k: np.stack(np.split(p, k), -1)


def source(name):
    """元の絵。色 (n, n, 3)、粗さ (n, n)、凹凸 (h, h, 2)、陰 (h, h)。どれも 0〜255。"""
    c = np.asarray(Image.open(f'{R}/build/tex/{name}_c.png'), np.float32)
    im = Image.open(f'{R}/build/tex/{name}_n.png')
    if name not in HERO and im.width > 1024:
        im = im.resize((1024, 1024), Image.LANCZOS)
    d = np.asarray(im, np.float32)
    return c[..., :3], c[..., 3], d[..., :2], d[..., 2]


# ---------------------------------------------------------------- 組み替え


class Tones:
    """赤・緑・青と、絵ごとの主成分 3 枚とのあいだの変換。"""

    def __init__(s, c):
        x = c.reshape(-1, 3).astype(np.float64)
        turn = np.linalg.eigh(np.cov(x[::5].T))[1][:, ::-1].T
        turn *= np.sign(turn.sum(1, keepdims=True) + 1e-9)
        z = x @ turn.T
        low, high = np.percentile(z, 0.001, 0), np.percentile(z, 99.999, 0)
        # 1 枚の値の幅が 255 に収まるなら、縮めない
        s.size = np.maximum(1, (high - low) / 253)
        s.back = np.round(turn.T * s.size, 5)
        s.base = np.round((low + high) / 2 @ turn - s.back @ np.full(3, 127.5), 3)
        s.into = np.linalg.inv(s.back)

    def pack(s, c):
        return stack((c - s.base) @ s.into.T)

    def unpack(s, p):
        return whole(unstack(p, 3) @ s.back.T + s.base)

    @staticmethod
    def planes(p):
        """回路が読む 3 枚。"""
        return unstack(p, 3)

    def table(s):
        return dict(base=s.base.tolist(), back=s.back.round(5).tolist())


class Bend:
    """凹凸の 2 枚と、「高さから来る成分・残り」とのあいだの変換。波に分け、波の進む向きに沿った傾きと、それに直角な傾きに分ける。"""

    def __init__(s, d):
        s.down = 1  # 縦の傾きの向き。1 か −1
        s.mean = [round(float(v), 3) for v in d.mean((0, 1))]
        ways = [(k, s.turn(d, -1j, k)) for k in (1, -1)]
        s.down, z = min(ways, key=lambda w: w[1].imag.std())
        s.gain = round(float(min(1, 126.5 / np.percentile(np.abs([z.real, z.imag]), 99.999))), 4)

    def turn(s, d, by, down=None):
        h = len(d)
        f = np.fft.fftfreq(h)
        r = np.hypot(f[:, None], f)
        r[0, 0] = 1
        x, y = np.where(np.arange(h) == h // 2, 0, f), np.where(np.arange(h) == h // 2, 0, f)[:, None]
        z = (d[..., 0] - s.mean[0]) + 1j * (down or s.down) * (d[..., 1] - s.mean[1])
        return np.fft.ifft2(np.fft.fft2(z) * by * (x - 1j * y) / r)

    def pack(s, d):
        z = s.turn(d, -1j)
        return np.concatenate([z.real, z.imag]) * s.gain + 127.5

    def unpack(s, p):
        g, u = np.split((p - 127.5) / s.gain, 2)
        h = len(g)
        f = np.fft.fftfreq(h)
        r = np.hypot(f[:, None], f)
        r[0, 0] = 1
        k = np.where(np.arange(h) == h // 2, 0, f)
        z = np.fft.ifft2(np.fft.fft2(g + 1j * u) * 1j * (k + 1j * k[:, None]) / r)
        return whole(np.stack([z.real + s.mean[0], s.down * z.imag + s.mean[1]], -1))

    def table(s):
        return dict(mean=s.mean, gain=s.gain, down=s.down)


class Flat:
    """組み替えずに送る凹凸。"""

    pack = staticmethod(stack)
    unpack = staticmethod(lambda p: whole(unstack(p, 2)))
    table = staticmethod(lambda: None)


# ---------------------------------------------------------------- 見当を付ける回路


def half(a):
    h, w, c = a.shape
    return a.reshape(h // 2, 2, w // 2, 2, c).mean((1, 3), dtype=np.float32)


def double(a):
    """なめらかに 2 倍へ広げる。GPU が絵を読むときの補い方と同じ。"""
    for ax in (0, 1):
        to = np.empty([n * (2 if i == ax else 1) for i, n in enumerate(a.shape)], np.float32)
        for k in (0, 1):
            to[(slice(None),) * ax + (slice(k, None, 2),)] = 0.75 * a + 0.25 * np.roll(a, 1 - 2 * k, ax)
        a = to
    return a


def pyramid(tones, dent, n):
    """回路が読む絵。大きさ n から始めて、半分ずつに縮める。凹凸の絵より大きな段では、色だけを読む。"""
    out = []
    while len(tones) > n:
        tones = half(tones)
    for _ in range(LEVELS):
        while len(dent) > len(tones):
            dent = half(dent)
        out.append(np.dstack([tones, dent]) if len(dent) == len(tones) else tones)
        tones = half(tones)
    return out


def around(a):
    """まわりの 3×3 画素の値を、9 枚に並べる。"""
    return np.concatenate([np.roll(a, (-y, -x), (0, 1)) for y, x in TAPS], -1)


DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
TOP = 31  # 重みの刻み。−31〜31 の整数を、1 文字ずつで書く


class Net:
    """小さな回路。段ごとに 3×3 画素を読んで channels 枚にし、粗い段から 2 倍に広げながら足す。
    いちばん細かい段で、最後の 1 枚のほかは負の値を 0 にし、重みを掛けて 1 枚にまとめる。"""

    def __init__(s, inputs, target, channels, middle, scale, steps=3000):
        n, K = len(target), channels - 1
        s.middle, s.scale = middle, scale
        rng = np.random.default_rng(0)
        at = rng.permutation(n * n)[:200000]
        y, x = at // n, at % n
        cols = []
        for i, p in enumerate(inputs):
            q = (p - middle[: p.shape[2]]) / scale[: p.shape[2]]
            for _ in range(i):
                q = double(q)
            cols += [q[(y + a * 2**i) % n, (x + b * 2**i) % n] for a, b in TAPS]
        s.shapes = [p.shape[2] * 9 for p in inputs]
        X = np.concatenate(cols, 1).astype(np.float32)
        t = target.ravel()[at]
        s.out = [float(t.mean()), float(t.std()) + 1e-3]
        t = ((t - s.out[0]) / s.out[1]).astype(np.float32)
        m, D = X.shape
        eye = 3e-4 * m * np.eye(D, dtype=np.float32)
        line = np.linalg.solve(X.T @ X + eye, X.T @ t).astype(np.float32)  # 折れ線を通さない分は、先に最小二乗で求める
        W = (rng.normal(size=(D, K)) / np.sqrt(D)).astype(np.float32)
        b, o, c = (rng.normal(size=K) * 0.5).astype(np.float32), np.zeros(K, np.float32), np.zeros(1, np.float32)
        P = [W, b, o, line, c]
        first, second = [np.zeros_like(p) for p in P], [np.zeros_like(p) for p in P]
        size = 8192
        for i in range(steps):
            k = rng.integers(0, m - size)
            xs = X[k : k + size]
            h = xs @ W + b
            u = np.maximum(h, 0)
            e = (u @ o + xs @ line + c - t[k : k + size]) * (2 / size)
            g = e[:, None] * o * (h > 0)
            grads = xs.T @ g, g.sum(0), u.T @ e, xs.T @ e, e.sum(keepdims=True)
            rate = 3e-3 * (1 + np.cos(np.pi * i / steps)) + 1e-5
            for p, q, v1, v2, slow in zip(P, grads, first, second, (1, 1, 1, 0.3, 1)):
                v1 += 0.1 * (q - v1)
                v2 += 0.001 * (q * q - v2)
                p -= slow * rate * v1 / (1 - 0.9 ** (i + 1)) / (np.sqrt(v2 / (1 - 0.999 ** (i + 1))) + 1e-8)
        # 重みを整数に丸め、出口の重みを求め直して、丸めた分の外れを吸収する
        s.step = np.maximum(np.abs(W).max(0), 1e-6) / TOP
        s.whole = np.round(W / s.step)
        A = np.hstack([np.maximum(X @ (s.whole * s.step) + b, 0), X, np.ones((m, 1), np.float32)]).astype(np.float64)
        z = np.linalg.solve(A.T @ A + 3e-4 * m * np.eye(A.shape[1]), A.T @ t)
        line = z[K:-1]
        step = np.abs(line).max() / TOP
        s.whole = np.hstack([s.whole, np.round(line / step)[:, None]])
        s.step = np.append(s.step, step).round(7)
        s.bias = np.append(b, float((t - A[:, :K] @ z[:K] - X @ (s.whole[:, -1] * step)).mean())).round(5)
        s.turn = np.append(z[:K], 1).round(5)
        s.out = [round(v, 4) for v in s.out]

    def __call__(s, inputs):
        """見当の絵（0〜255 の実数）。"""
        weights = np.split((s.whole * s.step).astype(np.float32), np.cumsum(s.shapes)[:-1])
        sum_ = 0
        for p, w in reversed(list(zip(inputs, weights))):
            k = p.shape[2]
            q = around(((p - s.middle[:k]) / s.scale[:k]).astype(np.float32)) @ w
            sum_ = q + (double(sum_) if np.ndim(sum_) else 0)
        h = sum_ + s.bias.astype(np.float32)
        h[..., :-1] = np.maximum(h[..., :-1], 0)
        return (h @ s.turn.astype(np.float32)) * s.out[1] + s.out[0]

    def table(s):
        text = ''.join(DIGITS[int(v) + TOP] for v in s.whole.ravel())
        lists = {k: np.asarray(getattr(s, k)).tolist() for k in ('step', 'bias', 'turn', 'out')}
        return dict(weights=text, **lists)


# ---------------------------------------------------------------- いちばん軽い組み合わせを探す


def sample(planes, count=512):
    """画面での見え方を調べる画素。絵の全体から、縦横とも等間隔に抜き出す（陰影は 1 画素ずつ計算できるので、これで足りる）。"""
    return [p[len(p) // count // 2 :: len(p) // count, len(p) // count // 2 :: len(p) // count] for p in planes]


def wears(name):
    """この絵を使う材質のうち、いちばん明るい物と、いちばんつやのある物。"""
    use = [k for k, m in MATERIALS.items() if m['tex'] == name]
    shiny = min(use, key=lambda k: MATERIALS[k]['rough'][0] + MATERIALS[k]['rough'][1])
    return sorted({max(use, key=lambda k: sum(MATERIALS[k]['tint'])), shiny})


class Screen:
    """元の絵との、画面の上での差。"""

    def __init__(s, name, planes):
        s.names, s.truth = wears(name), sample(planes)
        s.sight = {w: looks(w, *s.truth) for w in s.names}
        s.bright = np.array([p.mean() for w in s.names for p in s.sight[w].values()])  # 平均の明るさ

    def __call__(s, **swap):
        """swap の面だけを差し替えたときの差。材質と光の当たり方ごとに並べる。"""
        planes = [swap.get(k, p) for k, p in zip('cadm', s.truth)]
        out = []
        for w in s.names:
            new = looks(w, *planes)
            out += [rms(s.sight[w][k], new[k]) for k in LIGHTS]
        return np.array(out)


HOW = dict(
    ssim=('--tune=ssim', '--deltaq-mode=0'),
    psnr=('--tune=psnr', '--deltaq-mode=0'),
    iq=('--tune=iq',),  # 平らな所に、多めに割り当てる
)


def write(a, q, speed, tune='ssim'):
    """灰色の絵を 10 ビットの AVIF にする。戻り値は、中身とほどいた絵。"""
    # 大きな絵は、ブラウザが手分けしてほどけるように、約 1024 画素ごとに分ける
    tiles = [f'--tile-{k}={int(np.log2(max(n / 1024, 1)))}' for k, n in zip(('rows', 'columns'), a.shape)]
    return encode(a, q, speed, (*HOW[tune], '--threads=3', *tiles))


def coarsest(good, low=1, high=63):
    """good になる、いちばん粗い q。"""
    while low < high:
        q = (low + high + 1) // 2
        low, high = (q, high) if good(q) else (low, q - 1)
    return low


def faces(a):
    """薄い模様を調べる面。色では明るさと色みの 2 成分、凹凸では 1 枚ずつ。"""
    return layers(a) if a.shape[2] == 3 else list(np.moveaxis(a, 2, 0))


def worn(a, b, n=16):
    """a の細かい模様が、b で消えていないか。模様のある n 画素四方の升のうち、強さが 3 割に満たない升の割合と、強さの比の中央値。"""
    a, b = (avif.detail(p).reshape(len(p) // n, n, -1, n).std((1, 3)) for p in (a, b))
    k = a > 1.2
    return (float((b[k] < 0.3 * a[k]).mean()), float(np.median(b[k] / a[k]))) if k.mean() > 0.01 else (0, 1)


class Plane:
    """送る絵 1 枚。q を変えて書き出したときの、大きさと差を調べる。sent は送る絵、undo は元の形へ戻す関数、truth は元の絵。
    line は守る線で、floors は、面ごとの薄い模様の相関の下限。extra は、いっしょに送る表の大きさ。"""

    def __init__(s, sent, undo, truth, line=None, floors=(), extra=0, tune='ssim'):
        s.sent, s.undo, s.truth, s.line, s.floors, s.extra, s.tune = sent, undo, truth, line or {}, floors, extra, tune
        s.done = {}

    def __call__(s, q, speed):
        """戻り値は（中身, ほどいたままの絵, 元の形に戻した絵, 元との差, 薄い模様の強さの比, 薄い模様が残っているか）。"""
        if (q, speed) not in s.done:
            data, sent = write(s.sent, q, speed, s.tune)
            back = s.undo(sent)
            kept = [(faint(a, b), f) for a, b, f in zip(faces(s.truth), faces(back), s.floors) if f] if s.floors else []
            good = all(k[2] >= f for k, f in kept)
            if 'tint' in s.line:
                good &= tint(s.truth, back) <= s.line['tint']
            if 'worn' in s.line:
                good &= all(worn(a, b)[0] <= s.line['worn'] for a, b in zip(faces(s.truth), faces(back)))
            s.done[q, speed] = data, sent, back, rms(back, s.truth), [k[1] for k, _ in kept], good
        return s.done[q, speed]

    def within(s, error, speed, near=None):
        """差が error 以下で、薄い模様も残る、いちばん粗い q。near は、見当のついている q。"""
        good = lambda q: s(q, speed)[3] <= error and s(q, speed)[5]
        if near is None:
            return coarsest(good)
        while near > 1 and not good(near):
            near -= 1
        while near < 63 and good(near + 1):
            near += 1
        return near

    def options(s, error):
        """線を守る、いちばん粗い q から、少しずつ細かくした物の並び。"""
        q = s.within(error, FAST)
        return [Option(len(s(k, FAST)[0]) + s.extra, s, k, s(k, FAST)[2]) for k in range(q, max(q - 10, 0), -1)]


class Option:
    """1 枚の送り方。size は見込みの大きさ、picture は出来上がり。"""

    def __init__(s, size, plane, q, picture):
        s.size, s.plane, s.q, s.picture = size, plane, q, picture


class Ready:
    """ふつうの書き出し方（avif.py の write）の絵。これより軽くならない面では、これをそのまま使う。"""

    tune, channels, net, extra = 'avif.py', 0, None, 0

    def __init__(s, name, k, truth):
        path = f'{R}/build/guess/plain/{name}_{k}.avif'
        avif.write(stack(truth) if k == 'n' else truth, path, *RULES[k])
        s.packer = s
        s.data = open(path, 'rb').read()
        s.back = np.asarray(Image.open(path).convert('RGB' if k == 'c' else 'L'), np.float32)
        if k == 'n':
            s.back = unstack(s.back, 2)
        s.error = rms(s.back, truth)

    def __call__(s, q, speed):
        return s.data, s.back, s.back, s.error, [], True

    def options(s, error):
        return [Option(len(s.data) / LIGHTER, s, 0, s.back)]

    @staticmethod
    def planes(p):
        """回路が読む 3 枚。明るさと、色みの 2 成分。"""
        return p @ YUV.T

    table = staticmethod(lambda: None)


def lightest(packer, truth, line):
    """組み替え方 packer で、線を守る、いちばん軽い送り方。書き出し方と、薄い模様の強め方を試す。"""
    use = [bool(f) and faint(p, p)[0] >= SHARE for p, f in zip(faces(truth), line['faint'])]
    floors = [f if u else None for f, u in zip(line['faint'], use)]
    lows = [low for low, u in zip(line.get('power', [0.8] * 3), use) if u]
    tries = []

    def attempt(tune, gains):
        a = truth
        if any(gains):
            a = lift(truth, gains) if truth.shape[2] == 3 else unstack(lift(stack(truth), gains), 2)
        p = Plane(packer.pack(a), packer.unpack, truth, line, floors, tune=tune)
        p.packer = packer
        r = p(p.within(line['error'], FAST), FAST)
        # 薄い模様の強さが外れた分は、大きさに換算して比べる
        off = max([max(low - v, v - 1.2, 0) for v, low in zip(r[4], lows)], default=0)
        tries.append(((r[3] > line['error'] or not r[5], len(r[0]) * (1 + 2 * off)), p, tune, gains, r[4]))

    best = lambda: min(tries, key=lambda t: t[0])
    for tune in HOW:
        attempt(tune, [0] * len(use))
    if any(use):
        for g in (0.5, 1):
            attempt(best()[2], [g * u for u in use])
        for _ in range(2):  # 仕上がりの強さを見て、面ごとに強め方を直す
            _, _, tune, gains, strength = best()
            strength = iter(strength)
            aim = [np.clip((1 + g) / max(next(strength), 0.2) - 1, 0, 2) if u else 0 for g, u in zip(gains, use)]
            attempt(tune, [round(float(g + a) / 2, 2) for g, a in zip(gains, aim)])
    return best()[1]


class Guess:
    """見当と、外れた分。channels が 0 なら見当を付けず、絵をそのまま送る。"""

    def __init__(s, reads, truth, channels, steps=3000):
        inputs, middle, scale = reads
        s.channels = channels
        s.net = Net(inputs, truth, channels, middle, scale, steps) if channels else None
        guess = s.net(inputs) if channels else np.full(truth.shape, 127.5, np.float32)
        s.extra = len(json.dumps(s.net.table())) * 0.7 if channels else 0  # プログラムに入れ、配信のときに縮んだ大きさ
        s.alone = whole(guess)
        s.error = rms(s.alone, truth) if channels else 1e9
        s.rest = Plane(truth - guess + 127.5, lambda p: whole(guess + p - 127.5), truth, extra=s.extra)

    def options(s, error, slack):
        """外れた分を送らないときと、いろいろな細かさで送るとき。"""
        out = [Option(s.extra, s, None, s.alone)] if s.error <= error * slack else []
        for k in (0.4, 0.55, 0.7, 0.85, 1, 1.25, 1.5, 1.75, 2):
            if k <= slack and error * k < s.error * 0.98:
                q = s.rest.within(error * k, FAST)
                out.append(Option(len(s.rest(q, FAST)[0]) + s.extra, s, q, s.rest(q, FAST)[2]))
        return out


def frontier(options, truth):
    """軽い順に並べ、大きいのに元に近くならない物を除く。"""
    out = []
    for o in sorted(options, key=lambda o: o.size):
        o.error = rms(o.picture, truth)
        if not out or o.error < out[-1].error:
            out.append(o)
    return out


def choose(name, lines, log=print):
    """線 lines を守る、いちばん軽い送り方。戻り値は、配るファイル・表・記録・出来上がりの絵。"""
    truth = dict(zip('cadm', source(name)))
    plain = {k: Ready(name, f, truth[k]) for k, f in zip('cadm', 'canm')}
    dents = [plain['d'], *(lightest(b, truth['d'], lines['n']) for b in (Flat(), Bend(truth['d'])))]
    colors = [plain['c'], lightest(Tones(truth['c']), truth['c'], lines['c'])]
    # 色の送り方は、大きさが近ければ、両方で最後まで試す
    sizes = [p.options(lines['c']['error'])[0].size for p in colors]
    tries = [fill(name, lines, truth, p, dents, plain, log) for p, size in zip(colors, sizes) if size < min(sizes) * 1.25]
    return min(tries, key=lambda t: (t[2]['over'] > 1.01, sum(t[2]['size'].values()) + t[2]['table']))


def fill(name, lines, truth, color, dents, plain, log):
    """色の送り方が決まった後の、残りの組み合わせ。"""
    truth = list(truth.values())
    c, a, d, m = truth
    screen = Screen(name, truth)
    seen = np.maximum(np.hypot(lines['seen'], ROUNDING), np.minimum(screen.bright * UNSEEN, 1))

    def reads(sent, x):
        """粗さと陰の回路が読む絵と、その平均と幅。sent は届いた色の絵、x は出来上がりの凹凸。"""
        t = color.packer.planes(sent)
        base = pyramid(t, x, len(m))
        spread = np.concatenate([p.reshape(-1, 5)[::7] for p in base[1:4]]).std(0)
        middle, scale = np.round(base[-1].mean((0, 1)), 2), np.round(np.maximum(spread, 2), 2)
        return (pyramid(t, x, len(a)), middle, scale), (base, middle, scale)

    def over(pictures):
        """画面の上での差が、線の何倍か。光の当たり方ごとに並べる。"""
        return screen(**dict(zip('cadm', sample(pictures)))) / seen

    rows = [color.options(lines['c']['error']), None, [o for p in dents for o in p.options(lines['n']['error'])], None]
    first = min(rows[2], key=lambda o: o.size)
    read = reads(color(rows[0][0].q, FAST)[1], first.picture)
    for i, k, slack, r in ((1, 'a', ROUGH_SLACK, read[0]), (3, 'm', MASK_SLACK, read[1])):
        rows[i] = [o for n in (0, 4, 8, 16) for o in Guess(r, truth[i], n, 1500).options(lines[k]['error'], slack)]
        # 差が線に収まっていても、細かい模様が消えて平らになった物は使わない
        rows[i] = [o for o in rows[i] if (w := worn(truth[i], o.picture))[0] <= 0.1 and w[1] >= 0.5]
        rows[i] += plain[k].options(lines[k]['error'])
    rows = [frontier(r, t) for r, t in zip(rows, truth)]

    @cache
    def ratio(*at):
        return over([r[i].picture for r, i in zip(rows, at)])

    def moved(at, k, by):
        return tuple(i + by * (j == k) for j, i in enumerate(at))

    def weight(at):
        return sum(r[i].size for r, i in zip(rows, at))

    def coarser(at):
        """線を守れるかぎり、粗くする。"""
        for k in sorted(range(4), key=lambda k: weight(at) - weight(moved(at, k, -1)) if at[k] else 0, reverse=True):
            while at[k] and ratio(*moved(at, k, -1)).max() <= 1:
                at = moved(at, k, -1)
        return at

    # いちばん軽い所から始め、画面の上での差が線に収まるまで、増える大きさのわりに効く面から細かくする
    at = (0,) * 4
    while ratio(*at).max() > 1:
        steps = [moved(at, k, by) for k in range(4) for by in (1, 3) if at[k] + by < len(rows[k])]
        gain = lambda to: (np.maximum(ratio(*at), 1).sum() - np.maximum(ratio(*to), 1).sum()) / (weight(to) - weight(at))
        if not steps or gain(to := max(steps, key=gain)) <= 0:
            break
        at = to
    # 1 つの面を細かくして、その分だけほかの面を粗くした方が軽くなるなら、そうする
    at = coarser(at)
    while ratio(*at).max() <= 1:
        swaps = [coarser(moved(at, k, by)) for k in range(4) for by in (1, 2, 4) if at[k] + by < len(rows[k])]
        if not swaps or weight(to := min(swaps, key=weight)) >= weight(at) * 0.998:
            break
        at = to
    u, x, v, y = chosen = [r[i] for r, i in zip(rows, at)]
    dent = v.plane
    note = [f'{o.plane.tune if k in "cd" else o.plane.channels} {o.size / 1e3:.1f} kB {o.error:.2f}' for k, o in zip('cadm', chosen)]
    log(name, type(color.packer).__name__, type(dent.packer).__name__, *note)

    # 仕上げの速さで書き出す。見当は、実際に配る色と凹凸から付け直す
    def finish(qc, qd):
        pictures = [color(qc, FINE)[2], None, dent(qd, FINE)[2], None]
        files, nets, read = dict(c=color(qc, FINE)[0], n=dent(qd, FINE)[0]), [], reads(color(qc, FINE)[1], pictures[2])
        for i, k, o, r in zip((1, 3), 'am', (x, y), read):
            g = o.plane
            if g.channels or o.q:
                g = Guess(r, truth[i], g.channels)
            nets.append(g)
            if o.q:
                files[k], _, pictures[i], *_ = g.rest(g.rest.within(o.error, FINE, o.q), FINE)
            elif g.channels:
                pictures[i] = g.alone
            else:
                files[k], pictures[i] = g.data, g.back
        return files, pictures, nets, float(over(pictures).max()), read[0][1:]

    def total(q):
        return len(color(q[0], FINE)[0]) + len(dent(q[1], FINE)[0])

    # 仕上げでは少し元に近くなるので、その分だけ粗くできる
    qs = [p.within(e, FINE, q) if q else 0 for p, q, e in ((color, u.q, u.error), (dent, v.q, v.error))]
    best, tried = None, set()
    for _ in range(6):
        tried.add(tuple(qs))
        result = finish(*qs)
        if result[3] <= 1.01 and (best is None or total(qs) < total(best[1])):
            best = result, list(qs)
        if result[3] > 1.01 and best is None:
            nexts = [[qs[0] - (qs[0] > 1), qs[1] - (qs[1] > 1)]]
        else:
            nexts = (
                [[qs[0] + (qs[0] > 0), qs[1]], [qs[0], qs[1] + (qs[1] > 0)]]
                if result[3] <= 1.01
                else [[best[1][0], best[1][1] + (best[1][1] > 0)]]
            )
            nexts = [
                q
                for q in nexts
                if all(p(k, FINE)[3] <= lines[n]['error'] and p(k, FINE)[5] for p, k, n in ((color, q[0], 'c'), (dent, q[1], 'n')))
            ]
        nexts = [q for q in nexts if tuple(q) not in tried]
        if not nexts:
            break
        qs = min(nexts, key=total)
    files, pictures, (rough, mask), worst, (middle, scale) = best[0] if best else result
    table = dict(tones=color.packer.table(), bend=dent.packer.table(), middle=middle.tolist(), scale=scale.tolist())
    table.update(rough=rough.net and rough.net.table(), mask=mask.net and mask.net.table())
    report = dict(size={k: len(v) for k, v in files.items()}, error=[round(rms(p, t), 3) for p, t in zip(pictures, truth)])
    report.update(table=round(rough.extra + mask.extra), over=round(worst, 3))
    return files, table, report, pictures


def fresh(name):
    """線のない材質の線。4×4 画素の中の値のばらつきの、決まった割合までの差を許す。"""
    out = {}
    for k, p in zip('canm', source(name)):
        keep, least = RULES[k]
        n = len(p) // 4
        spread = np.sqrt(p.reshape(n, 4, n, 4, -1).var((1, 3)).mean(-1)).mean()
        out[k] = dict(error=max(least, keep * float(spread)), faint=avif.NEW['color'] if k == 'c' else [avif.NEW['grey']] * 2)
    out['c']['tint'], out['n']['worn'] = avif.NEW['tint'], 0.01
    return dict(out, seen=[1e9] * (len(LIGHTS) * len(wears(name))))


def make(name):
    lines = {k: LIMITS[f'{name}_{k}'] for k in 'canm'} | dict(seen=LIMITS[name]['seen']) if name in LIMITS else fresh(name)
    files, table, report, planes = choose(name, lines, log=lambda *a: None)
    for f in glob.glob(f'{R}/public/tex/{name}_[canm].avif'):
        os.remove(f)
    for k, data in files.items():
        with open(f'{R}/public/tex/{name}_{k}.avif', 'wb') as f:
            f.write(data)
    # 出来上がり。元の絵と見比べるときと、ゲームの側の計算を確かめるとき（tests/guess.mjs）に使う
    c, a, d, m = (p.astype(np.uint8) for p in planes)
    for k, p in dict(c=c, a=a, n=np.dstack([d, m])).items():
        Image.fromarray(p).save(f'{R}/build/guess/{name}_{k}.png')
    size = ' '.join(f'{k} {v / 1e3:.0f}' for k, v in report['size'].items())
    note = f'{name} {sum(report["size"].values()) / 1e3:.0f} kB（{size}） 差 {report["error"]} 画面の差は、線の {report["over"]:.2f} 倍'
    return name, table, note


if __name__ == '__main__':
    os.makedirs(R + '/build/guess/plain', exist_ok=True)
    tables = json.load(open(TABLE)) if os.path.exists(TABLE) else {}
    with ProcessPoolExecutor(3) as ex:
        for name, table, note in ex.map(make, sys.argv[1:] or NAMES):
            tables[name] = table
            print(note, flush=True)
    with open(TABLE, 'w') as f:
        json.dump({k: tables[k] for k in sorted(tables)}, f, separators=(',', ':'))
