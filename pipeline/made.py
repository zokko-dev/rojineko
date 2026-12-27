"""起動時に GPU で作る材質（ブロック塀・銅板・遠景の瓦）の、乱数の始まりと 1 枚ごとの違いを書き出す。
絵の式は textures.py と、src/render/ の made.wgsl・handmade.ts にある。乱数も同じ物（NumPy の PCG64）を同じ順に引くので、どれも同じ絵になる。
使い方: python3 made.py   -> src/render/made.json"""

import json, os
import numpy as np
from textures import waves

R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def stream(g, how, cells, low=0.0, high=1.0):
    """今の g から始まる乱数の列。how は値の作り方（0 = 4 段のむら、1 = まばらな点、2 = 釣り鐘形）、cells は升目の数。low と high は、むらを 0〜1 に伸ばすときの両端。"""
    s = g.bit_generator.state['state']
    return dict(
        how=how, cells=cells, low=round(float(low), 5), high=round(float(high), 5), state=f'{s["state"]:032x}', inc=f'{s["inc"]:032x}'
    )


def noise(n, f, seed):
    o = waves(n, f, seed)
    return stream(np.random.default_rng(seed), 0, f, o.min(), o.max())


def pieces(*columns):
    """1 枚ごとの違い。色むら・色み・高さ（mm）の順。"""
    return [round(float(v), 4) for a in columns for v in a.ravel()]


def cblock(n=2048):
    g = np.random.default_rng(4)
    grain = stream(g, 2, n // 2)
    g.normal(0, 1, (n, n))
    tone, warm = g.normal(1, 0.085, (4, 8)), g.normal(0, 0.022, (4, 8))
    pore = stream(g, 1, n // 2)
    g.random((n // 2, n // 2))
    return dict(
        size=n,
        span=1.6,
        streams=[noise(n, 24, 1), noise(n, 128, 2), noise(n, 5, 7), pore, grain],
        pieces=pieces(tone, warm, g.normal(0, 1.2, (4, 8))),
    )


def dohan(n=1024):
    g = np.random.default_rng(11)
    return dict(
        size=n,
        span=1.8,
        streams=[noise(n, 32, 21), noise(n, 5, 22), noise(n, 12, 23)],
        pieces=pieces(g.normal(1, 0.08, (10, 4)), g.normal(0, 0.06, (10, 4)), g.normal(0, 0.6, (10, 4))),
    )


def kawara_far(n=1024):
    return dict(size=n, span=2.12, streams=[noise(n, 32, 9)], pieces=pieces(np.random.default_rng(6).normal(1, 0.13, (8, 9))))


if __name__ == '__main__':
    made = {f.__name__: f() for f in (cblock, dohan, kawara_far)}
    with open(R + '/src/render/made.json', 'w') as f:
        json.dump(made, f, separators=(',', ':'))
        f.write('\n')
