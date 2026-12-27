"""光の格子を、配る形（build/world/probe.bin）に詰める。ほどく側は src/render/probes.ts。

粗い格子から始めて、間隔を半分にしながら点を埋めていく。新しい点は、両どなりの点の平均とよく似ているので、予想との差だけを、小さな整数に丸めて書く。
  - 予想には、丸めた後の値を使う。ほどく側と同じ値から予想するので、誤差はたまらず、どの点でも刻みの半分までに収まる
  - 明るさは対数、向きは明るさとの比にしてから丸める。暗い所も明るい所も、同じ割合の誤差になる。赤と青は、よく似ている緑との差にする
  - 壁の中などの使わない点は送らない。予想にも使わず、ほどいた後で、まわりの点から埋める
丸めの刻みと順番の決まりは、src/render/probes.json に置き、両方が読む。変えたら、export.py light と parcel.mjs probe.bin で詰め直す。
  dark … 対数をとる前に足す明るさ。これより暗い所では、誤差の割合が増える
  green, other … 緑と、赤・青の刻み。（明るさ, 向き）。光の来ない向きの面では、明るさと向きの値が打ち消し合い、赤と青の誤差が、灰色の布の
      色の転びになって見える。そこで赤と青は、緑との差が小さいぶん、細かくしてある
  stride … はじめに半分にするときの間隔（点の数）
  finer, least … 細かい段から 1 つ戻るごとに刻みに掛ける値と、その下限。先に埋めた点の誤差は、あとの点に広がるため"""

import json, os
import numpy as np

RULES = json.load(open(os.path.dirname(os.path.abspath(__file__)) + '/../src/render/probes.json'))
DARK = RULES['dark']


def logs(T):
    """赤・緑・青の (平均の明るさ, 向き x・y・z) を、対数と比に直し、赤と青は緑との差にする。"""
    light = T[..., :1] + DARK
    v = np.concatenate([np.log(light), T[..., 1:] / light], -1)
    v[[0, 2]] -= v[1]
    return v


def lights(v):
    """logs の逆。"""
    v = v.copy()
    v[[0, 2]] += v[1]
    light = np.exp(v[..., :1])
    return np.concatenate([np.maximum(light - DARK, 0), v[..., 1:] * light], -1)


def passes(size):
    """点を埋める順番。（はじめの位置, 間隔, 両どなりを見る軸, 刻みに掛ける値）。軸の順は z・高さ y・x で、x がいちばん速く変わる。"""
    gap = [RULES['stride'] * 2] * 3
    out = [([0, 0, 0], list(gap), None)]
    s = RULES['stride']
    while s:
        for axis in (1, 2, 0):
            start = [0, 0, 0]
            start[axis] = s
            out.append((start, list(gap), axis))
            gap[axis] = s
        s //= 2
    return [(*p, max(RULES['least'], RULES['finer'] ** (len(out) - 1 - i))) for i, p in enumerate(out)]


def pack(T, ok):
    """T は [色, z, y, x, 4]、ok は使う点 [z, y, x]。戻り値は（詰めたバイト列, ほどいたときの値）。"""
    F = logs(T.astype(np.float64))
    step = np.array([[RULES['green' if c == 1 else 'other'][k > 0] for k in range(4)] for c in range(3)])[:, None]
    done = np.zeros_like(F)
    steps = []
    for start, gap, axis, fine in passes(ok.shape):
        at = np.stack(np.meshgrid(*[np.arange(*q) for q in zip(start, ok.shape, gap)], indexing='ij'), -1).reshape(-1, 3)
        at = at[ok[tuple(at.T)]]
        total, count = np.zeros((3, len(at), 4)), np.zeros(len(at))
        for side in (-1, 1) if axis is not None else ():
            near = at.copy()
            near[:, axis] += side * start[axis]
            inside = (near[:, axis] >= 0) & (near[:, axis] < ok.shape[axis])
            near[~inside] = 0
            use = inside & ok[tuple(near.T)]
            total += done[(slice(None), *near.T)] * use[:, None]
            count += use
        guess = total / np.maximum(count, 1)[:, None]
        here = (slice(None), *at.T)
        q = np.rint((F[here] - guess) / (step * fine))
        done[here] = guess + q * step * fine
        steps.append(q)
    q = np.concatenate(steps, 1).transpose(0, 2, 1).ravel().astype(np.int64)
    code = np.where(q < 0, -2 * q - 1, 2 * q)
    # 1 バイトに収まらない差は、255 の後に 2 バイトで続ける
    data = b''.join(bytes([c]) if c < 255 else b'\xff' + int(c).to_bytes(2, 'little') for c in code.tolist())
    return ok.astype(np.uint8).tobytes() + data, lights(done)
