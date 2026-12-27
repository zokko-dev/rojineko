"""絵の違いが、ゲームの画面で何段（255 段階）の違いになるかを、計算で確かめる。

材質の絵は、色・粗さ・凹凸・陰の 4 枚が合わさって画面になる。粗さの 1 段と凹凸の 1 段では、見え方への効き方がまるで違う。
そこで、src/render/shading.ts の shade と view.ts の階調を平らな面に当てはめ、光と目の向きを 5 通りに変えて、画面の明るさを比べる。"""

import numpy as np
from materials import MATERIALS
from sun import SUN_E

SKY = np.array([0.387, 0.449, 0.651], np.float32)  # 空の明るさ（public/world/light.json の sky）
SUN = np.array(SUN_E, np.float32)


def unit(*v):
    return np.array(v, np.float32) / np.linalg.norm(v)


# 太陽の向き（日かげでは None）と、目の向き。面は z を向く
LIGHTS = {
    '斜めの日': (unit(0.97, 0.1, 0.25), unit(0, 0.3, 1)),
    '日なた': (unit(0.6, 0.5, 0.62), unit(-0.5, 0.3, 0.8)),
    '照り返し': (unit(0.9, 0.05, 0.42), unit(-0.9, 0.05, 0.42)),
    '日かげ': (None, unit(0.2, 0.2, 1)),
    '日かげの斜め': (None, unit(0.94, 0, 0.34)),
}
# AgX の色の変換（three.js の agxToneMapping と同じ）
WIDE = np.array([[0.6274, 0.0691, 0.0164], [0.3293, 0.9195, 0.0880], [0.0433, 0.0113, 0.8956]], np.float32)
NARROW = np.array([[1.6605, -0.1246, -0.0182], [-0.5876, 1.1329, -0.1006], [-0.0728, -0.0083, 1.1187]], np.float32)
INTO = np.array(
    [
        [0.856627153315983, 0.137318972929847, 0.11189821299995],
        [0.0951212405381588, 0.761241990602591, 0.0767994186031903],
        [0.0482516061458583, 0.101439036467562, 0.811302368396859],
    ],
    np.float32,
)
OUT = np.array(
    [
        [1.1271005818144368, -0.1413297634984383, -0.14132976349843826],
        [-0.11060664309660323, 1.157823702216272, -0.11060664309660294],
        [-0.016493938717834573, -0.016493938717834257, 1.2519364065950405],
    ],
    np.float32,
)


def linear(c):
    c = c / 255
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4).astype(np.float32)


def grade(c):
    """線形の色から、画面の明るさ（0〜255）へ。"""
    low, high = 12.47393, 4.026069
    c = np.clip((np.log2(np.maximum(np.maximum(c, 0) @ WIDE @ INTO, 1e-10)) + low) / (low + high), 0, 1)
    x2 = c * c
    x4 = x2 * x2
    c = 15.5 * x4 * x2 - 40.14 * x4 * c + 31.96 * x4 - 6.868 * x2 * c + 0.4298 * x2 + 0.1191 * c - 0.00232
    g = np.clip(np.maximum(c @ OUT, 0) ** 2.2 @ NARROW, 0, 1) ** (1 / 2.2)
    g = g + (g * g * (3 - 2 * g) - g) * 0.42
    return np.clip(g, 0, 1) @ np.array([0.2627, 0.678, 0.0593], np.float32) * 255


def look(name, color, rough, dent, mask, light):
    """材質 name の絵を、light の当たり方で見たときの画面の明るさ。color は (n, n, 3)、rough は (n, n)、dent は (h, h, 2)、mask は (h, h)。どれも 0〜255。"""
    m, (L, V) = MATERIALS[name], LIGHTS[light]
    k = len(color) // len(mask)
    wide = lambda p: p.repeat(k, 0).repeat(k, 1) if k > 1 else p
    albedo = linear(color) * np.array(m['tint'], np.float32)
    r = np.clip(rough / 255 * m['rough'][1] + m['rough'][0], 0.08, 1)
    x, y = (wide(dent[..., i] / 127.5 - 1) * m['nor'] for i in (0, 1))
    z = np.sqrt(np.maximum(1 - x * x - y * y, 0.05))
    size = 1 / np.sqrt(x * x + y * y + z * z)
    n = [x * size, y * size, z * size]
    along = lambda v: n[0] * v[0] + n[1] * v[1] + n[2] * v[2]
    ao = wide(mask) / 255 * 0.7 + 0.3
    ndv = np.clip(along(V), 0.02, 1)
    # 空の光と、空の映り込み。上を向いた凹凸ほど明るい
    e = [r * a + b for a, b in zip((-1, -0.0275, -0.572, 0.022), (1, 0.0425, 1.04, -0.04))]
    a004 = np.minimum(e[0] ** 2, np.exp(-9.28 * ndv * np.log(2))) * e[0] + e[1]
    shine = 0.04 * (-1.04 * a004 + e[2]) + 1.04 * a004 + e[3]
    sky = SKY * (0.45 if L is None else 0.8)
    col = albedo * sky * (ao * np.clip(1 + 0.45 * n[1], 0.35, 2.2))[..., None] + SKY * (shine * ao * 0.6)[..., None]
    bright = 0.45
    if L is not None:
        H = unit(*(L + V))
        nl, a = np.maximum(along(L), 0), r * r
        a2 = np.maximum(a * a, 2e-5)
        D = a2 / ((np.maximum(along(H), 0) ** 2 * (a2 - 1) + 1) ** 2 * np.pi)
        k = a * 0.5
        G = 0.25 / np.maximum((k + (1 - k) * nl) * (k + (1 - k) * ndv), 0.02)
        F = 0.04 + 0.96 * (1 - float(L @ H)) ** 5
        col += SUN * (nl[..., None] * (albedo / np.pi + (np.minimum(D * G, 60) * F)[..., None]))
        bright = 1 + 7.6 * L[2] / np.pi
    return grade(col * np.clip(0.4 / (0.26 * bright) ** 0.58, 0.8, 4.4))


def looks(name, *planes):
    return {k: look(name, *planes, k) for k in LIGHTS}
