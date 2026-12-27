"""素材の絵を AVIF にする。許す誤差と、薄い模様の残り方の、両方を満たすうちで最も軽い書き出し方を探す。

薄い模様とは、平らに見える面にのった、255 段階で 1〜3 ほどの差しかない汚れや粒のこと。絵の全体の誤差にはほとんど表れないが、
広い面では、消えるとのっぺりして見える。AVIF は弱い模様から先にならすので、次のようにして残す。
  - 弱い模様の升だけを取り出して、元との相関と強さを測り、足りなければ画質を上げる（faint）
  - 書き出す前に、弱い模様だけを少し強めておく（lift）。ならされて弱まる分と釣り合い、画質だけを上げるより、ずっと小さく済む

色の絵では、明るさのほかに色みの 2 成分も同じように調べる。灰色に近い石や土の、粒ごとのわずかな色の違いが消えないようにするため。
色みを粗く丸めると、元にはない桃色や緑の染みも出る。そこで、ならした色みのずれにも上限を置く（tint）。"""

import io, json, os
from functools import cache
import numpy as np
from PIL import Image
from scipy.ndimage import uniform_filter

HERE = os.path.dirname(os.path.abspath(__file__))
# 絵ごとの合格の線。前に配っていた KTX2 より、元に近くなるように決めてある。
#   error … 許す誤差（255 段階）
#   faint … 薄い模様の相関の下限。色の絵では明るさと色みの 2 成分、縦に 2 枚積んだ絵では上と下。GPU の形式に変えるときに失う分も見込む。
#           None は、薄い模様がほとんどない成分
#   tint … 色の絵の、色のむらの上限
LIMITS = json.load(open(f'{HERE}/limits.json'))
NEW = dict(color=[0.7, 0.6, 0.6], grey=0.5, tint=1.2)  # LIMITS にない新しい絵の、薄い模様の相関の下限と、むらの上限
CELL = 32  # 薄い模様を調べる升の一辺（画素）
SHARE = 0.02  # 薄い模様の升がこれより少ない絵では、薄い模様を調べない
GAINS = 0, 0.3, 0.6, 1.0, 1.5  # はじめに試す強め方
MOST = 2.0  # 強め方の上限
NEAR = 0.1  # 薄い模様の強さが、元とこれだけ違ってもよい（割合）
FAST, FINE = 8, 3  # 見当を付けるときと、仕上げの速さ
PLAIN = dict(tune='psnr')
GENTLE = {'tune': 'ssim', 'deltaq-mode': '3'}  # 平らな所に、多めに割り当てる
COLOUR = dict(tune='iq')  # 平らな所と色みに、多めに割り当てる
YUV = np.array([[0.299, 0.587, 0.114], [-0.168736, -0.331264, 0.5], [0.5, -0.418688, -0.081312]], np.float32)


def rounded(a):
    """AVIF の書き出しは、色を明るさと 2 つの色みに分けるとき、色みの端数を切り捨てる。そのままでは、絵の全体がわずかに緑へ寄る。
    四捨五入した値になるように、先に 0.5 だけずらした色を渡す。"""
    y = np.round(a @ YUV.T)
    y[..., 1:] += 0.5
    return np.clip(np.round(y @ np.linalg.inv(YUV).T), 0, 255).astype(np.uint8)


def layers(a):
    """薄い模様を調べる面。色の絵では明るさと色みの 2 成分、縦に積んだ灰色の絵では 1 枚ずつ。"""
    if a.ndim == 3:
        return list((a @ YUV.T).transpose(2, 0, 1))
    h, w = a.shape
    return np.split(a, h // w) if h % w == 0 else [a]


def smooth(p, n):
    return uniform_filter(uniform_filter(p, n, mode='wrap'), n, mode='wrap')


def tint(a, b):
    """色のむら。赤と青の、明るさとの差をならして比べ、ずれの大きい所（上から 1%）の値を返す。"""
    e = b - a
    y = e @ YUV[0]
    return float(np.percentile(np.hypot(smooth(e[..., 0] - y, 17), smooth(e[..., 2] - y, 17)), 99))


def detail(p):
    """大きな濃淡を除いた、細かい模様。"""
    return p - smooth(p, 7)


def cells(p):
    h, w = p.shape
    q = detail(p).reshape(h // CELL, CELL, w // CELL, CELL).swapaxes(1, 2).reshape(-1, CELL * CELL)
    return q - q.mean(1, keepdims=True)


def faint(a, b, use=None):
    """a の薄い模様の升で、b が a とどれだけ似ているか。戻り値は（升の割合, 強さの比, 相関）。use は調べる画素（省くと全部）。"""
    p = cells(a)
    s = p.std(1)
    k = (s > 0.5) & (s < 3)
    if use is not None:
        h, w = use.shape
        k &= use.reshape(h // CELL, CELL, w // CELL, CELL).all((1, 3)).ravel()
    if not k.any():
        return 0.0, 1.0, 1.0
    p, s, q = p[k], s[k], cells(b)[k]
    t = q.std(1)
    return float(k.mean()), float((t / s).mean()), float(((p * q).mean(1) / np.maximum(s * t, 1e-6)).mean())


def lift(a, gains):
    """弱い模様だけを強める。gains は面ごとの割合。はっきりした模様（標準偏差 3 から 6 にかけて）には掛けない。"""

    def add(p, gain):
        d = detail(p)
        strength = np.sqrt(np.maximum(uniform_filter(d * d, 17, mode='wrap'), 0))
        return gain * np.clip((6 - strength) / 3, 0, 1) * d

    more = [add(p, g) for p, g in zip(layers(a), gains)]
    if a.ndim == 3:
        return a + np.stack(more, -1) @ np.linalg.inv(YUV).T
    return a + np.vstack(more)


def write(src, dst, keep, least, use=None, base=0, style=None):
    """絵を AVIF で書き出す。src は色 (縦, 横, 3) か灰色 (縦, 横)。もうある絵は飛ばす。戻り値は記録の 1 行で、合格しない絵には × が付く。
    use を渡すと、その画素だけで合格かどうかを決める。base は、読む側が足す絵。src がそこからの残りのとき、足した後の絵で薄い模様を調べる。
    style は書き出し方。省くと、絵の種類と、薄い模様があるかで決める。
    LIMITS にない新しい絵では、許す誤差を次の規則で決める。圧縮の誤差は、細かい模様の中では目立たず、平らな所で目立つ。そこで、
    4×4 画素の中の値のばらつきの keep 倍までを許す。least は、平らな絵でも許す誤差。"""
    if os.path.exists(dst):
        return None
    name = os.path.basename(dst)[:-5]
    a = src.astype(np.float32)
    whole = a + base
    parts = [None] * len(layers(a)) if use is None else layers(use) if a.ndim == 2 else [use] * 3
    h, w = a.shape[:2]
    spread = float(np.sqrt(a.reshape(h // 4, 4, w // 4, 4, -1).var((1, 3)).mean(-1)).mean())
    color = a.ndim == 3
    fresh = dict(error=max(least, keep * spread), faint=NEW['color'] if color else [NEW['grey']] * len(layers(a)), tint=NEW['tint'])
    limit = LIMITS.get(name) or fresh
    given, style = style, style or (COLOUR if color else PLAIN)
    floors = [(i, c) for i, (p, c) in enumerate(zip(layers(whole), limit['faint'])) if c is not None and faint(p, p, parts[i])[0] >= SHARE]
    if floors and not color and not given:
        style = GENTLE

    @cache
    def ready(gains):
        x = np.clip(lift(a, gains) if any(gains) else a, 0, 255)
        return Image.fromarray(rounded(x) if color else np.round(x).astype(np.uint8))

    @cache
    def encode(gains, q, speed):
        """戻り値は（中身, 誤差, 薄い模様の強さの比, 合格か）。"""
        f = io.BytesIO()
        im = ready(gains)
        im.save(f, 'AVIF', quality=q, speed=speed, subsampling='4:4:4', max_threads=2, advanced=style)
        b = np.asarray(Image.open(f).convert(im.mode), np.float32)
        err = float(np.sqrt(np.mean((b - a)[... if use is None else use] ** 2, dtype=np.float64)))
        A, B = layers(whole), layers(b + base)
        kept = {i: (*faint(A[i], B[i], parts[i])[1:], c) for i, c in floors}
        good = err <= limit['error'] and all(k[1] >= k[2] for k in kept.values()) and (not color or tint(a, b) <= limit['tint'])
        return f.getvalue(), err, {i: k[0] for i, k in kept.items()}, good

    def lightest(gains):
        lo, hi = 1, 99
        while lo < hi:
            q = (lo + hi) // 2
            lo, hi = (lo, q) if encode(gains, q, FAST)[3] else (q + 1, hi)
        return lo

    def settle(gains, q):
        """仕上げの設定で、合格する、いちばん低い画質まで寄せる。同じ画質でも、見当の設定より誤差が小さい。"""
        while q < 99 and not encode(gains, q, FINE)[3]:
            q += 1
        while q > 1 and encode(gains, q - 1, FINE)[3]:
            q -= 1
        return q

    def worth(gains, q, speed):
        """小さいほど良い。合格を優先し、模様の強さが元から外れた分は、大きさに換算して比べる。"""
        data, _, strength, good = encode(gains, q, speed)
        off = max([abs(s - 1) for s in strength.values()], default=0)
        return not good, len(data) * (1 + 2 * max(0, off - NEAR))

    even = [(g,) * len(layers(a)) for g in (GAINS if floors else GAINS[:1])]
    tries = {g: lightest(g) for g in even}
    gains = min(tries, key=lambda g: worth(g, tries[g], FAST))
    done = {gains: settle(gains, tries[gains])}
    for _ in range(3 if floors else 0):  # 仕上がりの強さを見て、面ごとに強め方を直す
        strength = encode(gains, done[gains], FINE)[2]
        if all(abs(s - 1) <= NEAR for s in strength.values()):
            break
        aim = [(1 + g) / max(strength.get(i, 1), 0.2) - 1 for i, g in enumerate(gains)]
        gains = tuple(round(float(np.clip((g + t) / 2, 0, MOST)), 2) for g, t in zip(gains, aim))
        done[gains] = settle(gains, tries[min(even, key=lambda e: abs(e[0] - max(gains)))])
    gains = min(done, key=lambda g: worth(g, done[g], FINE))
    q = done[gains]
    data, err, strength, good = encode(gains, q, FINE)
    with open(dst, 'wb') as f:
        f.write(data)
    marks = ' '.join(f'{s:.2f}' for s in strength.values()) or 'なし'
    return f'{"○" if good else "×"} {name} {len(data) / 1e3:.0f} kB 画質 {q} 強め {gains} 誤差 {err:.2f}/{limit["error"]:.2f} 薄い模様の強さ {marks}'
