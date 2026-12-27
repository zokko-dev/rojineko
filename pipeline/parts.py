"""日本家屋と路地の部品。瓦屋根、サッシ、縁側、ブロック塀、電柱など。"""

import numpy as np
from kit import BOX_FACES, Kit, X, Y, Z, V, grid_tris, part, prism_tris, unit

TILE_W, TILE_L = 0.265, 0.235  # 桟瓦の働き寸法


class Face:
    """建物の一面。u は横、z は高さ、d は外向きの出。"""

    def __init__(s, k, o, eu, L):
        s.k, s.o, s.eu, s.L = k, np.asarray(o, float), np.asarray(eu, float), L
        s.n = np.cross(s.eu, Z)

    def P(s, u, z, d=0.0):
        return s.o + s.eu * u + Z * z + s.n * d

    def box(s, mat, u, z, d, w, h, t, **q):
        s.k.box(mat, s.P(u, z, d), w, h, t, eu=s.eu, ev=Z, en=s.n, **q)

    def quad(s, mat, u, z, d, w, h, **q):
        s.k.quad(mat, s.P(u, z, d), s.eu, Z, w, h, **q)


def faces(k, x0, x1, y0, y1):
    return dict(
        S=Face(k, (x0, y0, 0), X, x1 - x0),
        E=Face(k, (x1, y0, 0), Y, y1 - y0),
        N=Face(k, (x1, y1, 0), -X, x1 - x0),
        W=Face(k, (x0, y1, 0), -Y, y1 - y0),
    )


# ------------------------------------------------------------------ 屋根
def inside(poly, u, v, m=0.0):
    ok = np.ones(np.shape(u), bool)
    P = np.asarray(poly, float)
    for a, b in zip(P, np.roll(P, -1, 0)):
        e = unit(b - a)
        ok &= (e[0] * (v - a[1]) - e[1] * (u - a[0])) > -m
    return ok


# 袖瓦を、1 枚おきに横へずらす幅（m）。重なる所の側面がそろうと、ちらつく
EVEN = (-0.0015, 0.0015)


def slope(k, A, eu, es, poly, mat='kawara', soffit='planks_brown', dens=40, tag='tile', width=None):
    """屋根の一面。A は軒の左端、eu は軒の方向、es は登る方向、poly は (u, s) の凸多角形（反時計回り）。"""
    A, eu, es = np.asarray(A, float), np.asarray(eu, float), unit(es)
    n = np.cross(eu, es)
    P = np.asarray(poly, float)
    at = lambda h: A + np.outer(P[:, 0], eu) + np.outer(P[:, 1], es) + n * h
    tiled = mat.startswith('kawara')
    part, k.part = k.part, 'proxy' if tiled else k.part
    k.poly(mat, at(0.045), eu, dens=dens, tag=tag, up=n)
    cid = len(k.charts) - 1
    k.part = part
    if soffit:
        k.poly(soffit, at(-0.035), eu, dens=20, up=-n)
    if tiled:
        k.poly('black', at(-0.014), eu, dens=0, up=n)
        U, S = width or P[:, 0].max(), P[:, 1].max()
        nu, ns = int(np.ceil(U / TILE_W)), int(np.ceil(S / TILE_L))
        du = U / max(round(U / TILE_W), 1)
        nu = max(round(U / TILE_W), 1)
        i, j = np.meshgrid(np.arange(nu), np.arange(ns), indexing='ij')
        u, s = i.ravel() * du, j.ravel() * TILE_L
        m = inside(P, u + du / 2, s + 0.10, 0.05)
        k.tiles.append(
            dict(
                mat=mat,
                A=A + (0, 0, k.dz),
                eu=eu,
                es=es,
                n=n,
                chart=cid,
                du=du,
                us=np.stack([u[m], s[m]], 1),
                eave=[float(x) for x in u[m & (s < 0.01)]],
            )
        )
        for x in u[m & (s < 0.01)]:  # 軒先の丸瓦
            c = A + eu * (x + du * 0.86) + n * 0.040 - es * 0.012
            k.tube(mat, [c - es * 0.022, c + es * 0.05], 0.040, 12 if k.bare > 50 else 8, tint=k.rng.random(), size=0.05)
    return n


def ridge(k, a, b, k1=1.0, oni=(True, True), mat='kawara'):
    """棟。のし瓦を積み、丸瓦をかぶせる。"""
    a, b = np.asarray(a, float), np.asarray(b, float)
    d = unit(b - a)
    L = np.linalg.norm(b - a)
    up = unit(Z - d * d[2])
    for i, w in enumerate((0.27, 0.235, 0.20)):
        n = max(int(L / 0.9), 1)
        for j in range(n):
            q = lambda t: a + d * (L * t) + up * (0.055 + 0.034 * i) * k1
            k.beam(mat, q(j / n + 0.0015), q((j + 1) / n - 0.0015), w * k1, 0.026, ch=0.005 if k.bare > 50 else 0, tint=k.rng.random())
    n = max(int(L / 0.29), 1)
    h = up * (0.150 * k1)
    for j in range(n):
        p, q = a + d * (L * j / n) + h, a + d * (L * (j + 1.06) / n) + h
        k.tube(mat, [p, p + (q - p) * 0.5, q], np.array([0.074, 0.071, 0.066]) * k1, 10, arc=(-0.25, np.pi + 0.25), tint=k.rng.random())
    side = unit(np.cross(Z, d))
    for e, s, on in ((a, -1, oni[0]), (b, 1, oni[1])):
        if on:
            c = e + d * s * 0.03
            k.beam(mat, c + up * 0.02, c + up * 0.30 * k1, 0.30 * k1, 0.055, up=d, ch=0.012 if k.bare > 50 else 0.004)
            k.tube(mat, [c + up * 0.2 * k1 - d * 0.04 * s, c + up * 0.2 * k1 + d * s * 0.055], 0.085 * k1, 16)
    k.collide(
        [
            a - side * 0.09 + up * 0.22 * k1,
            b - side * 0.09 + up * 0.22 * k1,
            b + side * 0.09 + up * 0.22 * k1,
            a - side * 0.09 + up * 0.22 * k1,
            b + side * 0.09 + up * 0.22 * k1,
            a + side * 0.09 + up * 0.22 * k1,
        ],
        'tile',
    )
    for s in (-1, 1):
        p, q = a + side * 0.13 * s, b + side * 0.13 * s
        t = np.array([p, q, q + up * 0.22 - side * 0.04 * s, p, q + up * 0.22 - side * 0.04 * s, p + up * 0.22 - side * 0.04 * s])
        k.collide(t if s < 0 else t[[0, 2, 1, 3, 5, 4]], 'tile')


def gutter(k, A, eu, L, n, mat='gutter', down=None, zlow=0.12):
    """軒樋と竪樋。n は外向き。"""
    A = np.asarray(A, float)
    c = A + n * 0.062 - Z * 0.045
    k.tube(mat, [c, c + eu * L - Z * 0.02], 0.052, 8, arc=(np.pi, 2 * np.pi), tint=0.4)
    for u in np.arange(0.3, L, 0.75):
        p = c + eu * u
        k.beam('steel', p - n * 0.06 + Z * 0.02, p + n * 0.056 + Z * 0.004, 0.012, 0.004, ch=0.001)
    if down is not None:
        u, back = down
        p = c + eu * u - Z * 0.05
        q = p - n * back - Z * 0.28
        k.tube(mat, [p, p - Z * 0.06, q, V(q[0], q[1], zlow)], 0.030, 10, tint=0.4)
        for z in np.arange(0.6, q[2], 1.1):
            e = V(q[0], q[1], z)
            k.tube('steel', [e - Z * 0.012, e + Z * 0.012], 0.034, 10, caps=False)
            k.beam('steel', e, e - n * 0.07, 0.014, 0.01, ch=0.001)


def rafters(k, A, eu, es, L, over, n, mat='planks_brown'):
    m = max(int(L / 0.455), 1)
    ch = 0.003 if k.bare > 50 else 0
    for i in range(m + 1):
        p = A + eu * (0.03 + (L - 0.06) * i / m) - n * 0.062 + es * 0.03
        k.beam(mat, p, p + es * over, 0.042, 0.055, up=n, ch=ch, ao=0.75)


def roof(
    k, x0, x1, y0, y1, zw, kind='gable', axis='y', pitch=0.45, over=0.62, gover=0.38, wall='mortar_white', down=(), wdens=44, rmat='kawara'
):
    """zw は壁の上端。戻り値は棟の高さ。"""
    k.roofed(x0, x1, y0, y1, zw - over * pitch)
    F = faces(k, x0 - over, x1 + over, y0 - over, y1 + over)
    half = ((x1 - x0) if axis == 'y' else (y1 - y0)) / 2
    ze = zw - over * pitch
    hs = half + over
    sl = np.hypot(1, pitch)
    S = hs * sl
    zr = ze + hs * pitch
    long_ = ('E', 'W') if axis == 'y' else ('S', 'N')
    if kind == 'gable':
        ex = over - gover
        for f in long_:
            f0 = F[f]
            A = f0.P(ex, ze)
            L = f0.L - 2 * ex
            es = unit(-f0.n + Z * pitch)
            n = slope(k, A, f0.eu, es, [(0, 0), (L, 0), (L, S), (0, S)], mat=rmat)
            rafters(k, A, f0.eu, es, L, (over + 0.02) * sl, n)
            f0.k.box('beam', A - n * 0.13 + f0.n * 0.0, L, 0.10, 0.022, eu=f0.eu, ev=n, en=np.cross(f0.eu, n), ch=0.003)
            gutter(k, A, f0.eu, L, f0.n, down=(L - 0.5, over - 0.03) if f in down else None)
            for u in (0, L):  # 破風板と袖瓦
                s_ = 1 if u else -1
                a = A + f0.eu * (u - 0.012 * s_) - n * 0.06
                k.beam('beam', a - es * 0.02, a + es * (S - 0.01), 0.024, 0.17, up=n)
                for j in range(int(S / TILE_L)):
                    p = A + f0.eu * (u + (0.012 + EVEN[j % 2]) * s_) + es * j * TILE_L
                    k.beam(
                        rmat,
                        p + n * 0.028,
                        p + es * 0.262 + n * 0.010,
                        0.034,
                        0.125,
                        up=n,
                        ch=0.008 if k.bare > 50 else 0,
                        tint=k.rng.random(),
                    )
        a, b = (
            (V((x0 + x1) / 2, y0 - gover, zr), V((x0 + x1) / 2, y1 + gover, zr))
            if axis == 'y'
            else (V(x0 - gover, (y0 + y1) / 2, zr), V(x1 + gover, (y0 + y1) / 2, zr))
        )
        ridge(k, a, b, mat=rmat)
        G = faces(k, x0, x1, y0, y1)
        for f in ('S', 'N') if axis == 'y' else ('E', 'W'):
            g = G[f]
            k.poly(wall, [g.P(0, zw), g.P(g.L, zw), g.P(g.L / 2, zw + half * pitch)], g.eu, dens=wdens, tag='concrete', up=g.n)
            g.box('alu', g.L / 2 - 0.22, zw + half * pitch * 0.42, 0, 0.44, 0.30, 0.03, tint=0.3)
            for i in range(6):
                g.box('alu', g.L / 2 - 0.2, zw + half * pitch * 0.42 + 0.025 + i * 0.045, 0.02, 0.40, 0.02, 0.03, tint=0.3)
    else:
        for f in 'SENW':
            f0 = F[f]
            es = unit(-f0.n + Z * pitch)
            A = f0.P(0, ze)
            L = f0.L
            poly = [(0, 0), (L, 0), (L - hs, S), (hs, S)] if f in long_ and L > 2 * hs + 0.02 else [(0, 0), (L, 0), (hs, S)]
            n = slope(k, A, f0.eu, es, poly, mat=rmat)
            rafters(k, A + f0.eu * over, f0.eu, es, L - 2 * over, (over + 0.02) * sl, n)
            k.box('beam', A - n * 0.13, L, 0.10, 0.022, eu=f0.eu, ev=n, en=np.cross(f0.eu, n), ch=0.003)
            gutter(k, A, f0.eu, L, f0.n, down=(L - 0.5, over - 0.03) if f in down else None)
        c = lambda f, t: F[f].P(0, ze) + Z * 0.02
        if axis == 'y':
            r0, r1 = V((x0 + x1) / 2, y0 - over + hs, zr), V((x0 + x1) / 2, y1 + over - hs, zr)
            own = dict(S=r0, E=r0, N=r1, W=r1)
        else:
            r0, r1 = V(x0 - over + hs, (y0 + y1) / 2, zr), V(x1 + over - hs, (y0 + y1) / 2, zr)
            own = dict(S=r0, E=r1, N=r1, W=r0)
        for f in 'SENW':
            ridge(k, c(f, 0), own[f] - Z * 0.03, 0.8, (True, False), mat=rmat)
        if np.linalg.norm(r1 - r0) > 0.1:
            ridge(k, r0, r1, mat=rmat)
    return zr


def skirt(k, f, u0, u1, z, depth, pitch=0.32, mat='kawara', down=None):
    """壁に付く下屋（庇）。z は壁に当たる高さ。"""
    es = unit(-f.n + Z * pitch)
    S = depth * np.hypot(1, pitch)
    ze = z - depth * pitch
    A = f.P(u0, ze, depth)
    L = u1 - u0
    n = slope(k, A, f.eu, es, [(0, 0), (L, 0), (L, S), (0, S)], mat=mat, tag='tile' if mat.startswith('kawara') else 'tin')
    rafters(k, A, f.eu, es, L, S - 0.05, n)
    k.box('beam', A - n * 0.12, L, 0.09, 0.022, eu=f.eu, ev=n, en=np.cross(f.eu, n), ch=0.003)
    gutter(k, A, f.eu, L, f.n, down=down)
    for u in (0, L):
        s_ = 1 if u else -1
        a = A + f.eu * (u - 0.012 * s_) - n * 0.055
        k.beam('beam', a, a + es * (S - 0.01), 0.024, 0.15, up=n)
    if not mat.startswith('kawara'):
        battens(k, A, f.eu, es, [(0, 0), (L, 0), (L, S), (0, S)], mat)
    if mat.startswith('kawara'):
        for u in (0, L):
            s_ = 1 if u else -1
            for j in range(int(S / TILE_L)):
                p = A + f.eu * (u + (0.012 + EVEN[j % 2]) * s_) + es * j * TILE_L
                k.beam(
                    mat, p + n * 0.028, p + es * 0.262 + n * 0.010, 0.034, 0.12, up=n, ch=0.008 if k.bare > 50 else 0, tint=k.rng.random()
                )
        for i in range(2):
            f.box(mat, u0, z + 0.055 + i * 0.035, 0, L, 0.028, 0.12 - 0.04 * i, ch=0.006)
    f.box(mat if mat.startswith('kawara') else 'steel', u0, z + 0.10, 0, L, 0.05, 0.03)


def irimoya(k, x0, x1, y0, y1, zw, axis='x', pitch=0.5, over=0.8, wall='mortar_white', rmat='kawara', down=(), a=None, go=0.42):
    """入母屋。下は四方へ流れ、上は切妻。a は軒先から妻壁までの奥行き。"""
    k.roofed(x0, x1, y0, y1, zw - over * pitch)
    F = faces(k, x0 - over, x1 + over, y0 - over, y1 + over)
    half = ((x1 - x0) if axis == 'y' else (y1 - y0)) / 2
    ze = zw - over * pitch
    hs = half + over
    sl = np.hypot(1, pitch)
    zr = ze + hs * pitch
    a = round((a or over + 1.9) * sl / TILE_L) * TILE_L / sl
    Sa, S = a * sl, hs * sl
    long_ = ('E', 'W') if axis == 'y' else ('S', 'N')
    for f in 'SENW':
        f0 = F[f]
        es = unit(-f0.n + Z * pitch)
        A = f0.P(0, ze)
        L = f0.L
        n = slope(k, A, f0.eu, es, [(0, 0), (L, 0), (L - a, Sa), (a, Sa)], mat=rmat, width=L)
        rafters(k, A + f0.eu * over, f0.eu, es, L - 2 * over, (over + 0.02) * sl, n)
        k.box('beam', A - n * 0.13, L, 0.10, 0.022, eu=f0.eu, ev=n, en=np.cross(f0.eu, n), ch=0.003)
        gutter(k, A, f0.eu, L, f0.n, down=(L - 0.6, over - 0.03) if f in down else None)
        if f in long_:
            slope(k, A, f0.eu, es, [(a - go, Sa), (L - a + go, Sa), (L - a + go, S), (a - go, S)], mat=rmat, width=L)
            for u in (a - go, L - a + go):
                s_ = 1 if u > L / 2 else -1
                b = A + f0.eu * (u - 0.012 * s_) - n * 0.06
                k.beam('beam', b + es * Sa, b + es * (S - 0.01), 0.03, 0.24, up=n)
                ridge(
                    k,
                    A + f0.eu * (u - 0.26 * s_) + es * S * 0.985 + n * 0.03,
                    A + f0.eu * (u - 0.26 * s_) + es * (Sa + 0.1) + n * 0.03,
                    0.72,
                    (False, True),
                    mat=rmat,
                )
                for j in range(int((S - Sa) / TILE_L)):
                    q = A + f0.eu * (u + (0.012 + EVEN[j % 2]) * s_) + es * (Sa + j * TILE_L)
                    k.beam(
                        rmat,
                        q + n * 0.028,
                        q + es * 0.262 + n * 0.010,
                        0.034,
                        0.125,
                        up=n,
                        ch=0.008 if k.bare > 50 else 0,
                        tint=k.rng.random(),
                    )
        else:
            g = Face(k, A + f0.eu * a - f0.n * a - Z * ze, f0.eu, L - 2 * a)
            zb, w = ze + a * pitch, L - 2 * a
            k.poly(wall, [g.P(0, zb), g.P(w, zb), g.P(w / 2, zr)], g.eu, dens=30, tag='concrete', up=g.n)
            m = max(int(w / 0.42), 3)
            for i in range(1, m):
                u = w * i / m
                h = (zr - zb) * (1 - abs(2 * u / w - 1))
                g.box('beam', u - 0.03, zb, 0.0, 0.06, max(h - 0.05, 0.02), 0.035, ch=0, along=1)
            g.box('beam', 0.1, zb + 0.05, 0.01, w - 0.2, 0.14, 0.06, ch=0.004, along=0)
            k.lathe('gold', [(0, 0), (0.10, 0.0), (0.08, 0.03), (0, 0.045)], g.P(w / 2, zr - 0.42, 0.36), 6)
    P = lambda f, u, s: F[f].P(0, ze) + F[f].eu * u + unit(-F[f].n + Z * pitch) * s + Z * 0.02
    for f in 'SENW':
        ridge(k, P(f, 0, 0), P(f, a, Sa), 0.8, (True, False), mat=rmat)
    f = long_[0]
    L = F[f].L
    ridge(k, P(f, a - go, S), P(f, L - a + go, S), 1.35, mat=rmat)
    return zr


def span(poly, u):
    """凸多角形 poly の、横位置 u での縦の範囲。"""
    P = np.asarray(poly, float)
    q = []
    for a, b in zip(P, np.roll(P, -1, 0)):
        if min(a[0], b[0]) <= u <= max(a[0], b[0]) and abs(b[0] - a[0]) > 1e-6:
            q.append(a[1] + (b[1] - a[1]) * (u - a[0]) / (b[0] - a[0]))
    return (min(q), max(q)) if len(q) > 1 else (0.0, 0.0)


def battens(k, A, eu, es, poly, mat, step=0.44):
    """瓦棒（金属板の継ぎ目を覆う細い桟）。"""
    n = np.cross(eu, es)
    L = max(p[0] for p in poly)
    m = max(int(round(L / step)), 1)
    for i in range(m + 1):
        u = min(max(L * i / m, 0.02), L - 0.02)
        a, b = span(poly, u)
        if b - a > 0.15:
            k.beam(
                mat, A + eu * u + es * (a - 0.012) + n * 0.058, A + eu * u + es * (b - 0.01) + n * 0.058, 0.036, 0.034, up=n, ch=0, tint=0.5
            )


def roof_tin(
    k,
    x0,
    x1,
    y0,
    y1,
    zw,
    kind='gable',
    axis='y',
    pitch=0.30,
    over=0.50,
    gover=0.30,
    wall='mortar_white',
    down=(),
    wdens=44,
    rmat='tin_blue',
):
    """瓦棒葺きの金属屋根。kind='shed' は片流れ（axis は水が流れる向きの面の名前）。"""
    k.roofed(x0, x1, y0, y1, zw - over * pitch)
    F = faces(k, x0 - over, x1 + over, y0 - over, y1 + over)
    G = faces(k, x0, x1, y0, y1)
    sl = np.hypot(1, pitch)
    if kind == 'shed':
        f0 = F[axis]
        w = f0.L - 2 * (over - gover)
        D = (x1 - x0) if axis in 'EW' else (y1 - y0)
        S = (D + 2 * over) * sl
        ze = zw - over * pitch
        A = f0.P(over - gover, ze)
        es = unit(-f0.n + Z * pitch)
        poly = [(0, 0), (w, 0), (w, S), (0, S)]
        n = slope(k, A, f0.eu, es, poly, mat=rmat, tag='tin')
        battens(k, A, f0.eu, es, poly, rmat)
        rafters(k, A, f0.eu, es, w, S - 0.06, n)
        gutter(k, A, f0.eu, w, f0.n, down=(w - 0.4, over - 0.03) if axis in down else None)
        zt = zw + D * pitch
        g = G[axis]
        for f, gg in G.items():
            if f == axis:
                continue
            if abs(gg.n @ g.n) > 0.9:
                gg.quad(wall, 0, zw, 0, gg.L, zt - zw, dens=wdens, tag='concrete')
            else:
                s = 1 if gg.eu @ g.n < 0 else 0
                k.poly(wall, [gg.P(0, zw), gg.P(gg.L, zw), gg.P(gg.L if s else 0, zt)], gg.eu, dens=wdens, tag='concrete', up=gg.n)
        for u in (0, w):
            a = A + f0.eu * u - n * 0.05
            k.beam(rmat, a, a + es * S, 0.03, 0.15, up=n, tint=0.4)
        for q in (0, S):
            a = A + es * q - n * 0.05
            k.beam(rmat, a, a + f0.eu * w, 0.03, 0.13, up=n, tint=0.4)
        return zt
    half = ((x1 - x0) if axis == 'y' else (y1 - y0)) / 2
    ze = zw - over * pitch
    hs = half + over
    S = hs * sl
    zr = ze + hs * pitch
    long_ = ('E', 'W') if axis == 'y' else ('S', 'N')
    for f in long_ if kind == 'gable' else 'SENW':
        f0 = F[f]
        ex = over - gover if kind == 'gable' else 0
        A = f0.P(ex, ze)
        L = f0.L - 2 * ex
        es = unit(-f0.n + Z * pitch)
        poly = (
            [(0, 0), (L, 0), (L, S), (0, S)]
            if kind == 'gable'
            else [(0, 0), (L, 0), (L - hs, S), (hs, S)]
            if f in long_ and L > 2 * hs + 0.02
            else [(0, 0), (L, 0), (hs, S)]
        )
        n = slope(k, A, f0.eu, es, poly, mat=rmat, tag='tin')
        battens(k, A, f0.eu, es, poly, rmat)
        m = over if kind != 'gable' else 0
        rafters(k, A + f0.eu * m, f0.eu, es, L - 2 * m, (over + 0.02) * sl, n)
        k.beam(rmat, A - n * 0.05, A - n * 0.05 + f0.eu * L, 0.025, 0.12, up=n, tint=0.4)
        gutter(k, A, f0.eu, L, f0.n, down=(L - 0.5, over - 0.03) if f in down else None)
        if kind == 'gable':
            for u in (0, L):
                a = A + f0.eu * u - n * 0.05
                k.beam(rmat, a, a + es * S, 0.03, 0.15, up=n, tint=0.4)
    mid = (y0 + y1) / 2 if axis == 'x' else (x0 + x1) / 2
    e = gover if kind == 'gable' else over - hs
    P = (lambda t: V(mid, t, zr + 0.07)) if axis == 'y' else (lambda t: V(t, mid, zr + 0.07))
    lo, hi = (y0, y1) if axis == 'y' else (x0, x1)
    k.beam(rmat, P(lo - e), P(hi + e), 0.17, 0.07, ch=0.012, tint=0.45)
    k.collide(box_tris(P(lo - e) - (0.085, 0.085, 0.1), P(hi + e) + (0.085, 0.085, 0.035)), 'tin')
    if kind == 'gable':
        for f in ('S', 'N') if axis == 'y' else ('E', 'W'):
            g = G[f]
            k.poly(wall, [g.P(0, zw), g.P(g.L, zw), g.P(g.L / 2, zw + half * pitch)], g.eu, dens=wdens, tag='concrete', up=g.n)
    else:
        for f in 'SENW':
            f0 = F[f]
            r = V(mid, lo - over + hs, zr) if axis == 'y' else V(lo - over + hs, mid, zr)
            r2 = V(mid, hi + over - hs, zr) if axis == 'y' else V(hi + over - hs, mid, zr)
            own = dict(S=r, E=r, N=r2, W=r2) if axis == 'y' else dict(S=r, E=r2, N=r2, W=r)
            k.beam(rmat, f0.P(0, ze) + Z * 0.06, own[f] + Z * 0.06, 0.14, 0.06, ch=0.01, tint=0.45)
    return zr


def roof_flat(k, x0, x1, y0, y1, z, par=0.75, t=0.14, mat='rc', floor='rc_dark', dens=40):
    """陸屋根と立ち上がり（パラペット）。"""
    k.roofed(x0, x1, y0, y1, z - 0.1)
    k.quad(floor, (x0, y0, z), X, Y, x1 - x0, y1 - y0, tag='concrete', dens=dens, tint=0.5)
    F = faces(k, x0, x1, y0, y1)
    for f, g in F.items():
        g.quad(mat, 0, z, 0, g.L, par, dens=dens, tint=0.5, uvo=(g.o @ g.eu, z))
        k.quad(mat, g.P(g.L - t, z, -t), -g.eu, Z, g.L - 2 * t, par, dens=dens, tint=0.5)
        k.box('concrete_dirty', g.P(0, z + par, -t - 0.02), g.L, t + 0.05, 0.05, eu=g.eu, ev=g.n, en=Z, ch=0.01, dens=dens, wear=0.6)
        k.collide(box_tris(g.P(0, z, -t - 0.02), g.P(g.L, z + par + 0.05, 0.03)), 'concrete')


def corrugated(k, A, eu, es, L, S, mat='tin', pitch=0.076, amp=0.0095, tag='tin', dens=40):
    """波板。"""
    waves(k, mat, np.asarray(A, float), np.asarray(eu, float), unit(es), L, S, int(L / pitch * 8), pitch, amp, tag, dens)


@part
def waves(k, mat, A, eu, es, L, S, m, pitch, amp, tag, dens):
    """波板の形。m は横の分け方。形は V、焼き込みは平らな代理の面で行う。"""
    n = np.cross(eu, es)
    u = np.linspace(0, L, m + 1)
    ph = 2 * np.pi * u / pitch
    h = amp * np.sin(ph)
    sl = amp * 2 * np.pi / pitch * np.cos(ph)
    N = unit(n[None] - eu[None] * sl[:, None])
    cid = k.chart(L, S, dens)
    P = np.concatenate([A + np.outer(u, eu) + np.outer(h, n) + es * s for s in (0, S)])
    C = np.concatenate([np.stack([np.full(m + 1, cid), u, np.full(m + 1, s)], 1) for s in (0, S)])
    U = np.concatenate([np.stack([u, np.full(m + 1, s)], 1) for s in (0, S)])
    T = grid_tris(1, m)
    k.add(mat, 'L', P, np.tile(N, (2, 1)), U, C, T, 0.5)
    k.add(mat, 'V', P - n * 0.002, -np.tile(N, (2, 1)), U, None, T[:, ::-1], 0.5, 0.6)
    c = [A, A + eu * L, A + eu * L + es * S, A + es * S]
    k.collide([c[0], c[1], c[2], c[0], c[2], c[3]], tag)


# ------------------------------------------------------------------ 開口部
def pane(k, f, u, z, w, h, tag, d=0.0, m=0.01):
    """開口をふさぐ当たり判定。壁の面にそろえ、すき間が残らないよう、ごくわずかに広げる。"""
    P = lambda a, b: f.P(a, b, d)
    a, b, lo, hi = u - m, u + w + m, z - m, z + h + m
    k.collide([P(a, lo), P(b, lo), P(b, hi), P(a, lo), P(b, hi), P(a, hi)], tag)


def window(k, f, u, z, w, h, kind='sash', frame='alu', hood=False, d=0.10):
    """サッシ。壁には同じ大きさの穴があいている前提。"""
    t = k.rng.random()
    q = dict(tint=0.25 if frame == 'alu' else None)
    low = z < k.bare
    c3 = 0.003 if low else 0
    # 横の枠は、縦の枠より少し引っ込める。面がそろうと、重なる角がちらつく
    for a in ((u, z, 0.035, h, 0.018), (u + w - 0.035, z, 0.035, h, 0.018), (u, z, w, 0.035, 0.015), (u, z + h - 0.035, w, 0.035, 0.015)):
        f.box(frame, a[0], a[1], -d, a[2], a[3], d + a[4], ch=c3, **q)
    f.box(frame, u - 0.03, z - 0.028, -0.01, w + 0.06, 0.028, 0.085, ch=c3, tag='metal' if frame == 'alu' else 'wood', **q)
    n = 2 if w < 2.4 else 4
    pw = (w - 0.07) / n + 0.012
    for i in range(n):
        dd = -0.045 if i % 2 == 0 else -0.080
        x = u + 0.035 + i * (w - 0.07) / n - (0.006 if i else 0)
        for a in (
            (x, z + 0.035, 0.032, h - 0.07, 0.026),
            (x + pw - 0.032, z + 0.035, 0.032, h - 0.07, 0.026),
            (x, z + 0.035, pw, 0.045, 0.023),
            (x, z + h - 0.075, pw, 0.038, 0.023),
        ):
            f.box(frame, a[0], a[1], dd, a[2], a[3], a[4], ch=c3, **q)
        if kind != 'shoji':
            f.quad(
                'frost' if kind in ('frost', 'koshi', 'slit') else 'glass',
                x + 0.03,
                z + 0.07,
                dd + 0.013,
                pw - 0.06,
                h - 0.14,
                dens=0,
                tint=t,
            )
    if kind == 'shoji':
        # 縁側に面した障子は、猫が破れる。紙は枠のすぐ裏に張る
        f.quad('shoji', u, z, -0.084, w, h, dens=16)
        k.gadget('shoji', f.P(u + w / 2, z, 0), f.n, w, h, 0.12)
        m = int(w / 0.24)
        for i in range(1, m):
            f.box('hinoki', u + w * i / m - 0.005, z, -0.082, 0.010, h, 0.012, ch=0.001, ao=0.7)
        for j in range(1, int(h / 0.28)):
            f.box('hinoki', u, z + h * j / int(h / 0.28), -0.082, w, 0.010, 0.012, ch=0.001, ao=0.7)
    elif kind in ('sash', 'big'):
        f.quad('curtain', u, z, -0.20, w, h, dens=16, tint=t)
    else:
        f.quad('room', u, z, -0.20, w, h, dens=0)
    f.quad('room', u, z, -0.21, w, h, dens=0)
    D = d - 0.20  # 枠の奥の、壁の厚み
    for p, a, b, s, t in (
        (f.P(u, z, -d), -f.n, Z, -D, h),
        (f.P(u + w, z, -0.20), f.n, Z, -D, h),
        (f.P(u, z, -0.20), f.n, f.eu, -D, w),
        (f.P(u, z + h, -d), -f.n, f.eu, -D, w),
    ):
        k.quad('curtain' if kind in ('sash', 'big') else 'room', p, a, b, s, t, dens=0, ao=0.45, tint=t)
    pane(k, f, u, z, w, h, 'glass')
    if kind == 'koshi':
        m = max(int(w / (0.075 if low else 0.11)), 2)
        for i in range(m + 1):
            f.box('planks_dark', u + (w - 0.022) * i / m, z - 0.02, 0.03, 0.022, h + 0.04, 0.028, ch=0.002 if low else 0)
        for zz in (z + 0.08, z + h - 0.11):
            f.box('planks_dark', u - 0.03, zz, 0.012, w + 0.06, 0.035, 0.02, ch=0.002)
    if kind == 'slit':
        for i in range(int(h / 0.09)):
            p = f.P(u + 0.03, z + 0.05 + i * 0.09, -0.02)
            k.box('frost', p, w - 0.06, 0.085, 0.005, eu=f.eu, ev=unit(Z - f.n * 0.7), ch=0.001)
    if hood:
        es = unit(-f.n + Z * 0.25)
        corr = f.P(u - 0.18, z + h + 0.06, 0.42)
        corrugated(k, corr, f.eu, es, w + 0.36, 0.43)
        [f.box('steel', u - 0.15 + (w + 0.27) * i, z + h + 0.02, 0, 0.02, 0.10, 0.34, ch=0.002) for i in (0, 1)]


def chime(k, f, u, z):
    """玄関の横の呼び鈴。"""
    with k.aside():
        f.box('plastic', u - 0.045, z, 0, 0.09, 0.14, 0.024, ch=0.006, tint=0.55)
        f.box('black', u - 0.028, z + 0.088, 0.0242, 0.056, 0.03, 0.002, ch=0)
        k.tube('paint_white', [f.P(u, z + 0.045, 0.022), f.P(u, z + 0.045, 0.031)], 0.0145, 16, tint=0.6)
    k.gadget('chime', f.P(u, z, 0.024), f.n, 0.09, 0.14, 0.06)


def door(k, f, u, z, w, h):
    """格子の引き戸の玄関。"""
    for a in (
        (u - 0.06, z, 0.09, h + 0.06, 0.15),
        (u + w - 0.03, z, 0.09, h + 0.06, 0.15),
        (u - 0.063, z + h - 0.03, w + 0.126, 0.10, 0.153),
    ):
        f.box('beam', a[0], a[1], -0.12, a[2], a[3], a[4])
    for i in range(2):
        dd = -0.05 if i == 0 else -0.09
        x = u + 0.03 + i * (w - 0.06) / 2
        pw = (w - 0.06) / 2 + 0.02 * (1 - i)
        for a in (
            (x, z, 0.06, h - 0.03, 0.03),
            (x + pw - 0.06, z, 0.06, h - 0.03, 0.03),
            (x, z, pw, 0.30, 0.026),
            (x, z + h - 0.11, pw, 0.08, 0.026),
            (x, z + 0.95, pw, 0.05, 0.026),
        ):  # 横の桟は、縦の框より少し引っ込める。面がそろうと、重なる角がちらつく
            f.box('hinoki_dark', a[0], a[1], dd, a[2], a[3], a[4], ch=0.003)
        f.quad('frost', x + 0.05, z + 0.3, dd + 0.010, pw - 0.1, h - 0.4, dens=0)
        m = int((pw - 0.12) / 0.052)
        for j in range(1, m):
            f.box('hinoki_dark', x + 0.06 + (pw - 0.12) * j / m - 0.008, z + 0.3, dd + 0.012, 0.016, h - 0.41, 0.016, ch=0.002)
    f.quad('room', u, z, -0.13, w, h, dens=0)
    pane(k, f, u, z, w, h, 'wood')
    f.box('concrete', u - 0.25, 0.006, 0, w + 0.5, z, 0.75, dens=44, tag='concrete', ch=0.01)  # 踏み石。まわりの地面と同じ高さにしない


def meter(k, f, u, z):
    k.gadget('meter', f.P(u + 0.095, z, 0.09), f.n, 0.2, 0.3, 0.1)
    f.box('plastic', u, z, 0, 0.19, 0.30, 0.09, ch=0.012, tint=0.5)
    c = f.P(u + 0.095, z + 0.19, 0.09)
    k.tube('plastic', [c, c + f.n * 0.05], 0.078, 18, tint=0.7)
    k.tube('glass', [c + f.n * 0.05, c + f.n * 0.075], np.array([0.072, 0.045]), 18)
    f.box('plastic', u + 0.02, z - 1.0, 0.01, 0.032, 1.0, 0.032, tint=0.5, ch=0.008)


def gasmeter(k, f, u, z):
    k.gadget('gasmeter', f.P(u + 0.12, z, 0.21), f.n, 0.24, 0.4, 0.2)
    f.box('plastic', u, z, 0.05, 0.24, 0.26, 0.16, ch=0.03, tint=0.6)
    f.box('black', u + 0.05, z + 0.15, 0.21, 0.14, 0.05, 0.004)
    k.tube(
        'steel',
        [f.P(u + 0.05, z + 0.26, 0.12), f.P(u + 0.05, z + 0.40, 0.12), f.P(u + 0.05, z + 0.40, 0.03), f.P(u + 0.05, 2.2, 0.03)],
        0.014,
        8,
    )
    k.tube(
        'steel',
        [f.P(u + 0.19, z + 0.26, 0.12), f.P(u + 0.19, z + 0.36, 0.12), f.P(u + 0.30, z + 0.36, 0.06), f.P(u + 0.30, 0, 0.06)],
        0.014,
        8,
    )


def pipes(k, f, u, z1):
    """室外機の配管カバーと壁の細い管。"""
    f.box('plastic', u, 0.55, 0, 0.075, z1 - 0.55, 0.06, ch=0.012, tint=0.45)
    f.box('plastic', u - 0.012, z1 - 0.02, 0, 0.10, 0.12, 0.09, ch=0.02, tint=0.45)
    k.tube('plastic', [f.P(u + 0.02, 0.58, 0.05), f.P(u + 0.0, 0.42, 0.16), f.P(u - 0.10, 0.36, 0.22)], 0.028, 8, tint=0.45)


def lpg(k, c, n, side):
    """プロパンの 50kg ボンベ 2 本。"""
    c = np.asarray(c, float)
    k.cbox('concrete', c + V(0, 0, 0), (0.95, 0.45, 0.08), yaw=np.arctan2(side[1], side[0]), dens=40, tag='concrete')
    for s in (-1, 1):
        k.lathe(
            'steelgrey',
            [(0, 0.10), (0.17, 0.10), (0.185, 0.14), (0.185, 1.08), (0.165, 1.16), (0.10, 1.22), (0.05, 1.235)],
            c + side * 0.23 * s,
            24,
            tint=0.3 + 0.3 * s,
        )
        k.lathe('steelgrey', [(0.09, 1.22), (0.095, 1.38), (0.085, 1.38), (0.08, 1.22)], c + side * 0.23 * s, 16, tint=0.4)
        k.tube('brass', [c + side * 0.23 * s + Z * 1.22, c + side * 0.23 * s + Z * 1.32], 0.02, 8)
        k.tube('rubber', [c + side * 0.23 * s + Z * 1.3, c + side * 0.23 * s + Z * 1.42 - n * 0.05, c + Z * 1.5 - n * 0.17], 0.009, 6)
        w = c + side * 0.23 * s
        k.collide(box_tris(w - V(0.17, 0.17, 0), w + V(0.17, 0.17, 1.36)), 'metal')
    k.box('plastic', c + Z * 1.42 - n * 0.2 - side * 0.08, 0.16, 0.12, 0.10, eu=side, ev=Z, en=np.cross(side, Z), ch=0.02, tint=0.4)


def box_tris(a, b):
    a, b = np.asarray(a, float), np.asarray(b, float)
    P = np.array([[(a, b)[i & 1][0], (a, b)[i >> 1 & 1][1], (a, b)[i >> 2 & 1][2]] for i in range(8)])
    return P[BOX_FACES]


# ------------------------------------------------------------------ 塀・電柱・側溝
def blockwall(k, a, b, h=1.6, t=0.12, sukashi=True, cap=True, doors=()):
    """コンクリートブロック塀。目地は材質側の凹凸で出す。"""
    a, b = V(*a, 0), V(*b, 0)
    L = np.linalg.norm(b - a)
    e = unit(b - a)
    n = np.cross(e, Z)
    o = a + n * t / 2
    row = 0.2
    holes = []
    if sukashi:
        r = (round(h / row) - 2) * row
        for i in range(3, int(L / 0.4) - 1, 4):
            holes.append((i * 0.4 + 0.005, i * 0.4 + 0.395, r + 0.005, r + 0.195))
    holes = [q for q in holes if not any(q[1] > d[0] - 0.1 and q[0] < d[1] + 0.1 for d in doors)] + [(d[0], d[1], 0, d[2]) for d in doors]
    cut = {d[0] for d in doors}
    k.quad('cblock', o, e, Z, L, h, holes=holes, uvo=(0, 0), tint=0.5)
    k.quad('cblock', o + e * L - n * t, -e, Z, L, h, holes=[(L - q[1], L - q[0], q[2], q[3]) for q in holes], uvo=(0.2, 0), tint=0.5)
    for p, d in ((o + e * L, -n), (o - n * t, n)):
        k.quad('cblock', p, d, Z, t, h, uvo=(0, 0), tint=0.5)
    for u0, u1, z0, z1 in holes:
        P = lambda u, z, d=0.0: o + e * u + Z * z - n * d
        w, hh = u1 - u0, z1 - z0
        for p, x, y, sx, sy in ((P(u0, z0), e, -n, w, t), (P(u1, z1), -e, -n, w, t), (P(u1, z0), Z, -n, hh, t), (P(u0, z1), -Z, -n, hh, t)):
            k.quad('concrete_dirty', p, x, y, sx, sy, dens=0, ao=0.7)
        if u0 in cut:
            continue
        c = P((u0 + u1) / 2, (z0 + z1) / 2, t / 2)
        for sx in (-1, 1):
            k.beam('concrete_dirty', c + e * w / 2 * sx, c + Z * hh / 2, 0.025, t * 0.8, up=n, ch=0.003)
            k.beam('concrete_dirty', c + e * w / 2 * sx, c - Z * hh / 2, 0.025, t * 0.8, up=n, ch=0.003)
    if cap:
        m = max(int(round(L / 0.6)), 1)
        for i in range(m):
            k.box(
                'concrete_dirty',
                a + e * (L * i / m + 0.002) + n * (t / 2 + 0.015) + Z * h,
                L / m - 0.004,
                t + 0.03,
                0.055,
                eu=e,
                ev=-n,
                en=Z,
                ch=0.012,
                dens=44,
                wear=0.6,
            )
    hi = h + (0.055 if cap else 0)
    w = n * (t / 2 + 0.015)
    u = 0.0
    S = []
    for d0, d1, dh in [*sorted(doors), (L, L, 0)]:
        S += [(u, d0, 0, hi)] + ([(d0, d1, dh, hi)] if d1 > d0 else [])
        u = d1
    for u0, u1, z0, z1 in S:
        c = [a + e * u0 + w, a + e * u1 + w, a + e * u1 - w, a + e * u0 - w]
        lo, up = Z * z0, Z * z1
        T = prism_tris(c, lo, up)
        if z0:
            T += [c[0] + lo, c[2] + lo, c[1] + lo, c[0] + lo, c[3] + lo, c[2] + lo]
        k.collide(T, 'concrete')


def woodfence(k, a, b, h=1.7, mat='planks_grey', gap=0.012):
    a, b = V(*a, 0), V(*b, 0)
    L = np.linalg.norm(b - a)
    e = unit(b - a)
    n = np.cross(e, Z)
    m = int(L / 0.135)
    for i in range(m):
        w = L / m
        k.box(
            mat,
            a + e * (w * i + gap / 2) + Z * (0.05 + 0.01 * k.rng.random()),
            w - gap,
            h - 0.05 + 0.012 * k.rng.random(),
            0.016,
            eu=e,
            ev=Z,
            en=n,
            ch=0.002,
            along=1,
        )
    for z in (0.35, h - 0.3):
        k.box('beam', a - n * 0.05 + Z * z, L, 0.06, 0.045, eu=e, ev=Z, en=n)
    for i in range(int(L / 1.8) + 1):
        p = a + e * min(1.8 * i, L - 0.09) - n * 0.10
        k.box('beam', p, 0.09, h + 0.04, 0.09, eu=e, ev=Z, en=n, along=1)
    k.box('beam', a + n * 0.05 + Z * h, L, 0.13, 0.028, eu=e, ev=-n, en=Z, tag=None)
    c = [a + n * 0.05, b + n * 0.05, b - n * 0.08, a - n * 0.08]
    k.collide(prism_tris(c, 0, Z * (h + 0.028)), 'wood')


def pole(k, x, y, h=8.6, trans=True, yaw=0.0):
    c = V(x, y, 0)
    k.tube('concrete_pole', [c - Z * 0.1, c + Z * h], np.array([0.165, 0.105]), 24, tint=0.5)
    e = V(np.cos(yaw), np.sin(yaw), 0)
    for i in range(int((h - 2.2) / 0.45)):
        s = 1 if i % 2 else -1
        p = c + Z * (1.9 + 0.45 * i)
        r = 0.165 - 0.06 * p[2] / h
        f = V(-np.sin(yaw), np.cos(yaw), 0) * s
        k.tube('steel', [p + f * r, p + f * (r + 0.14), p + f * (r + 0.14) + Z * 0.03], 0.008, 6)
    for z, w in ((h - 0.35, 1.5), (h - 1.05, 1.2)):
        k.beam('steel', c + e * w / 2 + Z * z, c - e * w / 2 + Z * z, 0.07, 0.07)
        n = V(-e[1], e[0], 0)
        for s in (-0.46, 0, 0.46):
            p = c + e * w * s + Z * (z + 0.035)
            k.lathe(
                'insul',
                [(0.012, 0), (0.045, 0.02), (0.045, 0.05), (0.025, 0.06), (0.04, 0.08), (0.04, 0.10), (0.02, 0.12), (0, 0.125)],
                p,
                12,
            )
    for z in (h - 2.6, 2.4):
        k.tube('steel', [c + Z * z, c + Z * (z + 0.05)], 0.165 - 0.06 * z / h + 0.008, 24, caps=False)
    if trans:
        for s in (-1, 1):
            p = c + e * 0.36 * s + Z * (h - 2.5)
            k.lathe('steelgrey', [(0, 0), (0.21, 0), (0.22, 0.03), (0.22, 0.62), (0.20, 0.68), (0.05, 0.70), (0, 0.70)], p, 28, tint=0.6)
            k.lathe('insul', [(0.03, 0.70), (0.04, 0.74), (0.02, 0.80), (0, 0.81)], p + e * 0.08, 10)
            [
                k.beam(
                    'steelgrey',
                    p + V(np.cos(a), np.sin(a), 0) * 0.22 + Z * 0.1,
                    p + V(np.cos(a), np.sin(a), 0) * 0.22 + Z * 0.55,
                    0.012,
                    0.05,
                    up=V(np.cos(a), np.sin(a), 0),
                    tint=0.6,
                )
                for a in np.linspace(0, 6.28, 14, endpoint=False)
            ]
        k.beam('steel', c - e * 0.62 + Z * (h - 2.54), c + e * 0.62 + Z * (h - 2.54), 0.08, 0.06)
    th = np.linspace(0, 2 * np.pi, 9)
    r = 0.15
    T = []
    for a, b in zip(th, th[1:]):
        p, q = c + V(np.cos(a), np.sin(a), 0) * r, c + V(np.cos(b), np.sin(b), 0) * r
        T += [p, q, q + Z * h, p, q + Z * h, p + Z * h, c + Z * h, p + Z * h, q + Z * h]
    k.collide(T, 'concrete')
    k.box('sign', c + V(-0.065, -0.168, 1.5), 0.13, 0.42, 0.004, eu=X, ev=Z, ch=0.001)


def drain(k, x, y0, y1, w=0.30):
    """側溝とコンクリートのふた。"""
    k.quad('black', (x - w / 2, y0, -0.05), X, Y, w, y1 - y0, dens=0)
    n = int((y1 - y0) / 0.5)
    for i in range(n):
        y = y0 + i * 0.5
        if i % 13 == 6:
            for j in range(11):
                k.box('steel', (x - w / 2 + 0.012 + j * 0.0265, y + 0.006, -0.045), 0.006, 0.488, 0.045, ch=0.001, wear=0.7)
            for j in (0, 1):
                k.box('steel', (x - w / 2 + 0.004, y + 0.006 + j * 0.482, -0.045), w - 0.008, 0.006, 0.044, ch=0.001)
        else:
            k.box(
                'concrete_dirty',
                (x - w / 2 + 0.003, y + 0.004 + k.rng.uniform(-0.001, 0.001), -0.06 + k.rng.uniform(-0.002, 0.001)),
                w - 0.006,
                0.492,
                0.06,
                ch=0.007,
                dens=44,
                wear=0.5,
            )
            for s in (0, 1):
                k.box('black', (x - 0.035, y + (0.007 if s == 0 else 0.467), -0.027), 0.07, 0.026, 0.0315, ch=0.001)
    k.collide(
        [(x - w / 2, y0, 0), (x + w / 2, y0, 0), (x + w / 2, y1, 0), (x - w / 2, y0, 0), (x + w / 2, y1, 0), (x - w / 2, y1, 0)], 'concrete'
    )  # ふたの上を歩ける


def manhole(k, x, y, r=0.31):
    c = V(x, y, 0.007)  # 道や、道の継ぎはぎ（0.003）と同じ高さにすると、ちらつく
    k.lathe('iron', [(r + 0.035, 0.0005), (r + 0.03, 0.004), (r + 0.006, 0.004), (r + 0.004, -0.004)], c, 48)
    k.lathe('iron', [(r, -0.004), (r - 0.004, 0.003), (r - 0.03, 0.003), (r - 0.034, 0.0), (0, 0.0)], c, 48)
    for i, q in enumerate((0.055, 0.115, 0.175, 0.235)):
        m = 6 * (i + 1)
        for j in range(m):
            a = 2 * np.pi * (j + 0.5 * (i % 2)) / m
            k.cbox('iron', c + V(np.cos(a), np.sin(a), 0) * q - Z * 0.002, (0.030, 0.036, 0.006), yaw=a, ch=0.002)


def pots(k, x, y, names, spread=0.32, yaw=None, z=0.0):
    """鉢植えの寄せ集め。"""
    for i, n in enumerate(names):
        k.prop(
            n,
            x + k.rng.uniform(-0.03, 0.03),
            y + i * spread + k.rng.uniform(-0.04, 0.04),
            z,
            k.rng.uniform(0, 6.28) if yaw is None else yaw,
            k.rng.uniform(0.85, 1.1),
        )
