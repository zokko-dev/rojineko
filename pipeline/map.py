"""右上の小さい地図の絵を描く。 python3 pipeline/map.py
町の当たり判定の形（build/geo.bin）を真上から見て、面の種類ごとの色を塗り、高さから影と輪郭を付ける。町の形を変えたら描き直す。"""

import json
import os

import numpy as np
from PIL import Image, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCALE = 8  # 出来上がりの 1 m あたりの画素数。src/map.ts と同じ値にする
FINE = 2  # 細かく描いてから縮める倍率
# 面の種類ごとの色。紙の地図のように、色みを抑える
COLOURS = dict(
    asphalt=(196, 190, 176),
    concrete=(212, 205, 189),
    soil=(203, 184, 150),
    grass=(178, 182, 134),
    plant=(140, 158, 104),
    bark=(140, 158, 104),
    tile=(118, 122, 126),
    tin=(136, 150, 152),
    metal=(150, 152, 148),
    glass=(176, 188, 190),
    cloth=(206, 170, 138),
    wood=(176, 146, 110),
)
INK, LEAF = np.array([74, 66, 54.0]), np.array([132, 150, 98.0])


def load():
    info = json.load(open(f'{ROOT}/build/world/world.json'))
    raw = open(f'{ROOT}/build/geo.bin', 'rb').read()
    n, start = info['col'], info['tiles'] * 12
    tri = np.frombuffer(raw, np.float32, n * 9, start).reshape(n, 3, 3)
    return info, tri, np.frombuffer(raw, np.uint8, n, start + n * 36)


def raster(info, tri, tags):
    """真上から見て、いちばん高い面の高さ・種類・向きを画素ごとに求める。"""
    L, k = info['limit'], SCALE * FINE
    w, h = round((L['x1'] - L['x0']) * k), round((L['z1'] - L['z0']) * k)
    height, kind, face = np.full((h, w), -9.0, np.float32), np.zeros((h, w), np.uint8), np.zeros((h, w), np.int32)
    P = (tri[..., [0, 2]] - [L['x0'], L['z0']]) * k
    normal = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
    normal /= np.maximum(np.linalg.norm(normal, axis=1, keepdims=True), 1e-9)
    normal *= np.where(normal[:, 1:2] < 0, -1, 1)
    for i in np.nonzero(normal[:, 1] > 0.05)[0]:
        a, b, c = P[i]
        x0, y0 = np.maximum(np.floor(P[i].min(0)).astype(int), 0)
        x1, y1 = np.minimum(np.ceil(P[i].max(0)).astype(int) + 1, [w, h])
        if x0 >= x1 or y0 >= y1:
            continue
        area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
        if abs(area) < 1e-9:
            continue
        x, y = np.meshgrid(np.arange(x0, x1) + 0.5, np.arange(y0, y1) + 0.5)
        u = ((b[0] - x) * (c[1] - y) - (b[1] - y) * (c[0] - x)) / area
        v = ((c[0] - x) * (a[1] - y) - (c[1] - y) * (a[0] - x)) / area
        z = u * tri[i, 0, 1] + v * tri[i, 1, 1] + (1 - u - v) * tri[i, 2, 1]
        box = np.s_[y0:y1, x0:x1]
        top = (u >= -1e-6) & (v >= -1e-6) & (u + v <= 1 + 1e-6) & (z > height[box])
        height[box][top], kind[box][top], face[box][top] = z[top], tags[i], i
    return height, kind, normal[face]


def shift(a, dx, dy):
    return np.roll(a, (dy, dx), (0, 1))


def paint(info, height, kind, normal):
    k, L, sun = SCALE * FINE, info['limit'], np.array(info['sun']['dir'])
    out = np.array([COLOURS[t] for t in info['tags']], float)[kind]
    out[height < -5] = COLOURS['concrete']
    out *= (0.80 + 0.26 * np.clip((normal * (sun / np.linalg.norm(sun))).sum(-1), 0, 1) / 0.75)[..., None].clip(0.72, 1.12)
    # 影: 太陽の側に、光をさえぎる高さの物があるか
    flat, dark = sun[[0, 2]] / np.hypot(*sun[[0, 2]]), np.zeros(height.shape, bool)
    for d in np.arange(0.15, 6, 0.15):
        dark |= shift(height, *(-flat * d * k).round().astype(int)) > height + d * sun[1] / np.hypot(*sun[[0, 2]]) + 0.1
    soft = np.asarray(Image.fromarray((dark * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.6)), float) / 255
    out *= (1 - 0.30 * soft)[..., None]
    # 輪郭: 高さが急に変わる所を、墨の線でなぞる
    step = np.max([np.abs(height - shift(height, *s)) for s in ((1, 0), (0, 1), (1, 1), (-1, 1))], 0)
    line = np.clip((step - 0.35) / 1.2, 0, 1) * 0.62
    out += (INK - out) * line[..., None]
    # 木: 葉は当たり判定に入っていないので、置き場所と大きさから描く
    rng = np.random.default_rng(4)
    yy, xx = np.mgrid[0 : height.shape[0], 0 : height.shape[1]]
    for p in info['props']:
        size = info['propInfo'][p['n']]
        if not size.get('plant') or size['h'] * p['s'] < 3.5:
            continue
        x, z, r = (p['p'][0] - L['x0']) * k, (p['p'][2] - L['z0']) * k, size['r'] * p['s'] * 0.62 * k
        turn = np.arctan2(yy - z, xx - x)
        edge = r * (0.9 + sum(0.05 * np.sin(m * turn + rng.uniform(0, 6)) for m in (3, 5, 8, 13)))
        d = np.hypot(xx - x, yy - z) / edge
        cover = np.clip((1 - d) * r / 3, 0, 1) * 0.80
        light = 1.06 - 0.24 * np.clip(((xx - x) * -flat[0] + (yy - z) * -flat[1]) / r, -1, 1)
        out += (LEAF * light[..., None] - out) * cover[..., None]
        out += (INK - out) * (np.clip(1 - np.abs(d - 1) * r / 1.6, 0, 1) * 0.42)[..., None]
    return np.clip(out, 0, 255).astype(np.uint8)


if __name__ == '__main__':
    info, tri, tags = load()
    im = Image.fromarray(paint(info, *raster(info, tri, tags)))
    im = im.resize((im.width // FINE, im.height // FINE), Image.LANCZOS)
    im.save(f'{ROOT}/src/images/map.webp', quality=86, method=6)
    print(im.size, os.path.getsize(f'{ROOT}/src/images/map.webp'), 'バイト')
