"""店先・外回り・境内の部品。看板、日よけ、のれん、自転車、自販機、街灯、石灯籠、玉垣など。"""

import numpy as np
import signs
from materials import MATERIALS
from kit import X, Y, Z, V, grid_tris, part, prism_tris, unit
from parts import *


def yaw_of(f):
    return np.arctan2(f.n[1], f.n[0]) + np.pi / 2


# ------------------------------------------------------------------ 布と看板
def cloth(k, mat, p, eu, w, h, seed=0, nx=14, ny=12, amp=0.03, name=None, sway=1.0):
    """干した布・のれん。wear に風で揺れる量を入れる。name があれば看板の画像から絵柄を取る。"""
    p, eu = np.asarray(p, float), np.asarray(eu, float)
    k.put('drape', p, d=eu, size=(w, h))  # はたかれる所を探すための、置き場所
    drapery(k, mat, p, eu, w, h, nx, ny, amp, np.random.default_rng(seed).uniform(0, 6, 4)[:3], signs.rect(name) if name else None, sway)


@part
def drapery(k, mat, p, eu, w, h, nx, ny, amp, a, r, sway):
    """つるした布の形。p は上の端、a はしわの波の位相、r は看板の画像の中の範囲。"""
    u, v = np.meshgrid(np.linspace(0, 1, nx), np.linspace(0, 1, ny))
    n = np.cross(eu, Z)
    q = amp * v * (np.sin(u * 9 + a[0]) + 0.6 * np.sin(u * 17 + a[1] + v * 2)) + min(0.012, amp) * np.sin(u * 30 + a[2]) * (1 - v * 0.4)
    P = p + (u * w)[..., None] * eu - (v * h)[..., None] * Z + q[..., None] * n
    du = np.gradient(P, axis=1)
    dv = np.gradient(P, axis=0)
    N = unit(np.cross(dv, du))
    P, N = P.reshape(-1, 3), N.reshape(-1, 3)
    i, j = np.meshgrid(np.arange(ny - 1), np.arange(nx - 1), indexing='ij')
    b = (i * nx + j).ravel()
    T = np.stack([b, b + nx, b + nx + 1, b, b + nx + 1, b + 1], 1).reshape(-1, 3)
    U = np.stack([u.ravel() * w, -v.ravel() * h], 1)
    for s in (1, -1):
        W = U
        if r:
            t = u.ravel() if s > 0 else 1 - u.ravel()
            W = np.stack([r[0] + (r[2] - r[0]) * t, r[3] + (r[1] - r[3]) * v.ravel()], 1)
        k.add(mat, 'V', P + N * 0.001 * s, N * s, W, None, T if s > 0 else T[:, ::-1], 0.5, 1.0, v.ravel() * sway)


def laundry(k, mat, p, eu, w, h, seed=0):
    """竿に干した洗濯物。猫が引っぱり落とせるので、形は作らず、置き場所と、しわの波の位相だけを書き出す（描くのは src/play/washing.ts）。"""
    waves = np.random.default_rng(seed).uniform(0, 6, 4)[:3]
    k.put('wash', p, d=np.asarray(eu, float), size=(w, h), color=MATERIALS[mat]['col'], waves=waves)


def decal(k, name, p, eu, ev, w, h, mat='signs', ao=1.0, crop=None):
    """看板の画像から 1 枚を貼る。crop=(a,b) は横の一部だけを使う。"""
    r = signs.rect(name)
    a, b = crop or (0, 1)
    sticker(k, mat, p, eu, ev, w, h, (r[0] + (r[2] - r[0]) * a, r[1], r[0] + (r[2] - r[0]) * b, r[3]), ao)


@part
def sticker(k, mat, p, eu, ev, w, h, r, ao):
    """画像の範囲 r を貼った長方形。"""
    p, eu, ev = np.asarray(p, float), np.asarray(eu, float), np.asarray(ev, float)
    k.add(
        mat,
        'V',
        [p, p + eu * w, p + eu * w + ev * h, p + ev * h],
        np.cross(eu, ev),
        [(r[0], r[1]), (r[2], r[1]), (r[2], r[3]), (r[0], r[3])],
        None,
        [(0, 1, 2), (0, 2, 3)],
        0.5,
        ao,
    )


def signboard(k, f, name, u, z, d=0.03, t=0.08, body='planks_dark', w=None, stand=False, feet=None):
    """横長の看板。stand=True は庇の上に立てる形で、上に乗れる。"""
    W, H = signs.size(name)
    s = (w or W) / W
    W, H = W * s, H * s
    f.box(body, u - 0.03, z - 0.03, d, W + 0.06, H + 0.06, t, ch=0.008, along=0, tag='wood')
    decal(k, name, f.P(u, z, d + t + 0.002), f.eu, Z, W, H)
    if stand:
        for x in np.linspace(0.3, W - 0.3, max(int(W / 1.4), 2)):
            k.beam('steel', f.P(u + x, z + H * 0.7, d), f.P(u + x, z + H * 0.35, 0.03), 0.025, 0.025, ch=0)
        for x in (0.2, W - 0.2):
            f.box('steel', u + x, feet or z - 0.3, d + t * 0.3, 0.04, z - (feet or z - 0.3), 0.04, ch=0)
        k.foothold(*f.P(u + W * 0.3, z + H + 0.03, d + t / 2))
        k.foothold(*f.P(u + W * 0.75, z + H + 0.03, d + t / 2))
    return z + H + 0.03


def vsign(k, f, name, u, z, out=0.14, body='paint_white'):
    """壁から突き出す縦の看板。"""
    W, H = signs.size(name)
    f.box(body, u - 0.05, z - 0.02, out, 0.10, H + 0.04, W + 0.04, ch=0.01, along=1, tag='metal')
    decal(k, name, f.P(u + 0.052, z, out + W + 0.02), -f.n, Z, W, H)
    decal(k, name, f.P(u - 0.052, z, out + 0.02), f.n, Z, W, H)
    for zz in (z + H * 0.15, z + H * 0.85):
        k.beam('steel', f.P(u, zz, 0), f.P(u, zz, out + 0.05), 0.03, 0.03, ch=0)


def noren(k, f, name, u, z, seed=1):
    W, H = signs.size(name)
    cloth(k, 'noren', f.P(u, z, 0.10), f.eu, W, H, seed, nx=18, ny=7, amp=0.016, name=name, sway=0.8)
    k.tube('bamboo', [f.P(u - 0.1, z + 0.004, 0.10), f.P(u + W + 0.1, z + 0.004, 0.10)], 0.012, 7)
    [f.box('steel', u + x, z - 0.015, 0, 0.015, 0.03, 0.11, ch=0) for x in (-0.04, W + 0.025)]


def flag(k, x, y, name, h=2.2, yaw=0.0, z=0.0):
    """のぼり旗。"""
    W, H = signs.size(name)
    c = V(x, y, z)
    e = V(np.cos(yaw), np.sin(yaw), 0)
    k.lathe('paint_black', [(0, 0), (0.17, 0), (0.16, 0.07), (0.05, 0.10), (0, 0.10)], c, 16)
    k.tube('paint_white', [c, c + Z * h], 0.012, 7)
    k.tube('paint_white', [c + Z * (h - 0.03) - e * 0.03, c + Z * (h - 0.03) + e * (W + 0.02)], 0.008, 6)
    cloth(k, 'noren', c + e * 0.02 + Z * (h - 0.05), e, W, H, int(x * 10) % 97, nx=7, ny=12, amp=0.03, name=name)


def lantern(k, p, r=0.15, h=0.42):
    """提灯。上の端でつるされ、下ほど大きく揺れる。"""
    p = np.asarray(p, float)
    swing = 0.62  # 下の端の揺れやすさ
    paper(k, p, r, h, signs.rect('chochin'), swing)
    k.tube('cloth_black', [p - Z * 0.01, p + Z * 0.02], r * 0.52, 12)
    k.tube('cloth_black', [p - Z * (h + 0.02), p - Z * (h - 0.01)], r * 0.52, 12, wear=swing)
    # はたかれる所を探すための、直角に交わる 2 枚の面
    [k.put('drape', p - e * r, d=e, size=(2 * r, h)) for e in (X, Y)]


@part
def paper(k, p, r, h, rc, swing):
    """提灯の、紙の胴。rc は看板の画像の中の範囲。"""
    m, n = 14, 9
    th = np.linspace(0, 2 * np.pi, m + 1)
    t = np.linspace(0, 1, n)
    rr = r * np.sqrt(np.clip(1 - ((t - 0.5) / 0.5) ** 2 * 0.72, 0, 1))
    P, N, U = [], [], []
    for i in range(n):
        d = np.stack([np.cos(th), np.sin(th), 0 * th], 1)
        P.append(p + d * rr[i] - Z * (1 - t[i]) * h)
        N.append(unit(d + Z * (t[i] - 0.5) * 0.9))
        U.append(np.stack([rc[0] + (rc[2] - rc[0]) * th / (2 * np.pi), np.full(m + 1, rc[1] + (rc[3] - rc[1]) * t[i])], 1))
    k.add(
        'noren',
        'V',
        np.concatenate(P),
        np.concatenate(N),
        np.concatenate(U),
        None,
        grid_tris(n - 1, m),
        0.5,
        1.0,
        np.repeat(1 - t, m + 1) * swing,
        0.3,
    )


def lantern_string(k, a, b, n=9, sag=0.35):
    a, b = np.asarray(a, float), np.asarray(b, float)
    k.wire(a, b, sag, 0.006)
    for i in range(n):
        t = (i + 0.7) / (n + 0.4)
        p = a + (b - a) * t - Z * (4 * sag * t * (1 - t) + 0.03)
        lantern(k, p, 0.13, 0.36)


def awning(k, f, u, w, z, depth=1.1, drop=0.38, cols=('cloth_red', 'cloth_cream'), step=0.30, tag='cloth'):
    """縞の日よけ。z は壁側の高さ。骨は細い鉄の管。布の上に乗れる。"""
    n = max(int(round(w / step)), 2)
    du = w / n
    es = unit(-f.n * depth - Z * drop * -1)
    L = np.hypot(depth, drop)
    A = f.P(u, z - drop, depth)
    for i in range(n):
        stripe(k, cols[i % len(cols)], A + f.eu * du * i, f.eu, f.n, du, depth, drop)
    for x in (0, w):
        a, b = A + f.eu * x, f.P(u + x, z, 0.01)
        k.tube('steel', [a, b], 0.012, 7)
        k.tube('steel', [a, f.P(u + x, z - drop - 0.05, 0.01)], 0.012, 7)
    k.tube('steel', [A, A + f.eu * w], 0.012, 7)
    k.put('drape', A, d=f.eu, size=(w, 0.19))
    k.collide([A, A + f.eu * w, A + f.eu * w + es * L, A, A + f.eu * w + es * L, A + es * L], tag)
    k.foothold(*(A + f.eu * w / 2 + es * L * 0.45))


@part
def stripe(k, mat, p, eu, n, w, depth, drop):
    """日よけの縞 1 本。軽くたるんだ屋根と、丸く切った前垂れ。p は手前の下の角。"""
    es = unit(Z * drop - n * depth)
    L = np.hypot(depth, drop)
    up = unit(np.cross(eu, es))
    t = np.linspace(0, 1, 5)
    sag = 0.025 * np.sin(np.pi * t)
    Q = np.concatenate([p + eu * s * w + np.outer(t * L, es) - np.outer(sag, up) for s in (0, 1)])
    T = np.array([(j, 5 + j, 6 + j, j, 6 + j, 1 + j) for j in range(4)]).reshape(-1, 3)
    U = np.concatenate([np.stack([0 * t + s * w, t * L], 1) for s in (0, 1)])
    k.add(mat, 'V', Q + up * 0.001, up, U, None, T, 0.5)
    k.add(mat, 'V', Q - up * 0.001, -up, U, None, T[:, ::-1], 0.5, 0.8)
    m = 7
    x = np.linspace(0, 1, m)
    low = 0.13 + 0.06 * np.sin(np.pi * x)
    E = np.concatenate([p + np.outer(x * w, eu), p + np.outer(x * w, eu) - np.outer(low, Z)])
    T = np.array([(j, m + j, m + j + 1, j, m + j + 1, j + 1) for j in range(m - 1)]).reshape(-1, 3)
    U = np.concatenate([np.stack([x * w, 0 * x], 1), np.stack([x * w, -low], 1)])
    for s in (1, -1):
        k.add(mat, 'V', E + n * 0.001 * s, n * s, U, None, T if s > 0 else T[:, ::-1], 0.5, 1.0, np.repeat((0, 0.28), m))


# ------------------------------------------------------------------ 店の開口部（walls() から呼ぶ）
def panel(f, u, z, w, h, d, frame, waist=0.0, bars=0, ch=0.003, glass='glass'):
    """枠つきのガラス戸 1 枚。"""
    for a in ((u, z, 0.045, h), (u + w - 0.045, z, 0.045, h), (u, z, w, 0.07), (u, z + h - 0.055, w, 0.055)):
        f.box(frame, a[0], a[1], d, a[2], a[3], 0.032, ch=ch)
    if waist:
        f.box(frame, u + 0.04, z + 0.06, d + 0.006, w - 0.08, waist - 0.06, 0.02, ch=0)
        f.box(frame, u, z + waist, d, w, 0.045, 0.032, ch=ch)
    for i in range(1, bars + 1):
        f.box(frame, u + 0.045, z + waist + (h - waist) * i / (bars + 1), d + 0.006, w - 0.09, 0.018, 0.02, ch=0)
    f.quad(glass, u + 0.04, z + waist + 0.04, d + 0.016, w - 0.08, h - waist - 0.09, dens=0)


def shop_glass(k, f, u, z, w, h, frame='planks_dark', waist=0.45, bars=1, goods='books', n=None, seed=0, curtain=0):
    """ガラス戸の店先。奥に棚が見える。"""
    n = n or max(int(round(w / 0.92)), 2)
    pw = w / n
    for a in ((u - 0.05, z, 0.07, h + 0.05), (u + w - 0.02, z, 0.07, h + 0.05), (u - 0.05, z + h - 0.02, w + 0.10, 0.09)):
        f.box(frame, a[0], a[1], -0.12, a[2], a[3], 0.15, ch=0.004)
    for i in range(n):
        panel(f, u + pw * i, z, pw + 0.02, h - 0.02, -0.05 if i % 2 == 0 else -0.088, frame, waist, bars)
    D = 0.85
    pane(k, f, u, z, w, h, 'glass')
    f.quad('room' if goods else 'planks_brown', u, z, -D, w, h, dens=0, ao=1.0 if goods else 0.55, tint=0.5)
    k.quad('room', f.P(u, z + 0.01, -D), f.n, f.eu, D - 0.1, w, dens=0)
    [
        k.quad('planks_brown', f.P(u + w * i, z, -0.1 if i == 0 else -D), -f.n if i == 0 else f.n, Z, D - 0.1, h, dens=0, ao=0.6)
        for i in (0, 1)
    ]
    k.quad('planks_brown', f.P(u, z + h, -0.1), -f.n, f.eu, D - 0.1, w, dens=0, ao=0.5)
    g = np.random.default_rng(seed + 5)
    if goods:
        for j, zz in enumerate(np.arange(z + 0.42, z + h - 0.35, 0.40)):
            f.box('planks_brown', u + 0.05, zz - 0.03, -D + 0.02, w - 0.1, 0.025, 0.34, ch=0, ao=0.8)
            for x in np.arange(u + 0.06, u + w - 0.3, 1.5):
                ww = min(1.45, u + w - 0.08 - x)
                decal(k, goods, f.P(x, zz, -D + 0.30), f.eu, Z, ww, 0.27, ao=0.82 + 0.15 * g.random(), crop=(0, ww / 1.6))
    if w > 1.6:
        [f.box('lamp', u + w * q - 0.3, z + h - 0.10, -0.48, 0.6, 0.03, 0.05, ch=0) for q in ((0.28, 0.72) if w > 2 else (0.5,))]
    if curtain:
        f.quad('curtain', u + 0.02, z + h * (1 - curtain), -0.14, w - 0.04, h * curtain, dens=0, tint=0.5, ao=0.8)


def shop_shutter(k, f, u, z, w, h, mat='shutter', paper=None, up=0.0):
    """閉まったシャッター。up を与えると、その高さまで開いている（下を猫がくぐれる）。"""
    if up:
        f.quad('room', u, z, -0.9, w, h, dens=0)
        k.quad('concrete', f.P(u, z, -0.9), f.n, f.eu, 0.9, w, dens=30, tag='concrete')
        [k.quad('room', f.P(u + w * i, z, 0 if i == 0 else -0.9), -f.n if i == 0 else f.n, Z, 0.9, h, dens=0) for i in (0, 1)]
        pane(k, f, u, z, w, h, 'metal', -0.9)
        [
            k.collide([f.P(q, z, 0), f.P(q, z, -0.9), f.P(q, z + h, -0.9), f.P(q, z, 0), f.P(q, z + h, -0.9), f.P(q, z + h, 0)], 'metal')
            for q in (u, u + w)
        ]
    f.quad(mat, u, z + up, -0.09, w, h - up, dens=36, tint=0.5, uvo=(u, z))
    f.box('stainless', u, z + up, -0.095, w, 0.07, 0.03, ch=0.004)
    for x in (u - 0.01, u + w - 0.05):
        f.box('alu', x, z, -0.11, 0.06, h, 0.10, ch=0.003)
    f.box(mat, u - 0.06, z + h - 0.02, -0.02, w + 0.12, 0.30, 0.20, ch=0.012, tag='metal', along=0)
    pane(k, f, u, z + up, w, h - up, 'metal')
    k.gadget('shutter', f.P(u + w / 2, z + up, 0), f.n, w, h - up, 0.14)
    if paper:
        decal(k, paper, f.P(u + w * 0.42, z + 1.25, -0.085), f.eu, Z, *signs.size(paper))


def shop_open(k, f, u, z, w, h, depth=2.0, inner='planks_grey', floor='concrete', frame='planks_dark'):
    """戸を開け放した店。中へ入れる。"""
    D = depth
    q = dict(dens=30, tag='wood')
    f.quad(inner, u, z, -D, w, h, **q)
    k.quad(inner, f.P(u, z, 0), -f.n, Z, D, h, **q)
    k.quad(inner, f.P(u + w, z, -D), f.n, Z, D, h, **q)
    k.quad('planks_brown', f.P(u, z + h, 0), -f.n, f.eu, D, w, dens=24, tag='wood')
    k.quad(floor, f.P(u, z, -D), f.n, f.eu, D, w, dens=40, tag='concrete')
    for q in (0.25, 0.75) if w > 3 else (0.5,):
        f.box('paint_white', u + w * q - 0.65, z + h - 0.06, -D * 0.55 - 0.06, 1.3, 0.05, 0.16, ch=0.004)
        f.box('lamp', u + w * q - 0.6, z + h - 0.095, -D * 0.55, 1.2, 0.034, 0.036, ch=0)
    for a in ((u - 0.08, 0, 0.12, z + h + 0.05), (u + w - 0.04, 0, 0.12, z + h + 0.05), (u - 0.08, z + h - 0.02, w + 0.16, 0.14)):
        f.box(frame, a[0], a[1], -0.12, a[2], a[3], 0.15, ch=0.005)


def tiled_dado(k, f, u, w, h=0.85, mat='ftile_green'):
    f.quad(mat, u, 0.02, 0.012, w, h, dens=36, tint=0.5)
    f.box('concrete_dirty', u, h, 0, w, 0.03, 0.03, ch=0.004)


def shelves(k, f, u, w, d, z0=0.35, z1=2.0, goods='cans', step=0.42, depth=0.36):
    """壁ぎわの商品棚。d は棚の前面の位置。段に乗れる。"""
    for x in (u, u + w - 0.05):
        f.box('planks_brown', x, 0.05, d - depth, 0.05, z1 - 0.05, depth, ch=0.003, along=1)
    for j, z in enumerate(np.arange(z0, z1, step)):
        f.box('planks_brown', u, z - 0.03, d - depth, w, 0.03, depth, ch=0.003, along=0)
        for x in np.arange(u + 0.06, u + w - 0.25, 1.5):
            ww = min(1.48, u + w - 0.06 - x)
            decal(k, goods, f.P(x, z, d - 0.06), f.eu, Z, ww, min(0.28, step - 0.08), crop=(0.13 * (j % 3), 0.13 * (j % 3) + ww / 2.2))
    q0, q1 = f.P(u, 0.05, d - depth), f.P(u + w, z1, d)
    k.collide(box_tris(np.minimum(q0, q1), np.maximum(q0, q1)), 'wood')


FRONT = dict(glassfront=shop_glass, shutter=shop_shutter, open=shop_open)


# ------------------------------------------------------------------ 道ばたの物
@part
def stone_edge(k, P, C):
    """飛石の、落とした縁と側面。P は上面の外まわりの点、C は石の中心（地面の高さ）。"""
    m = len(P)
    for j in range(m):
        A, B = P[j], P[(j + 1) % m]
        a1, b1 = C + (A - C) * (0.90, 0.90, 1), C + (B - C) * (0.90, 0.90, 1)
        na, nb = unit((A - C) * (1, 1, 0)), unit((B - C) * (1, 1, 0))
        k.add(
            'stone',
            'V',
            [A - Z * 0.08, B - Z * 0.08, B - Z * 0.02, A - Z * 0.02, b1, a1],
            [na, nb, unit(nb + Z), unit(na + Z), Z, Z],
            [(A[0], A[1] - 0.1), (B[0], B[1] - 0.1), (B[0], B[1]), (A[0], A[1]), (b1[0], b1[1]), (a1[0], a1[1])],
            None,
            [(0, 1, 2), (0, 2, 3), (3, 2, 4), (3, 4, 5)],
            0.5,
        )


def flagstone(k, x, y, r=0.28, seed=0, z=0.095, m=11, dens=36):
    """飛石 1 枚。縁を落として地面まで厚みをつける。"""
    G = np.random.default_rng(seed)
    a = np.linspace(0, 2 * np.pi, m, endpoint=False) + G.uniform(-0.15, 0.15, m)
    q = r * G.uniform(0.84, 1.08, m)
    P = np.stack([x + np.cos(a) * q, y + np.sin(a) * q * 0.85, np.full(m, z)], 1)
    C = V(x, y, 0)
    Q = np.concatenate([[C + Z * z], C + (P - C) * (0.90, 0.90, 1)])
    lo = Q[:, :2].min(0)
    cid = k.chart(*np.ptp(Q[:, :2], 0), dens)
    T = [(0, 1 + i, 1 + (i + 1) % m) for i in range(m)]
    k.add('stone', 'L', Q, Z, Q[:, :2], np.column_stack([np.full(m + 1, cid), Q[:, :2] - lo]), T, None, 1.0, 0.5)
    k.collide(Q[np.array(T)], 'concrete')
    stone_edge(k, P, C)


def vending(k, x, y, yaw, name='vend1'):
    c = V(x, y, 0)
    e, n = V(np.cos(yaw), np.sin(yaw), 0), V(np.sin(yaw), -np.cos(yaw), 0)
    m = 'paint_red' if name == 'vend1' else 'paint_white'
    k.cbox('concrete', c, (1.1, 0.75, 0.06), yaw=yaw, dens=36, tag='concrete')
    p = c + Z * 0.06 - e * 0.5 - n * -0.36
    k.box(m, c + Z * 0.06 - e * 0.5 + n * 0.34, 1.0, 0.68, 1.83, eu=e, ev=-n, en=Z, ch=0.02, tag='metal', along=2)
    decal(k, name, c + Z * 0.06 - e * 0.485 + n * 0.343, e, Z, 0.97, 1.80)
    k.box('paint_black', c - e * 0.47 + n * 0.30 + Z * 0.03, 0.94, 0.6, 0.04, eu=e, ev=-n, en=Z, ch=0)
    k.foothold(x, y, 1.89)
    k.gadget('vend', c + n * 0.36, n, 1.0, 1.89, 0.72)


def bicycle(k, x, y, yaw, mat='paint_green', lean=0.0):
    """かごつきの自転車（スタンドで立てた形）。"""
    c = V(x, y, 0.0)
    e = V(np.cos(yaw), np.sin(yaw), 0)
    s = V(-np.sin(yaw), np.cos(yaw), 0)
    # 倒せるので町の形には入れず、1 台目の形だけを別に書き出す（描くのは src/play/bikes.ts）
    k.put('bike', c, d=e, color=MATERIALS[mat]['col'], col=(sum(len(q[0]) for q in k.col), 36))
    was, k.part = k.part, 'bike' if len(k.loose['bike']) == 1 else 'none'
    P = lambda a, z, b=0.0: c + e * a + Z * z + s * (b + lean * z)
    R = 0.33
    th = np.linspace(0, 2 * np.pi, 25)
    for a in (-0.54, 0.54):
        k.tube('rubber', [P(a + np.cos(t) * R, R + 0.005 + np.sin(t) * R) for t in th], 0.018, 7, caps=False, size=0.05)
        k.tube('chrome', [P(a + np.cos(t) * (R - 0.022), R + 0.005 + np.sin(t) * (R - 0.022)) for t in th], 0.008, 5, caps=False)
        k.tube('chrome', [P(a, R, -0.045), P(a, R, 0.045)], 0.02, 8)
        for i in range(14):
            t = i * 2 * np.pi / 14
            k.tube('chrome', [P(a, R, 0.02 * (-1) ** i), P(a + np.cos(t) * (R - 0.03), R + np.sin(t) * (R - 0.03))], 0.0012, 3, caps=False)
        k.tube(
            'chrome',
            [
                P(a + np.cos(t) * (R + 0.035), R + np.sin(t) * (R + 0.035))
                for t in np.linspace(0.15 if a > 0 else -0.1, np.pi * (0.95 if a > 0 else 1.05), 12)
            ],
            0.016,
            5,
            arc=(0, 2 * np.pi),
            size=0.03,
        )
    seat, bb, head, neck = P(-0.20, 0.74), P(-0.10, 0.29), P(0.38, 0.80), P(0.42, 0.62)
    q = dict(size=0.05)
    for a, b, r in (
        (bb, neck, 0.017),
        (bb + Z * 0.1 - e * 0.02, head - Z * 0.06, 0.014),
        (bb, seat, 0.016),
        (bb, P(-0.54, R), 0.010),
        (seat - Z * 0.12, P(-0.54, R), 0.009),
        (neck, P(0.54, R, 0.05), 0.010),
        (neck, P(0.54, R, -0.05), 0.010),
        (neck - Z * 0.02, head + Z * 0.12, 0.016),
    ):
        k.tube(mat, [a, b], r, 8, **q)
    k.tube('chrome', [P(0.40, 0.93), P(0.36, 1.02), P(0.30, 1.03, 0.24), P(0.12, 1.00, 0.30)], 0.010, 7, **q)
    k.tube('chrome', [P(0.40, 0.93), P(0.36, 1.02), P(0.30, 1.03, -0.24), P(0.12, 1.00, -0.30)], 0.010, 7, **q)
    [k.tube('rubber', [P(0.20, 1.012, 0.28 * i), P(0.10, 0.998, 0.305 * i)], 0.015, 8) for i in (-1, 1)]
    k.tube('chrome', [seat, P(-0.21, 0.84)], 0.012, 7)
    k.lathe('paint_black', [(0, 0), (0.07, 0.0), (0.11, 0.035), (0.10, 0.07), (0, 0.085)], P(-0.24, 0.82), 12)
    k.beam('paint_black', P(-0.20, 0.865), P(0.02, 0.85), 0.07, 0.04, ch=0.012)
    w = 0.20
    for z in (0.70, 0.78, 0.88, 0.97):
        k.tube(
            'steel',
            [P(0.48, z, -w * 0.8), P(0.80, z, -w * 0.8), P(0.80, z, w * 0.8), P(0.48, z, w * 0.8), P(0.48, z, -w * 0.8)],
            0.004,
            4,
            caps=False,
        )
    for i in range(7):
        b = -w * 0.8 + w * 1.6 * i / 6
        k.tube('steel', [P(0.80, 0.97, b), P(0.80, 0.70, b), P(0.48, 0.70, b), P(0.48, 0.97, b)], 0.0025, 3, caps=False)
    for i in range(6):
        a = 0.48 + 0.32 * i / 5
        [k.tube('steel', [P(a, 0.97, b), P(a, 0.70, b)], 0.0025, 3, caps=False) for b in (-w * 0.8, w * 0.8)]
    k.tube('steel', [P(-0.80, 0.72), P(-0.40, 0.73)], 0.007, 5)
    [k.tube('steel', [P(-0.80, 0.72, b), P(-0.36, 0.73, b), P(-0.30, 0.70, 0)], 0.006, 5) for b in (-0.07, 0.07)]
    k.tube('steel', [P(-0.54, R, 0.06), P(-0.62, 0.02, 0.13)], 0.010, 6)
    k.tube('steel', [P(-0.54, R, -0.06), P(-0.62, 0.02, -0.13)], 0.010, 6)
    k.tube('chrome', [P(-0.10, 0.29, -0.05), P(-0.10, 0.29, 0.05)], 0.05, 12)
    [k.tube('chrome', [P(-0.10, 0.29, 0.06 * i), P(-0.10 + 0.12 * i, 0.22, 0.07 * i)], 0.008, 5) for i in (-1, 1)]
    [k.cbox('rubber', P(-0.10 + 0.12 * i, 0.21, 0.11 * i), (0.09, 0.06, 0.02), yaw=yaw) for i in (-1, 1)]
    k.collide(box_tris(V(-0.62, -0.05, 0), V(0.62, 0.05, 0.66)) @ np.stack([e, s, Z]) + c, 'metal')
    k.collide(box_tris(V(0.46, -0.17, 0.68), V(0.82, 0.17, 0.74)) @ np.stack([e, s, Z]) + c, 'metal')
    k.collide(box_tris(V(-0.34, -0.10, 0.60), V(-0.06, 0.10, 0.87)) @ np.stack([e, s, Z]) + c, 'metal')
    k.part = was


def offering(k, p, yaw):
    """小皿に盛った煮干し。猫がくわえて持ち去れる（描くのは src/play/fish.ts）。"""
    p = np.asarray(p, float)
    with k.aside():
        k.lathe('paint_white', [(0, 0), (0.034, 0), (0.036, 0.005), (0.062, 0.016), (0.063, 0.0185), (0.036, 0.009), (0, 0.008)], p, 28)
    G = np.random.default_rng(int(abs(p[0]) * 10) + 3)
    for i in range(7):
        a = yaw + G.normal(0, 0.5) + (np.pi if i % 3 == 2 else 0)
        d = V(np.cos(a), np.sin(a), 0)
        c = p + V(*G.uniform(-0.016, 0.016, 2), 0.0125 + 0.0038 * i)
        k.put(
            'fish',
            c - d * 0.032,
            d=unit(d + Z * G.uniform(-0.1, 0.1)),
            up=unit(Z + V(*G.uniform(-0.25, 0.25, 2), 0)),
            size=G.uniform(0.058, 0.07),
            kind='dry',
        )


def windbell(k, p, e, cord):
    """軒に下げた、鉄の風鈴。p は軒の裏、e は短冊の幅の向き、cord はつるすひもの長さ。"""
    p, e = np.asarray(p, float), np.asarray(e, float)
    with k.aside():
        k.tube('steel', [p, p - Z * cord], 0.0012, 4)
        p = p - Z * (cord - 0.06)
        k.lathe(
            'iron',
            [
                (0, 0),
                (0.006, 0),
                (0.008, -0.008),
                (0.024, -0.014),
                (0.033, -0.03),
                (0.037, -0.062),
                (0.040, -0.066),
                (0.036, -0.067),
                (0.030, -0.03),
                (0, -0.016),
            ],
            p - Z * 0.055,
            24,
        )
        k.tube('steel', [p - Z * 0.075, p - Z * 0.20], 0.0009, 4)
        k.lathe('iron', [(0, 0.004), (0.011, 0.002), (0.011, -0.002), (0, -0.004)], p - Z * 0.118, 12)
        cloth(k, 'cloth_white', p - e * 0.022 - Z * 0.20, e, 0.044, 0.17, 5, nx=4, ny=8, amp=0.004, sway=0.8)
    k.gadget('windbell', p - Z * 0.40, np.cross(e, Z), 0.10, 0.40, 0.10)


def lamp(k, x, y, yaw=0.0, z=0.0):
    """すずらん灯。"""
    c = V(x, y, z)
    e = V(np.cos(yaw), np.sin(yaw), 0)
    k.lathe('paint_green', [(0, 0), (0.13, 0), (0.13, 0.10), (0.085, 0.16), (0.075, 0.60), (0.055, 0.68), (0.045, 4.1), (0, 4.12)], c, 16)
    k.lathe('gold', [(0, 4.1), (0.05, 4.12), (0.06, 4.18), (0.02, 4.26), (0, 4.30)], c, 12)
    T = np.linspace(0, 1, 8)
    for s in (-1, 1):
        k.tube('paint_green', [c + e * s * (0.62 * t) + Z * (3.75 + 0.30 * np.sin(t * 2.6)) for t in T], 0.017, 7, size=0.05)
        k.tube('paint_green', [c + e * s * (0.05 + 0.30 * t) + Z * (3.35 + 0.52 * t**0.6) for t in T], 0.010, 6)
        q = c + e * s * 0.62 + Z * (3.75 + 0.30 * np.sin(2.6))
        k.tube('gold', [q + Z * 0.02, q - Z * 0.08], 0.03, 10)
        k.lathe('paint_cream', [(0.155, -0.33), (0.12, -0.24), (0.125, -0.16), (0.09, -0.06), (0.02, -0.02)], q, 14)
        k.lathe('paint_cream', [(0, -0.20), (0.10, -0.24), (0.150, -0.333)], q, 14)
    k.collide(box_tris(c - (0.075, 0.075, 0), c + (0.075, 0.075, 4.1)), 'metal')


def postbox_round(k, x, y):
    """昔の丸い郵便ポスト（印はなし）。"""
    c = V(x, y, 0.0)
    k.lathe('paint_black', [(0, 0), (0.21, 0), (0.21, 0.12), (0.19, 0.14)], c, 24)
    k.lathe(
        'postbox',
        [
            (0.18, 0.13),
            (0.18, 1.02),
            (0.205, 1.04),
            (0.205, 1.08),
            (0.18, 1.10),
            (0.18, 1.20),
            (0.215, 1.215),
            (0.21, 1.25),
            (0.15, 1.31),
            (0.07, 1.345),
            (0, 1.35),
        ],
        c,
        28,
    )
    k.cbox('black', c + V(0, -0.182, 1.13), (0.17, 0.02, 0.028))
    k.cbox('paint_white', c + V(0, -0.182, 0.72), (0.13, 0.008, 0.19))
    k.collide(box_tris(c - (0.17, 0.17, 0), c + (0.17, 0.17, 1.31)), 'metal')
    k.foothold(x, y, 1.31)
    k.gadget('postbox', c - Y * 0.21, -Y, 0.44, 1.35, 0.42)


def produce(k, x, y, z, kind, n=9, seed=0, yaw=0.0, basket=True, r=(0.13, 0.09)):
    """かごに盛った野菜や果物。"""
    g = np.random.default_rng(seed)
    s = dict(apple=1.0, yuzu=1.0, potato=1.5, onion=1.1)[kind]
    if basket:
        k.prop('basket1', x, y, z, yaw, 1.0, False)
    for i in range(n):
        a = g.uniform(0, 6.28)
        q = np.sqrt(g.random())
        dx, dy = np.cos(a) * q * r[0], np.sin(a) * q * r[1]
        c, t = np.cos(yaw), np.sin(yaw)
        k.prop(
            kind,
            x + dx * c - dy * t,
            y + dx * t + dy * c,
            z + 0.035 + 0.045 * (1 - q) * (i % 3) + (0.02 if basket else 0),
            g.uniform(0, 6.28),
            s * g.uniform(0.9, 1.12),
            False,
        )


def daikon(k, p, d, L=0.34):
    """大根。p が葉の付け根、d が先の向き。"""
    k.put('daikon', p, d=unit(d), size=L)
    k.rng.random(15)  # この後に作る物の色むらを変えないよう、15 回ぶん進めておく


def styro(k, c, n=4, seed=0, yaw=0.0, tilt=0.26):
    """氷を敷いた発泡の箱に魚。客のほうへ少し傾けて並べる。"""
    c = np.asarray(c, float)
    e, s0 = V(np.cos(yaw), np.sin(yaw), 0), V(-np.sin(yaw), np.cos(yaw), 0)
    s = s0 * np.cos(tilt) + Z * np.sin(tilt)
    up = np.cross(e, s)
    w, d, h = 0.56, 0.36, 0.11
    c = c + Z * 0.004 + s0 * 0
    o = c - e * w / 2 - s0 * d * np.cos(tilt) / 2
    bx = lambda mat, u, v, z, a, b, t, ch=0.005: k.box(mat, o + e * u + s * v + up * z, a, b, t, eu=e, ev=s, en=up, ch=ch)
    bx('paint_white', 0, 0, 0, w, d, 0.022)
    [bx('paint_white', u, 0, 0, 0.024, d, h) for u in (0, w - 0.024)]
    [bx('paint_white', 0.024, v, 0, w - 0.048, 0.024, h) for v in (0, d - 0.024)]
    bx('ice', 0.026, 0.026, 0.022, w - 0.052, d - 0.052, 0.055, 0.01)
    # 魚。p が口先、d が尾の向き、up が上を向いた横腹
    [
        k.put(
            'fish',
            o + e * (0.09 + (w - 0.18) * i / max(n - 1, 1)) + s * 0.035 + up * 0.093,
            d=unit(s + e * 0.12),
            up=up,
            size=0.285,
            kind='tai' if seed % 3 == 1 else 'aji',
        )
        for i in range(n)
    ]
    k.box('steel', o + s0 * (d * np.cos(tilt) - 0.04), w, 0.02, d * np.sin(tilt), eu=e, ev=s0, en=Z, ch=0)
    decal(k, ('y2', 'y4', 'y3', 'y1')[seed % 4], o + e * (0.05 + 0.1 * (seed % 3)) - s * 0.003 + up * 0.004, e, up, 0.17, 0.10)
    T = (np.array([[0, 0, 0], [w, 0, 0], [w, d, 0], [0, d, 0]]) @ np.stack([e, s, up])) + o + up * 0.085
    B = T * (1, 1, 0) + Z * c[2]
    k.collide([T[0], T[1], T[2], T[0], T[2], T[3]], 'metal')
    [k.collide([B[a], B[b], T[b], B[a], T[b], T[a]], 'metal') for a, b in ((0, 1), (1, 2), (2, 3), (3, 0))]


def beercase(k, x, y, n=2, yaw=0.0, seed=0):
    """積んだプラスチックの箱。"""
    g = np.random.default_rng(abs(seed) + int(x * 7 + y * 3) % 50)
    for i in range(n):
        k.prop(
            'crate_y' if g.random() < 0.5 else 'crate_r',
            x + g.uniform(-0.015, 0.015),
            y + g.uniform(-0.015, 0.015),
            0.03 + (0.255 if i else 0) * i,
            yaw + g.uniform(-0.06, 0.06) + (np.pi if g.random() < 0.5 else 0),
        )


def acshelf(k, f, u, z, d=0.95, name='ac2'):
    """壁から持ち出した棚の上の室外機。軒先より外に置いて、屋根への足がかりにする。"""
    p = f.P(u, z, d)
    k.prop(name, *p, yaw_of(f))
    [k.beam('beam', f.P(u + s, z - 0.035, 0.0), f.P(u + s, z - 0.035, d + 0.24), 0.06, 0.07, ch=0) for s in (-0.3, 0.3)]
    [k.beam('beam', f.P(u + s, z - 0.55, 0.02), f.P(u + s, z - 0.06, d - 0.1), 0.05, 0.05, ch=0) for s in (-0.3, 0.3)]
    f.box('plastic', u + 0.42, z - 0.2, 0, 0.07, 0.75, 0.055, ch=0, tint=0.45)
    k.tube(
        'plastic', [f.P(u + 0.455, z + 0.30, 0.05), f.P(u + 0.44, z + 0.26, d * 0.5), f.P(u + 0.36, z + 0.2, d - 0.12)], 0.028, 7, tint=0.45
    )
    k.foothold(*(p + Z * 0.608))


def acground(k, f, u, d=0.33, name='ac1', pipe=2.2):
    p = f.P(u, 0.03, d)
    k.prop(name, *p, yaw_of(f))
    pipes(k, f, u + 0.55, pipe)
    k.foothold(*(p + Z * 0.608))


def balcony(k, f, u0, u1, z, d=1.15, rail='planks_grey', posts=0, wash=True, seed=1):
    """物干し台。posts は柱の足もとの高さ（None なら壁からの持ち出し）。"""
    n = int(d / 0.099)
    for i in range(n):
        f.box('planks_grey', u0, z - 0.03, 0.04 + i * 0.099, u1 - u0, 0.03, 0.088, dens=30, along=0, ch=0.004)
    k.collide(box_tris(f.P(u0, z - 0.06, 0), f.P(u1, z, d)), 'wood')
    m = max(int((u1 - u0) / 1.5), 1)
    for i in range(m + 1):
        u = u0 + (u1 - u0 - 0.06) * i / m
        f.box('beam', u, z - 0.10, 0, 0.06, 0.07, d, along=2, ch=0)
        f.box('beam', u, z - 0.1, d - 0.08, 0.06, 1.02, 0.06, along=1, ch=0)
        if posts is not None and i in (0, m):
            f.box('beam', u - 0.01, posts, d - 0.09, 0.09, z - 0.1 - posts, 0.09, along=1, ch=0.004)
            k.collide(box_tris(f.P(u - 0.01, posts, d - 0.09), f.P(u + 0.08, z, d)), 'wood')
        elif posts is None:
            k.beam('beam', f.P(u + 0.03, z - 0.7, 0.02), f.P(u + 0.03, z - 0.1, d - 0.12), 0.05, 0.06, ch=0)
    for zz in (0.52, 0.93):
        f.box('beam', u0, z + zz, d - 0.075, u1 - u0, 0.05, 0.05, along=0, ch=0.004)
        [f.box('beam', u, z + zz, 0.02, 0.05, 0.05, d - 0.08, along=2, ch=0.004) for u in (u0, u1 - 0.05)]
    for i in range(int((u1 - u0) / 0.17)):
        f.box(rail, u0 + 0.08 + i * 0.17, z + 0.04, d - 0.062, 0.036, 0.88, 0.014, along=1, ch=0)
    k.collide(box_tris(f.P(u0, z + 0.03, d - 0.08), f.P(u1, z + 0.98, d - 0.02)), 'wood')
    [k.collide(box_tris(f.P(u, z + 0.5, 0), f.P(u + 0.05, z + 0.98, d - 0.03)), 'wood') for u in (u0, u1 - 0.05)]
    k.foothold(*f.P((u0 + u1) / 2, z + 0.98, d - 0.05))
    k.foothold(*f.P((u0 + u1) / 2, z, d * 0.5))
    if wash:
        k.tube('steel', [f.P(u0, z + 1.72, d * 0.62), f.P(u1, z + 1.72, d * 0.62)], 0.014, 8, size=0.06)
        [k.tube('steel', [f.P(u, z + 1.72, 0), f.P(u, z + 1.72, d * 0.7)], 0.012, 7) for u in (u0 + 0.25, u1 - 0.25)]
        g = np.random.default_rng(seed)
        x = u0 + 0.35
        C = ['cloth_white', 'cloth_blue', 'cloth_white', 'cloth_indigo', 'cloth_cream']
    while wash and x < u1 - 0.8:
        w = g.choice([0.34, 0.34, 0.6, 0.85])
        laundry(k, C[g.integers(5)], f.P(x, z + 1.71, d * 0.62), f.eu, w, g.uniform(0.55, 0.9), seed * 10 + int(x * 7))
        x += w + g.uniform(0.05, 0.3)


def canopy(k, f, u0, u1, z, d=1.1, mat='tin_green', pitch=0.16, stays=True):
    """金属板の庇。壁に当たる高さが z。"""
    skirt(k, f, u0, u1, z, d, pitch=pitch, mat=mat)
    if stays:
        [
            k.tube('steel', [f.P(u, z + 0.55, 0.01), f.P(u, z - d * pitch + 0.05, d - 0.06)], 0.008, 6)
            for u in np.linspace(u0 + 0.3, u1 - 0.3, max(int((u1 - u0) / 2), 2))
        ]


# ------------------------------------------------------------------ 家の箱
def walls(k, x0, x1, y0, y1, z1, mat, open_, base=0.35, tag='concrete', z0=None, skip=(), corner=None, dens=44, band=None):
    """四面の壁。open_ = {面: [(種類, u, z, w, h, 追加)]}"""
    F = faces(k, x0, x1, y0, y1)
    z0 = base if z0 is None else z0
    dd = dens
    for f, g in F.items():
        if f in skip:
            continue
        dens = dd.get(f, dd.get('*', 30)) if isinstance(dd, dict) else dd
        ops = open_.get(f, [])
        k.quad(
            mat,
            g.P(0, z0),
            g.eu,
            Z,
            g.L,
            z1 - z0,
            holes=[(o[1], o[1] + o[3], o[2] - z0, o[2] + o[4] - z0) for o in ops],
            tag=tag,
            dens=dens,
            uvo=(g.o @ g.eu, z0),
            tint=0.5,
        )
        if z0 == base and base > 0:
            # 土台と水切りは、玄関など、土台より低い所から始まる口をよける。よけないと、戸の下の方に重なってちらつく
            low = sorted((o[1], o[1] + o[3], o[2]) for o in ops if o[2] < base)
            k.quad(
                'concrete',
                g.P(0.02, 0, -0.02),
                g.eu,
                Z,
                g.L - 0.04,
                base,
                holes=[(a - 0.02, b - 0.02, z, base) for a, b, z in low],
                tag='concrete',
                dens=dens,
                tint=0.4,
            )
            ends = [0, *[u for a, b, _ in low for u in (a, b)], g.L]
            state = k.rng.bit_generator.state
            for a, b in zip(ends[::2], ends[1::2]):
                k.rng.bit_generator.state = state  # 何本に分けても、続きの部品の乱数が変わらないように
                g.box('steel', a, base - 0.02, -0.03, b - a, 0.022, 0.045, ch=0.002)
        for o in ops:
            e = o[5] if len(o) > 5 else {}
            if o[0] == 'door':
                door(k, g, *o[1:5])
                # 呼び鈴は、戸の右。窓や壁の端に掛かるときは左。店には付けない
                free = lambda a: 0.12 < a < g.L - 0.12 and not any(q is not o and q[1] - 0.15 < a < q[1] + q[3] + 0.15 for q in ops)
                [chime(k, g, a, o[2] + 1.1) for a in [a for a in (o[1] + o[3] + 0.22, o[1] - 0.22) if free(a) and not k.shop][:1]]
            elif o[0] in FRONT:
                FRONT[o[0]](k, g, *o[1:5], **e)
            else:
                window(k, g, *o[1:5], kind=o[0], **e)
        if corner:
            for u in (0, g.L - 0.09):
                g.box(corner, u, z0, 0, 0.09, z1 - z0, 0.018, along=1, ch=0.003)
        if band:
            for z in band:
                g.box(corner or 'alu', 0, z, 0, g.L, 0.14, 0.022, ch=0.004)
    return F


def roof_far(k, x0, x1, y0, y1, zw, kind, axis, wall, over=0.5, pitch=0.45, dens=2, mat='kawara_far'):
    F = faces(k, x0 - over, x1 + over, y0 - over, y1 + over)
    half = ((x1 - x0) if axis == 'y' else (y1 - y0)) / 2
    hs = half + over
    sl = np.hypot(1, pitch)
    S = hs * sl
    ze = zw - over * pitch
    zr = ze + hs * pitch
    long_ = ('E', 'W') if axis == 'y' else ('S', 'N')
    for f in long_ if kind == 'gable' else 'SENW':
        f0 = F[f]
        A = f0.P(0, ze)
        es = unit(-f0.n + Z * pitch)
        L = f0.L
        q = (
            [(0, 0), (L, 0), (L, S), (0, S)]
            if kind == 'gable'
            else [(0, 0), (L, 0), (L - hs, S), (hs, S)]
            if f in long_ and L > 2 * hs
            else [(0, 0), (L, 0), (hs, S)]
        )
        q = np.array(q)
        n = np.cross(f0.eu, es)
        P = lambda h: A + np.outer(q[:, 0], f0.eu) + np.outer(q[:, 1], es) + n * h
        t = k.rng.random()
        k.poly(mat, P(0.05), f0.eu, dens=dens, up=n, tint=t, own=True)
        k.poly('fw_wood' if k.part == 'far' else 'planks_brown', P(-0.03), f0.eu, dens=0, up=-n)
        k.box(
            'fw_wood' if k.part == 'far' else 'beam',
            A - n * 0.1,
            L,
            0.15,
            0.03,
            ch=0 if k.part == 'far' else 0.004,
            eu=f0.eu,
            ev=n,
            en=np.cross(f0.eu, n),
        )
    if kind == 'gable':
        a, b = (
            (V((x0 + x1) / 2, y0 - over, zr), V((x0 + x1) / 2, y1 + over, zr))
            if axis == 'y'
            else (V(x0 - over, (y0 + y1) / 2, zr), V(x1 + over, (y0 + y1) / 2, zr))
        )
        G = faces(k, x0, x1, y0, y1)
        for f in ('S', 'N') if axis == 'y' else ('E', 'W'):
            g = G[f]
            k.poly(wall, [g.P(0, zw), g.P(g.L, zw), g.P(g.L / 2, zw + half * pitch)], g.eu, dens=dens, up=g.n)
    elif axis == 'y':
        a, b = V((x0 + x1) / 2, y0 - over + hs, zr), V((x0 + x1) / 2, y1 + over - hs, zr)
    else:
        a, b = V(x0 - over + hs, (y0 + y1) / 2, zr), V(x1 + over - hs, (y0 + y1) / 2, zr)
    if np.linalg.norm(b - a) > 0.3:
        k.beam('fw_grey' if k.part == 'far' else 'kawara', a + Z * 0.1, b + Z * 0.1, 0.24, 0.2, ch=0 if k.part == 'far' else 0.05)


# ------------------------------------------------------------------ 境内
def stone_lantern(k, x, y, s=1.0, z=0.0, tall=1.9):
    """春日灯籠。火袋は四面に窓、笠は六角。"""
    c = V(x, y, z)
    h = tall * s
    q = lambda P, seg=6, **w: k.lathe('granite', [(r * s, a * h) for r, a in P], c, seg, **w)
    k.cbox('granite', c, (0.62 * s, 0.62 * s, 0.10 * h), ch=0.02, dens=30, wear=0.6)
    q([(0, 0.10), (0.25, 0.10), (0.24, 0.15), (0.15, 0.19), (0.12, 0.20)], wear=0.6)
    q([(0.12, 0.20), (0.105, 0.36), (0.125, 0.37), (0.125, 0.40), (0.105, 0.41), (0.115, 0.56)], 18)
    q([(0.115, 0.56), (0.24, 0.62), (0.25, 0.665), (0, 0.665)], wear=0.6)
    for i in range(6):
        a = np.pi / 3 * i + np.pi / 6
        k.cbox('granite', c + V(np.cos(a), np.sin(a), 0) * 0.165 * s + Z * 0.665 * h, (0.05 * s, 0.055 * s, 0.14 * h), yaw=a, ch=0.004)
    q([(0.12, 0.665), (0.12, 0.805)], 6)
    q([(0, 0.80), (0.34, 0.80), (0.36, 0.825), (0.20, 0.875), (0.09, 0.915), (0, 0.915)], wear=0.8)
    q([(0, 0.91), (0.06, 0.915), (0.075, 0.945), (0.05, 0.975), (0, 1.0)], 14)
    w = 0.12 * s
    k.collide(box_tris(c - (w, w, 0), c + (w, w, 0.62 * h)), 'concrete')
    w = 0.22 * s
    k.collide(box_tris(c + (-w, -w, 0.60 * h), c + (w, w, 0.665 * h)), 'concrete')
    k.collide(box_tris(c + (-w * 0.7, -w * 0.7, 0.66 * h), c + (w * 0.7, w * 0.7, 0.8 * h)), 'concrete')
    w = 0.28 * s
    k.collide(box_tris(c + (-w, -w, 0.80 * h), c + (w, w, 0.86 * h)), 'concrete')
    k.collide(box_tris(c + (-0.1 * s, -0.1 * s, 0.86 * h), c + (0.1 * s, 0.1 * s, 0.92 * h)), 'concrete')
    k.foothold(x, y + 0.2 * s, z + 0.86 * h)


def tamagaki(k, a, b, z=0.0, h=0.95, step=0.27):
    """玉垣。石の角柱を並べ、上下に貫を通す。"""
    a, b = V(*a, z), V(*b, z)
    L = np.linalg.norm(b - a)
    e = unit(b - a)
    n = np.cross(e, Z)
    yaw = np.arctan2(e[1], e[0])
    m = int(L / step)
    k.box('granite', a - n * -0.11, L, 0.22, 0.16, eu=e, ev=-n, en=Z, ch=0.015, dens=30, wear=0.5)
    for i in range(m + 1):
        big = i % 8 == 0 or i == m
        w = 0.19 if big else 0.14
        H = h + (0.14 if big else 0)
        p = a + e * (L * i / m)
        k.cbox('granite', p + Z * 0.16, (w, w, H - 0.16), yaw=yaw, ch=0.012, wear=0.5)
        if big:
            k.lathe('granite', [(w * 0.70, H), (w * 0.35, H + 0.05), (0, H + 0.07)], p, 4)
    for zz in (0.42, 0.72):
        k.beam('granite', a + Z * zz * h / 0.95, b + Z * zz * h / 0.95, 0.06, 0.09, ch=0.006)
    q = n * 0.09
    k.collide(prism_tris([a + q, b + q, b - q, a - q], 0, Z * (h + 0.01)), 'concrete')


def rope(k, a, b, r=0.07, sag=0.25, n=22, tufts=3):
    """注連縄。二本をねじって太さを出し、紙垂を下げる。"""
    a, b = np.asarray(a, float), np.asarray(b, float)
    t = np.linspace(0, 1, n * 3)
    d = unit(b - a)
    s = np.cross(d, Z)
    w = r * (0.55 + 0.45 * np.sin(np.pi * t))
    for q in (0, np.pi):
        P = (
            a
            + np.outer(t, b - a)
            - np.outer(4 * sag * t * (1 - t), Z)
            + (np.outer(np.cos(t * n * 1.9 + q), Z) + np.outer(np.sin(t * n * 1.9 + q), s)) * (w * 0.5)[:, None]
        )
        k.tube('straw', P, w * 0.62, 7)
    for i in range(tufts + 1):
        x = (i + 0.5) / (tufts + 1)
        p = a + (b - a) * x - Z * (4 * sag * x * (1 - x) + r * 0.9)
        top = p
        for j in range(4):
            # 紙垂。下の折りほど、風や猫の前足で大きく揺れる
            for e, up in ((0.0, -s), (0.002, s)):
                k.poly(
                    'cloth_white',
                    [p + d * (0.03 * (j % 2) + a) - Z * b + s * e for a, b in ((-0.045, 0), (0.045, 0), (0.057, 0.085), (-0.033, 0.085))],
                    d,
                    dens=0,
                    up=up,
                    wear=(top[2], 0.55, 0.31),
                )
            p = p - Z * 0.075
        k.put('drape', top - d * 0.06, d=d, size=(0.13, 0.31))


def torii(k, x, y, z=0.0, w=3.1, h=3.9, r=0.15):
    """朱塗りの明神鳥居。"""
    for s in (-1, 1):
        a, b = V(x + s * (w / 2 + 0.12), y, z), V(x + s * w / 2, y, z + h - 0.32)
        t = np.linspace(0, 1, 6)
        k.tube('vermilion', [a + (b - a) * q for q in t], np.linspace(r * 1.08, r * 0.92, 6), 24)
        k.tube('torii_black', [a - Z * 0.02, a + (b - a) * 0.09], r * 1.14, 24)
        k.lathe('granite', [(0, 0), (0.30, 0), (0.29, 0.07), (0.20, 0.10), (0, 0.10)], a, 20, wear=0.5)
        k.collide(
            box_tris(V(min(a[0], b[0]) - r * 0.85, y - r * 0.85, z), V(max(a[0], b[0]) + r * 0.85, y + r * 0.85, z + h - 0.3)), 'wood'
        )
    zz = z + h * 0.74
    k.box('vermilion', V(x - w / 2 - 0.42, y - 0.055, zz), w + 0.84, 0.11, 0.20, ch=0.01, dens=0)
    k.collide(box_tris(V(x - w / 2 - 0.42, y - 0.06, zz), V(x + w / 2 + 0.42, y + 0.06, zz + 0.20)), 'wood')
    [k.cbox('torii_black', V(x + s * (w / 2 + 0.30), y, zz + 0.02), (0.05, 0.15, 0.16)) for s in (-1, 1)]
    k.cbox('vermilion', V(x, y, zz + 0.2), (0.16, 0.09, h * 0.26 - 0.52))
    k.cbox('planks_dark', V(x, y - 0.10, zz + 0.10), (0.56, 0.05, 0.76), ch=0.01)
    decal(k, 'gaku', V(x - 0.23, y - 0.128, zz + 0.15), X, Z, 0.46, 0.66)
    m = 14
    W = w / 2 + 0.78
    for i in range(m):
        t0, t1 = -1 + 2 * i / m, -1 + 2 * (i + 1) / m
        up = lambda t: z + h - 0.30 + 0.17 * abs(t) ** 2.4
        a, b = V(x + W * t0, y, up(t0)), V(x + W * t1, y, up(t1))
        k.beam('vermilion', a, b + (b - a) * 0.002, 0.17, 0.19, ch=0.008, tint=0.5)
        k.beam('torii_black', a + Z * 0.165, b + (b - a) * 0.002 + Z * 0.165, 0.25, 0.13, ch=0.012, tint=0.5)
        k.collide(box_tris(V(a[0], y - 0.125, min(a[2], b[2]) - 0.1), V(b[0], y + 0.125, max(a[2], b[2]) + 0.232)), 'wood')
    k.foothold(x, y, z + h - 0.30 + 0.235)
    k.foothold(x + 0.9, y, zz + 0.20)
