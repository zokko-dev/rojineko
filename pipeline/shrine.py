"""路地の北の「三毛神社」。石段を上がった一段高い境内（z = 1.35）に、鳥居・参道・狛猫・手水舎・拝殿・社務所・木立。"""

import numpy as np
from kit import X, Y, Z, V, grid_tris, unit
from parts import *
from fittings import *
from homes import verge

H0, CX = 1.35, 1.0  # 境内の高さ、参道の中心
B = dict(x0=-13.2, x1=17.2, y0=26.5, y1=49.3)


class Curved:
    """反りのある銅板屋根。軒から棟へ急になり、隅が少し持ち上がる。"""

    def __init__(s, k, x0, x1, y0, y1, ze, rise, a, go=0.5, lift=0.30, mat='dohan'):
        s.k, s.x0, s.x1, s.y0, s.y1, s.ze, s.rise, s.a, s.go, s.lift, s.mat = k, x0, x1, y0, y1, ze, rise, a, go, lift, mat
        s.H = (y1 - y0) / 2
        s.zr = ze + rise
        s.h1 = min(1.9, s.H)

    def z(s, h, d):
        """h は軒からの奥行き、d は隅からの距離。"""
        t = np.clip(h / s.H, -0.6, 1)
        return (
            s.ze
            + s.rise * (0.56 * t + 0.44 * np.sign(t) * np.abs(t) ** 2.1)
            + s.lift * np.clip(1 - d / 2.8, 0, 1) ** 2.2 * np.clip(1 - np.clip(t, 0, 1), 0, 1) ** 1.5
        )

    def side(s, f):
        return dict(
            S=(V(s.x0, s.y0, 0), X, s.x1 - s.x0),
            N=(V(s.x1, s.y1, 0), -X, s.x1 - s.x0),
            E=(V(s.x1, s.y0, 0), Y, s.y1 - s.y0),
            W=(V(s.x0, s.y1, 0), -Y, s.y1 - s.y0),
        )[f]

    def at(s, f, u, h):
        o, e, L = s.side(f)
        n = np.cross(e, Z)
        d = np.minimum(np.minimum(u, L - u), 9.0)
        return (
            o
            + np.multiply.outer(u, e)
            - np.multiply.outer(h, n)
            + np.multiply.outer(s.z(h, np.maximum(d, 0) if np.ndim(d) else max(d, 0)), Z)
        )

    def sheet(s, f, h0, h1, u0, u1, nu=22, nh=8, tag='tin', thick=0.13, soffit=True):
        """u0(h), u1(h) は横の範囲。"""
        k = s.k
        h = np.linspace(h0, h1, nh + 1)
        q = np.linspace(0, 1, nu + 1)
        q = 0.5 - 0.5 * np.cos(np.pi * q) * (0.55 + 0.45 * np.abs(np.cos(np.pi * q))) if nu > 8 else q
        q[0], q[-1] = 0, 1
        hh = np.repeat(h[:, None], nu + 1, 1)
        a, b = u0(h)[:, None], u1(h)[:, None]
        uu = a + (b - a) * q[None]
        P = s.at(f, uu.ravel(), hh.ravel()).reshape(nh + 1, nu + 1, 3)
        du, dh = np.gradient(P, axis=1), np.gradient(P, axis=0)
        N = unit(np.cross(du, dh))
        arc = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(P[:, nu // 2], axis=0), axis=1))])
        vv = np.repeat(arc[:, None], nu + 1, 1)
        lo = uu.min()
        cid = k.chart(uu.max() - lo, arc[-1], 34)
        T = grid_tris(nh, nu)
        k.add(
            s.mat,
            'L',
            P.reshape(-1, 3),
            N.reshape(-1, 3),
            np.stack([uu.ravel(), vv.ravel() + h0], 1),
            np.stack([np.full(uu.size, cid), uu.ravel() - lo, vv.ravel()], 1),
            T,
            0.5,
        )
        ci, cj = np.linspace(0, nh, max(nh // 2, 1) + 1).astype(int), np.linspace(0, nu, max(nu // 3, 2) + 1).astype(int)
        C = P[np.ix_(ci, cj)]
        mi, mj = len(ci), len(cj)
        k.collide(
            [
                C[x, y]
                for r in range(mi - 1)
                for c in range(mj - 1)
                for x, y in ((r, c), (r, c + 1), (r + 1, c + 1), (r, c), (r + 1, c + 1), (r + 1, c))
            ],
            tag,
        )
        if soffit:
            D = P - Z * thick
            cid = k.chart(uu.max() - lo, arc[-1], 14)
            k.add(
                'planks_brown',
                'L',
                D.reshape(-1, 3),
                -N.reshape(-1, 3),
                np.stack([vv.ravel(), uu.ravel()], 1),
                np.stack([np.full(uu.size, cid), uu.ravel() - lo, vv.ravel()], 1),
                T[:, ::-1],
                0.5,
            )
        if h0 <= 0:  # 軒先の厚み
            E = np.concatenate([P[0] - Z * thick, P[0]])
            o, e, L = s.side(f)
            n = np.cross(e, Z)
            k.add(
                s.mat,
                'V',
                E,
                n,
                np.concatenate([np.stack([uu[0], 0 * uu[0]], 1), np.stack([uu[0], 0 * uu[0] + thick], 1)]),
                None,
                grid_tris(1, nu),
                0.5,
            )
            [k.beam('planks_dark', P[0][q] - Z * (thick + 0.03), P[0][q + 1] - Z * (thick + 0.03), 0.05, 0.07, ch=0) for q in range(nu)]
        return P

    def ridge(s, P, w=0.20, h=0.17, mat=None):
        for a, b in zip(P[:-1], P[1:]):
            s.k.beam(mat or s.mat, a + Z * h * 0.4, b + (b - a) * 0.02 + Z * h * 0.4, w, h, ch=0.012, tint=0.5)

    def build(s, wall):
        k, a, H = s.k, s.a, s.H
        k.roofed(s.x0, s.x1, s.y0, s.y1, s.ze)
        L, W = s.x1 - s.x0, s.y1 - s.y0
        for f, l in (('S', L), ('N', L), ('E', W), ('W', W)):
            s.sheet(f, 0, a, lambda h: h, lambda h, l=l: l - h, 26 if l == L else 18, 6)
            h = np.linspace(0, a, 7)
            s.ridge(s.at(f, h, h) + Z * 0.02)
            c = s.at(f, 0.0, 0.0)
            k.collide(box_tris(c - (0.1, 0.1, 0), c + (0.1, 0.1, 0.14)), 'tin')
        for f in 'SN':
            s.sheet(f, a, H, lambda h: 0 * h + a - s.go, lambda h: 0 * h + L - a + s.go, 14, 8)
            [s.ridge(s.at(f, np.full(7, u), np.linspace(a, H, 7)) + Z * 0.02, 0.16, 0.15) for u in (a - s.go + 0.07, L - a + s.go - 0.07)]
        for f in 'EW':
            o, e, l = s.side(f)
            n = np.cross(e, Z)
            h = np.linspace(a, H, 9)
            zz = s.z(h, 9.0)
            y = np.concatenate([h, l - h[::-1][1:]])
            z = np.concatenate([zz, zz[::-1][1:]]) - 0.13
            P = o + np.outer(y, e) - n * a + np.outer(z, Z)
            b = zz[0] - 0.16
            m = len(y)
            Q = np.concatenate([o + np.outer(y, e) - n * a + Z * b, P])
            cid = k.chart(l - 2 * a, zz[-1] - b, 28)
            T = grid_tris(1, m - 1)
            k.add(
                wall,
                'L',
                Q,
                n,
                np.stack([np.tile(y, 2), Q[:, 2]], 1),
                np.stack([np.full(2 * m, cid), np.tile(y, 2) - a, Q[:, 2] - b], 1),
                T,
                0.5,
            )
            k.collide(Q[[*T[::2], *T[1::2]]], 'wood')  # 並びは、前から配っている当たり判定のまま
            w = l - 2 * a
            for i in range(1, 9):
                u = a + w * i / 9
                hh = np.interp(u, y, z) - b
                k.box('hinoki_dark', o + e * (u - 0.035) - n * a + Z * b, 0.07, hh, 0.04, eu=e, ev=Z, en=n, ch=0, along=1)
            for r in (0.08, (zz[-1] - b) * 0.42):
                i = [q for q in y if np.interp(q, y, z) - b > r + 0.1]
                k.box('hinoki_dark', o + e * i[0] - n * a + Z * (b + r), i[-1] - i[0], 0.11, 0.06, eu=e, ev=Z, en=n, ch=0.004, along=0)
            for u0, sg in ((a, 1), (l - a, -1)):
                q = np.linspace(a, H, 9)
                R = o + np.outer(u0 + sg * (q - a), e) - n * (a - s.go + 0.02) + np.outer(s.z(q, 9.0) - 0.17, Z)
                [k.beam('hinoki_dark', R[i], R[i + 1] + (R[i + 1] - R[i]) * 0.03, 0.045, 0.22, ch=0.004) for i in range(8)]
            k.lathe('gold', [(0, 0), (0.13, 0), (0.10, 0.035), (0, 0.05)], o + e * l / 2 - n * (a - s.go - 0.02) + Z * (s.zr - 0.52), 6)
        p, q = V(s.x0 + a - s.go - 0.08, s.y0 + H, s.zr + 0.10), V(s.x1 - a + s.go + 0.08, s.y0 + H, s.zr + 0.10)
        k.beam(s.mat, p, q, 0.34, 0.22, ch=0.015, tint=0.5)
        k.beam(s.mat, p + Z * 0.20, q + Z * 0.20, 0.24, 0.22, ch=0.015, tint=0.4)
        k.beam(s.mat, p - X * 0.05 + Z * 0.335, q + X * 0.05 + Z * 0.335, 0.36, 0.05, ch=0.01, tint=0.5)
        k.collide(box_tris(p - (0.05, 0.18, 0.1), q + (0.05, 0.18, 0.36)), 'tin')
        k.foothold(*(p + (q - p) * 0.5 + Z * 0.36))
        for i in range(5):
            c = p + (q - p) * (0.17 + 0.165 * i) + Z * 0.44
            k.tube('hinoki_dark', [c - Y * 0.42, c, c + Y * 0.42], [0.075, 0.095, 0.075], 12)
            [k.tube('gold', [c + Y * g * 0.40, c + Y * g * 0.43], 0.08, 12) for g in (-1, 1)]
            k.collide(box_tris(c - (0.08, 0.42, 0.09), c + (0.08, 0.42, 0.09)), 'wood')
        for e, sg in ((p, 1), (q, -1)):  # 千木
            for g in (-1, 1):
                k.beam(
                    'hinoki_dark',
                    e + X * sg * 0.16 - Y * g * 0.55 - Z * 0.25,
                    e + X * sg * 0.16 + Y * g * 0.72 + Z * 1.12,
                    0.05,
                    0.15,
                    up=X,
                    ch=0.005,
                )
                k.beam(
                    'gold',
                    e + X * sg * 0.16 + Y * g * 0.66 + Z * 1.05,
                    e + X * sg * 0.16 + Y * g * 0.725 + Z * 1.125,
                    0.056,
                    0.156,
                    up=X,
                    ch=0.004,
                )


def ground(k):
    x0, x1, y0, y1 = B['x0'], B['x1'], B['y0'], B['y1']
    sx0, sx1 = CX - 1.9, CX + 1.9
    k.dz = H0
    k.quad('gravel_white', (-5.4, y0 + 2.3, 0), X, Y, 18.2, y1 - y0 - 2.3, tag='soil', dens=30)
    k.quad('leafsoil', (x0, y0, 0), X, Y, -5.4 - x0, y1 - y0, tag='grass', dens=30)
    k.quad('leafsoil', (12.8, y0, 0), X, Y, x1 - 12.8, y1 - y0, tag='grass', dens=30)
    k.quad('leafsoil', (-5.4, y0, 0), X, Y, sx0 + 5.1, 2.3, tag='grass', dens=30)
    k.quad('leafsoil', (sx1 + 0.3, y0, 0), X, Y, 12.5 - sx1, 2.3, tag='grass', dens=30)
    k.quad('granite', (sx0, y0 + 2.18, 0.004), X, Y, sx1 - sx0, 0.125, tag='concrete', dens=30)
    k.dz = 0
    g = lambda a, b, h, t=0.5: k.quad(
        'ishigaki',
        V(*a, 0),
        unit(V(b[0] - a[0], b[1] - a[1], 0)),
        Z,
        np.hypot(b[0] - a[0], b[1] - a[1]),
        h,
        tag='concrete',
        dens=38,
        tint=t,
    )
    g((x0, y0), (sx0 - 0.3, y0), H0 + 0.01)
    g((sx1 + 0.3, y0), (x1, y0), H0 + 0.01)
    g((x0, y1), (x0, y0), H0 + 0.01)
    g((x1, y0), (x1, y1), H0 + 0.01)
    g((sx0 - 0.3, y0), (sx0 - 0.3, y0 + 2.3), H0 + 0.01)
    g((sx1 + 0.3, y0 + 2.3), (sx1 + 0.3, y0), H0 + 0.01)
    for a, b in (
        ((x0, y0 + 0.11), (sx0 - 0.3, y0 + 0.11)),
        ((sx1 + 0.3, y0 + 0.11), (x1, y0 + 0.11)),
        ((x0 + 0.11, y0 + 0.25), (x0 + 0.11, y1)),
        ((x1 - 0.11, y0 + 0.25), (x1 - 0.11, y1)),
    ):
        tamagaki(k, a, b, H0)
    n, run = 9, 0.27  # 石段
    for i in range(n):
        k.box(
            'granite',
            V(sx0, y0 - 0.2 + run * i, -0.05),
            sx1 - sx0,
            y0 + 2.3 - (y0 - 0.2 + run * i),
            H0 * (i + 1) / n + 0.05 - 0.001 * (i == n - 1),
            dens=36,
            tag='concrete',
            ch=0.016,
            wear=0.7,
            along=0,
        )
    for x in (sx0 - 0.3, sx1):
        k.box('granite', V(x, y0 - 0.45, 0), 0.30, 0.55, 0.62, dens=34, tag='concrete', ch=0.02, wear=0.6)
        a, b = V(x, y0 + 0.08, 0.56), V(x, y0 + 2.2, H0 + 0.40)
        d = b - a
        m = np.linalg.norm(d)
        k.beam('granite', a + X * 0.15, b + X * 0.15, 0.30, 0.34, ch=0.02, dens=34, tag='concrete', wear=0.6)
        # 手すりの側面と同じ面にすると、ちらつく
        side = V(x, y0 + 0.08, 0), V(x, y0 + 2.2, 0), V(x, y0 + 2.2, H0 + 0.3), V(x, y0 + 0.08, 0.45)
        k.poly('granite', [P + X * 0.004 for P in side], Y, dens=30, up=-X)
        k.poly(
            'granite',
            [P + X * 0.296 for P in side],
            Y,
            dens=30,
            up=X,
        )
        k.box('granite', V(x - 0.02, y0 + 2.1, H0), 0.34, 0.34, 0.62, dens=30, tag='concrete', ch=0.02, wear=0.5)
    k.tube('stainless', [V(CX, y0 - 0.15, 0), V(CX, y0 - 0.15, 0.95), V(CX, y0 + 2.45, H0 + 0.95), V(CX, y0 + 2.45, H0)], 0.022, 10)
    k.collide(box_tris((CX - 0.02, y0 - 0.17, 0), (CX + 0.02, y0 - 0.13, 0.95)), 'metal')
    k.collide(box_tris((CX - 0.02, y0 + 2.43, H0), (CX + 0.02, y0 + 2.47, H0 + 0.95)), 'metal')
    k.dz = H0
    G = np.random.default_rng(21)
    y = y0 + 2.36  # 敷石の参道
    while y < 36.9:
        d = G.uniform(0.52, 0.78)
        c = [0, *sorted(G.uniform(0.28, 0.72, 1) if G.random() < 0.5 else (G.uniform(0.25, 0.4), G.uniform(0.6, 0.75))), 1]
        for a, b in zip(c, c[1:]):
            k.box(
                'granite',
                V(CX - 1.05 + 2.1 * a + 0.006, y + 0.006, -0.06 + G.uniform(-0.004, 0.004)),
                2.1 * (b - a) - 0.012,
                d - 0.012,
                0.085,
                dens=34,
                ch=0.010,
                tag='concrete',
                wear=0.5,
            )
        y += d
    k.dz = 0


def haiden(k):
    """拝殿。"""
    k.label = '拝殿'
    k.dz = H0
    x0, x1, y0, y1 = CX - 4.6, CX + 4.6, 39.5, 44.5
    fl, zw = 0.78, 3.52
    o = 1.5
    F = faces(k, x0, x1, y0, y1)
    k.box('granite', V(x0 - 1.15, y0 - 1.15, 0), x1 - x0 + 2.3, y1 - y0 + 2.3, 0.14, dens=26, tag='concrete', ch=0.015, wear=0.5)
    P = [V(x, y, 0) for x in np.linspace(x0, x1, 5) for y in (y0, (y0 + y1) / 2, y1)]
    for p in P:
        if y0 < p[1] < y1 and x0 < p[0] < x1:
            continue
        k.tube('hinoki_dark', [p + Z * 0.14, p + Z * (zw - 0.05)], 0.13, 18)
        k.lathe('stone', [(0, 0.10), (0.22, 0.10), (0.20, 0.17), (0.13, 0.19)], p, 14)
        k.collide(box_tris(p + (-0.12, -0.12, 0.1), p + (0.12, 0.12, zw)), 'wood')
    for x in np.linspace(x0 - 0.95, x1 + 0.95, 9):  # 縁束
        for y in (y0 - 0.95, y1 + 0.95):
            k.box('hinoki_dark', V(x - 0.05, y - 0.05, 0.14), 0.10, 0.10, fl - 0.2, ch=0.004, along=2)
    for y in np.linspace(y0 - 0.2, y1 + 0.2, 4):
        for x in (x0 - 0.95, x1 + 0.95):
            k.box('hinoki_dark', V(x - 0.05, y - 0.05, 0.14), 0.10, 0.10, fl - 0.2, ch=0.004, along=2)
    for f, g in F.items():  # 縁側と高欄
        a, b = (-1.05, g.L + 1.05) if f in 'SN' else (0, g.L)
        m = 9
        for i in range(m):
            g.box('deck', a, fl - 0.035, 0.02 + i * 0.114, b - a, 0.035, 0.108, dens=34, ch=0.004, along=0)
        k.collide(box_tris(np.minimum(g.P(a, fl - 0.06, 0), g.P(b, fl - 0.06, 1.04)), np.maximum(g.P(a, fl, 0), g.P(b, fl, 1.04))), 'wood')
        g.box('hinoki_dark', a, fl - 0.16, 0.90, b - a, 0.12, 0.10, along=0)
        a, b = (-1.0, g.L + 1.0) if f in 'SN' else (-1.0, g.L + 1.0)
        S = [(a, 3.0), (6.2, b)] if f == 'S' else [(a, b)]
        for u0, u1 in S:
            for z, w in ((fl + 0.72, 0.075), (fl + 0.42, 0.05), (fl + 0.12, 0.06)):
                k.tube('vermilion', [g.P(u0 - 0.08, z, 0.96), g.P(u1 + 0.08, z, 0.96)], w / 2, 10, size=0.09)
            for u in np.linspace(u0, u1, max(int((u1 - u0) / 1.1), 1) + 1):
                g.box('vermilion', u - 0.035, fl, 0.925, 0.07, 0.72, 0.07, ch=0.005, along=1)
            for u in (u0, u1):
                k.lathe(
                    'gold', [(0.05, 0), (0.055, 0.03), (0.03, 0.06), (0.05, 0.10), (0.03, 0.15), (0, 0.19)], g.P(u, fl + 0.73, 0.96), 12
                )
            q0, q1 = g.P(u0 - 0.05, fl, 0.92), g.P(u1 + 0.05, fl + 0.765, 1.0)
            k.collide(box_tris(np.minimum(q0, q1), np.maximum(q0, q1)), 'wood')
        if f == 'N':
            k.foothold(*g.P(4.0, fl + 0.765, 0.96))
        D = [('koshi', 2.85, 3.5)] if f == 'S' else []
        k.quad(
            'shikkui',
            g.P(0, fl),
            g.eu,
            Z,
            g.L,
            zw + 0.42 - fl,
            dens=34,
            tag='concrete',
            tint=0.5,
            holes=[(2.45, 6.75, 0, 2.05)] if f == 'S' else [],
        )
        for z, h in ((fl + 0.02, 0.14), (fl + 2.05, 0.13), (zw - 0.20, 0.18)):
            g.box('hinoki_dark', 0, z, 0, g.L, h, 0.045, ch=0.004, along=0)
        for u in np.linspace(0, g.L, 9 if f in 'SN' else 5)[1:-1]:
            g.box('hinoki_dark', u - 0.035, fl, 0, 0.07, 2.05 if abs(u - 4.6) < 2 and f == 'S' else zw - fl, 0.035, ch=0, along=1) if not (
                f == 'S' and 2.45 < u < 6.75
            ) else None
    k.quad('planks_dark', V(x0 - 0.02, y0 - 0.02, fl - 0.005), Y, X, y1 - y0 + 0.04, x1 - x0 + 0.04, dens=12, tag='wood')  # 床の裏
    f = F['S']
    f.quad('room', 2.45, fl, -0.35, 4.3, 2.05, dens=0)
    [
        k.quad('room', f.P(2.45 + 4.3 * i, fl, 0 if i == 0 else -0.35), -f.n if i == 0 else f.n, Z, 0.35, 2.05, dens=0) for i in (0, 1)
    ]  # 正面の格子戸
    for i in range(4):
        u, d = 2.45 + i * 1.075, -0.03 if i % 3 == 0 else -0.07
        w = 1.09
        [
            f.box('hinoki_dark', a[0], a[1], d, a[2], a[3], 0.035, ch=0.003)
            for a in (
                (u, fl, 0.06, 2.05),
                (u + w - 0.06, fl, 0.06, 2.05),
                (u, fl, w, 0.10),
                (u, fl + 1.96, w, 0.09),
                (u, fl + 0.58, w, 0.06),
            )
        ]
        f.box('hinoki_dark', u + 0.05, fl + 0.08, d + 0.008, w - 0.1, 0.5, 0.015, ch=0)
        [f.box('hinoki_dark', u + 0.06 + (w - 0.12) * j / 9 - 0.007, fl + 0.62, d + 0.006, 0.014, 1.35, 0.02, ch=0) for j in range(1, 9)]
        [f.box('hinoki_dark', u + 0.05, fl + 0.62 + 1.35 * j / 11 - 0.007, d + 0.010, w - 0.1, 0.014, 0.014, ch=0) for j in range(1, 11)]
    pane(k, f, 2.45, fl, 4.3, 2.05, 'wood')
    for i in range(4):
        z = fl * (4 - i) / 5 + 0.03
        k.box('hinoki_aged', V(CX - 1.5, y0 - 1.05 - 0.27 * (i + 1), z - 0.05), 3.0, 0.30, 0.05, dens=30, tag='wood', ch=0.005, along=0)
    for x in (CX - 1.56, CX + 1.50):
        k.beam('hinoki_dark', V(x + 0.03, y0 - 1.02, fl - 0.08), V(x + 0.03, y0 - 2.2, 0.10), 0.06, 0.26, ch=0.005)
    R = Curved(k, x0 - o, x1 + o, y0 - o, y1 + o, 3.17, 3.05, 2.55)
    R.build('shikkui')
    L = R.x1 - R.x0
    mid = L / 2
    for f_, l in (('S', L), ('N', L), ('E', R.y1 - R.y0), ('W', R.y1 - R.y0)):  # 二軒の垂木
        for i in range(int(l / 0.21)):
            u = 0.25 + (l - 0.5) * i / (int(l / 0.21) - 1)
            m = min(u, l - u, 1.62)
            p, q = R.at(f_, u, 0.05) - Z * 0.185, R.at(f_, u, max(m, 0.3)) - Z * 0.185
            k.beam('hinoki_dark', p, q, 0.05, 0.07, ch=0, ao=0.75)
    w = 2.45  # 向拝の屋根
    R.sheet('S', -1.75, 0.02, lambda h: 0 * h + mid - w, lambda h: 0 * h + mid + w, 12, 6)
    [R.ridge(R.at('S', np.full(6, mid + s * w), np.linspace(-1.75, 0.1, 6)) + Z * 0.0 - Z * 0.04, 0.07, 0.20) for s in (-1, 1)]
    yp = R.y0 - 1.35
    ze = float(R.z(-1.35, 9.0))
    zt = ze - 0.42
    for s in (-1, 1):
        x = CX + s * 1.95
        k.box('hinoki_aged', V(x - 0.11, yp - 0.11, 0.12), 0.22, 0.22, zt - 0.12, dens=30, ch=0.018, along=2, tag='wood')
        k.cbox('granite', (x, yp, 0), (0.46, 0.46, 0.14), dens=24, ch=0.02, tag='concrete')
        k.box('hinoki_aged', V(x - 0.07, yp, zt - 0.30), 0.14, y0 - yp, 0.22, ch=0.008, along=1, dens=20)
        k.box('hinoki_aged', V(x - 0.34, yp - 0.09, zt), 0.68, 0.18, 0.13, ch=0.02)
        k.collide(box_tris((x - 0.3, yp - 0.08, zt), (x + 0.3, yp + 0.08, zt + 0.12)), 'wood')
    k.box('hinoki_aged', V(CX - 2.35, yp - 0.09, zt - 0.22), 4.7, 0.18, 0.22, ch=0.012, along=0, dens=20, tag='wood')
    k.box('hinoki_aged', V(CX - 2.3, yp - 0.07, zt + 0.13), 4.6, 0.14, 0.15, ch=0.01, along=0)
    rope(k, V(CX - 1.86, yp - 0.14, zt - 0.30), V(CX + 1.86, yp - 0.14, zt - 0.30), 0.085, 0.22, 26, 3)
    c = V(CX, yp + 0.45, zt - 0.42)
    k.lathe('gold', [(0, -0.16), (0.05, -0.155), (0.13, -0.09), (0.145, 0), (0.11, 0.09), (0.04, 0.13), (0, 0.14)], c, 20)
    k.tube('gold', [c - Z * 0.005, c + Z * 0.005], 0.152, 20)
    k.tube('steel', [c + Z * 0.13, c + Z * 0.55], 0.012, 6)
    G = np.random.default_rng(2)
    for q, mat in ((0, 'cloth_red'), (2.1, 'cloth_white'), (4.2, 'cloth_cream')):
        t = np.linspace(0, 1, 40)
        k.tube(
            mat,
            c - Y * 0.16 - np.outer(0.12 + t * 1.32, Z) + np.outer(np.cos(t * 26 + q), X) * 0.028 + np.outer(np.sin(t * 26 + q), Y) * 0.028,
            0.026,
            7,
            wear=(c[2] - 0.12, 0.42, 1.32),  # 鈴の緒。上は止まっていて、下ほど大きく揺れる
        )
    bx = V(CX - 0.62, yp - 0.02 + 0.55, 0.14)
    k.box('planks_dark', bx, 1.24, 0.60, 0.62, ch=0.012, along=0, dens=30, tag='wood')
    [k.box('planks_dark', bx + V(0.05 + i * 0.098, 0.03, 0.62), 0.035, 0.54, 0.05, ch=0.006, along=1) for i in range(12)]
    [k.box('gold', bx + V(x, -0.004, z), 0.10, 0.61, 0.05, ch=0.003) for x in (-0.004, 1.144) for z in (0.02, 0.54)]
    k.collide(box_tris(bx, bx + (1.24, 0.60, 0.665)), 'wood')
    k.gadget('offering', bx + (0.62, 0, 0), -Y, 1.24, 0.68, 0.6)
    k.gadget('bellrope', c - Y * 0.24 - Z * 1.44, -Y, 0.24, 1.34, 0.18)
    k.foothold(*(bx + (0.6, 0.3, 0.665)))
    k.foothold(CX, R.y0 - 0.9, float(R.z(-0.9, 9.0)))
    k.foothold(CX + 4.9, R.y0 + 0.5, float(R.z(0.5, 1.0)))
    k.dz = 0
    return R


def grounds(k):
    k.dz = H0
    torii(k, CX, 30.1, 0, 3.5, 4.2, 0.165)
    rope(k, V(CX - 1.62, 29.93, 2.86), V(CX + 1.62, 29.93, 2.86), 0.07, 0.20, 24, 3)
    for s in (-1, 1):
        stone_lantern(k, CX + s * 2.35, 32.0, 1.02, 0, 1.98)
        stone_lantern(k, CX + s * 3.55, 36.9, 0.98, 0, 1.92)
    for s in (-1, 1):  # 狛猫
        c = V(CX + s * 2.0, 34.3, 0)
        k.cbox('granite', c, (0.92, 1.12, 0.24), dens=30, tag='concrete', ch=0.02, wear=0.6)
        k.cbox('granite', c + Z * 0.24, (0.66, 0.86, 0.56), dens=30, tag='concrete', ch=0.025, wear=0.6)
        k.cbox('granite', c + Z * 0.80, (0.80, 1.0, 0.12), dens=30, tag='concrete', ch=0.02, wear=0.7)
        k.prop('catstatue', c[0], c[1], 0.92, -s * 0.55, 2.9, False)
        k.collide(box_tris(c + (-0.18, -0.30, 0.92), c + (0.18, 0.30, 1.55)), 'concrete')
        k.foothold(c[0], c[1] - 0.42, 0.92)
        offering(k, c + V(-s * 0.02, -0.40, 0.92), 0.4 * s)
    # 手水舎
    k.label = '手水舎'
    c = V(8.6, 32.9, 0)
    w, d = 1.35, 1.05
    [
        k.box('hinoki_aged', c + V(a * w - 0.07, b * d - 0.07, 0.08), 0.14, 0.14, 2.30, ch=0.010, along=2, dens=24, tag='wood')
        or k.cbox('granite', c + V(a * w, b * d, 0), (0.32, 0.32, 0.11), ch=0.02, dens=0)
        for a in (-1, 1)
        for b in (-1, 1)
    ]
    [k.box('hinoki_aged', c + V(-w - 0.25, b * d - 0.055, 2.18), 2 * w + 0.5, 0.11, 0.16, ch=0.008, along=0) for b in (-1, 1)]
    [k.box('hinoki_aged', c + V(a * w - 0.055, -d - 0.25, 2.02), 0.11, 2 * d + 0.5, 0.16, ch=0.008, along=1) for a in (-1, 1)]
    [k.box('hinoki_aged', c + V(a * w - 0.05, -d, 1.0 * 0 + 2.34), 0.10, 2 * d, 0.12, ch=0.006, along=1) for a in (-1, 1)]
    R = Curved(k, c[0] - w - 0.85, c[0] + w + 0.85, c[1] - d - 0.95, c[1] + d + 0.95, 2.30, 1.12, 0.02, 0.0, 0.12)
    k.roofed(R.x0, R.x1, R.y0, R.y1, 2.3)
    L, H = R.x1 - R.x0, R.H
    for f in 'SN':
        R.sheet(f, 0, H, lambda h: 0 * h, lambda h: 0 * h + L, 14, 7)
        [R.ridge(R.at(f, np.full(7, u), np.linspace(0, H, 7)) - Z * 0.03, 0.10, 0.20) for u in (0.05, L - 0.05)]
        [
            k.beam('hinoki_dark', R.at(f, u, 0.05) - Z * 0.18, R.at(f, u, H - 0.05) - Z * 0.18, 0.045, 0.06, ch=0)
            for u in np.arange(0.2, L, 0.24)
        ]
    p, q = V(R.x0 - 0.03, c[1], R.zr + 0.06), V(R.x1 + 0.03, c[1], R.zr + 0.06)
    k.beam('dohan', p, q, 0.24, 0.16, ch=0.012, tint=0.5)
    k.beam('dohan', p + Z * 0.12, q + Z * 0.12, 0.30, 0.05, ch=0.01, tint=0.5)
    k.collide(box_tris(p - (0, 0.13, 0.08), q + (0, 0.13, 0.145)), 'tin')
    k.foothold(c[0], c[1], R.zr + 0.205)
    k.foothold(c[0], c[1] - 1.2, float(R.z(0.8, 9.0)))
    b = c + V(-0.95, -0.40, 0.10)
    [
        k.box('stone', b + V(*v), *s, dens=34, ch=0.03, tag='concrete', wear=0.6)
        for v, s in (
            ((0, 0, 0), (1.9, 0.80, 0.34)),
            ((0, 0, 0.34), (1.9, 0.14, 0.34)),
            ((0, 0.66, 0.34), (1.9, 0.14, 0.34)),
            ((0, 0.14, 0.34), (0.14, 0.52, 0.34)),
            ((1.76, 0.14, 0.34), (0.14, 0.52, 0.34)),
        )
    ]
    k.quad('water', b + V(0.13, 0.13, 0.60), X, Y, 1.64, 0.54, dens=0)
    k.gadget('basin', b + V(0.95, 0.13, 0.52), -Y, 1.64, 0.22, 0.54)
    k.collide(box_tris(b + (0.1, 0.1, 0.2), b + (1.8, 0.7, 0.58)), 'concrete')
    [k.tube('bamboo', [b + V(x, -0.02, 0.72), b + V(x, 0.82, 0.72)], 0.016, 8) for x in (0.35, 1.55)]
    [
        k.tube('bamboo', [b + V(0.55 + 0.22 * i, 0.08, 0.735), b + V(0.57 + 0.22 * i, 0.74, 0.75)], 0.009, 7)
        or k.lathe(
            'bamboo',
            [(0, -0.035), (0.036, -0.035), (0.038, 0.03), (0.032, 0.03), (0.030, -0.028), (0, -0.028)],
            b + V(0.55 + 0.22 * i, 0.07, 0.76),
            12,
        )
        for i in range(4)
    ]
    k.tube('bamboo', [b + V(1.98, 0.40, -0.1), b + V(1.98, 0.40, 0.98)], 0.035, 12)
    k.tube('bamboo', [b + V(2.04, 0.40, 0.93), b + V(1.45, 0.40, 0.80)], 0.024, 12)
    k.box('granite', c + V(-1.7, -1.35, 0), 3.4, 2.7, 0.10, dens=30, tag='concrete', ch=0.015)
    # 社務所
    k.label = '社務所'
    x0, x1, y0, y1 = 9.7, 16.0, 38.0, 44.0
    F = walls(
        k,
        x0,
        x1,
        y0,
        y1,
        2.75,
        'shikkui',
        dict(
            S=[
                ('glassfront', 0.5, 0.75, 2.6, 1.45, dict(goods='cans', waist=0, bars=0, frame='planks_new')),
                ('door', 4.0, 0.03, 1.6, 2.1),
            ],
            W=[('koshi', 1.0, 1.0, 1.6, 1.1, dict(frame='planks_dark')), ('koshi', 3.6, 1.0, 1.6, 1.1, dict(frame='planks_dark'))],
            E=[],
            N=[('koshi', 2.2, 1.0, 1.7, 1.1, dict(frame='planks_dark'))],
        ),
        corner='beam',
        tag='wood',
        dens={'S': 38, 'W': 34, '*': 20},
    )
    roof(k, x0, x1, y0, y1, 2.75, 'gable', 'x', pitch=0.48, over=0.70, gover=0.50, wall='shikkui', down=('S',))
    f = F['S']
    f.box('planks_new', 0.4, 0.70, 0, 2.8, 0.05, 0.42, ch=0.006, dens=30, tag='wood', along=0)
    decal(k, 'omikuji', f.P(1.2, 2.02, 0.02), f.eu, Z, 0.55, 0.34)
    decal(k, 'p5', f.P(3.4, 1.3, 0.012), f.eu, Z, 0.32, 0.45)
    [f.box('planks_new', 0.7 + i * 0.62, 0.76, 0.12, 0.42, 0.10, 0.26, ch=0.006) for i in range(4)]
    k.foothold(*f.P(1.8, 0.76, 0.2))
    acground(k, F['W'], 4.6)
    beercase(k, 16.45, 40.0, 3)
    k.prop('bench', 14.6, 37.25, 0.0, 0)
    pots(k, 13.2, 37.55, ['potplant_a'], 0.4)
    k.foothold(16.45, 40, 0.80)
    k.prop('broom', 9.68, 38.4, 0, -np.pi / 2)
    # 絵馬掛け
    c = V(12.9, 33.4, 0)
    [
        k.box('hinoki_aged', c + V(a, b - 0.05, 0), 0.10, 0.10, 1.65, ch=0.008, along=2, dens=0, tag='wood')
        for a in (-1.15, 1.05)
        for b in (0,)
    ]
    [k.box('hinoki_aged', c + V(-1.15, -0.03, z), 2.3, 0.06, 0.08, ch=0.006, along=0) for z in (0.55, 0.95, 1.35)]
    for s in (-1, 1):
        es = unit(V(0, -s, 0.5))
        corrugated(
            k,
            c + V(-1.4 if s < 0 else 1.4, s * 0.52, 1.56),
            X * (1 if s < 0 else -1),
            es,
            2.8,
            0.585,
            mat='copper',
            pitch=0.05,
            amp=0.003,
            tag='tin',
            dens=30,
        )
    k.collide(box_tris(c + (-1.15, -0.04, 0.5), c + (1.15, 0.04, 1.45)), 'wood')
    k.gadget('ema', c + V(0, -0.08, 0.7), -Y, 2.2, 0.75, 0.12)
    k.beam('copper', c + V(-1.42, 0, 1.83), c + V(1.42, 0, 1.83), 0.10, 0.05, ch=0.01)
    k.collide(box_tris(c + (-1.42, -0.1, 1.76), c + (1.42, 0.1, 1.855)), 'tin')
    k.foothold(c[0], c[1], 1.855)
    G = np.random.default_rng(8)
    for z in (0.95, 1.35):
        for i in range(30):
            x = -1.0 + 2.0 * i / 29 + G.normal(0, 0.02)
            y = -0.045 - 0.012 * (i % 3)
            r = G.normal(0, 0.14)
            e = V(np.cos(r), 0, np.sin(r))
            u = V(-np.sin(r), 0, np.cos(r))
            k.box('planks_new', c + V(x, y, z - 0.02) - u * 0.10 - e * 0.065, 0.13, 0.09, 0.006, eu=e, ev=u, en=np.cross(e, u), ch=0)
            decal(k, 'ema', c + V(x, y - 0.008, z - 0.02) - u * 0.10 - e * 0.065, e, u, 0.13, 0.09)
    # 末社と小さな鳥居の列（猫の背丈の通り抜け）
    x, y = -9.3, 32.4
    for i in range(9):
        h = 1.32
        yy = y + 0.62 * i
        [
            k.tube('vermilion', [V(x + s * 0.46, yy, 0), V(x + s * 0.44, yy, h)], 0.045, 12)
            or k.tube('torii_black', [V(x + s * 0.46, yy, 0), V(x + s * 0.46, yy, 0.12)], 0.052, 12)
            or k.collide(box_tris((x + s * 0.45 - 0.04, yy - 0.04, 0), (x + s * 0.45 + 0.04, yy + 0.04, h)), 'wood')
            for s in (-1, 1)
        ]
        k.box('vermilion', V(x - 0.60, yy - 0.025, h * 0.80), 1.2, 0.05, 0.075, ch=0.006)
        k.box('vermilion', V(x - 0.70, yy - 0.04, h - 0.02), 1.4, 0.08, 0.06, ch=0.006)
        k.box('torii_black', V(x - 0.73, yy - 0.055, h + 0.04), 1.46, 0.11, 0.045, ch=0.008)
        k.collide(box_tris((x - 0.73, yy - 0.055, h - 0.02), (x + 0.73, yy + 0.055, h + 0.085)), 'wood')
    c = V(x, 38.6, 0)
    k.cbox('stone', c, (1.25, 1.0, 0.42), dens=30, tag='concrete', ch=0.03)
    b = c + Z * 0.42
    [k.cbox('vermilion', b + V(a * 0.33, d * 0.24, 0), (0.06, 0.06, 0.72), ch=0.005) for a in (-1, 1) for d in (-1, 1)]
    k.cbox('hinoki_dark', b, (0.80, 0.62, 0.05))
    k.cbox('shikkui', b + V(0, 0.22, 0.05), (0.62, 0.02, 0.66), dens=0)
    [k.cbox('shikkui', b + V(a * 0.33, 0, 0.05), (0.02, 0.46, 0.66), dens=0) for a in (-1, 1)]
    k.prop('catstatue', c[0], c[1], 0.47, 0, 1.5, False)
    k.collide(box_tris(b + (-0.36, -0.28, 0), b + (0.36, 0.28, 0.72)), 'wood')
    for s in (-1, 1):
        es = unit(V(-s, 0, 0.62))
        corrugated(
            k,
            b + V(s * 0.62, -0.50 if s > 0 else 0.50, 0.62),
            Y * s,
            es,
            1.0,
            0.73,
            mat='copper',
            pitch=0.05,
            amp=0.003,
            tag='tin',
            dens=40,
        )
    k.tube('copper', [b + V(0, -0.52, 1.0), b + V(0, 0.52, 1.0)], 0.034, 10)
    # 木立
    g = np.random.default_rng(5)
    T = [
        ('kusu', -8.4, 43.4, 1.0, 0.6),
        ('zelk', -10.9, 29.6, 1.0, 1.0),
        ('zelk', 14.7, 29.9, 0.95, 3.2),
        ('zelk', -4.0, 47.6, 1.05, 4.6),
        ('zelk', 8.2, 47.4, 1.1, 2.2),
        ('zelk', 15.2, 47.4, 1.0, 5.4),
        ('zelk', -6.2, 29.3, 0.72, 2.0),
        ('zelk', 6.4, 29.0, 0.62, 5.0),
        ('zelk', -12.0, 37.3, 0.9, 2.9),
    ]
    for n, x, y, s, r in T:
        k.prop(n, x, y, 0, r, s)
        [
            k.prop(
                ['fern_a', 'fern_b', 'fern_c', 'fern_d', 'shrub1_a', 'shrub1_b', 'shrub4_a', 'nettle_b'][g.integers(8)],
                x + np.cos(a) * d,
                y + np.sin(a) * d,
                0,
                g.uniform(0, 6),
                g.uniform(0.6, 1.2),
                False,
            )
            for a, d in zip(g.uniform(0, 6.28, 11), g.uniform(0.6, 1.7, 11))
        ]
    x, y = -8.4, 43.4
    a = np.linspace(0, 2 * np.pi, 40)
    r = 0.98
    [
        k.tube(
            'straw',
            [
                V(
                    x + np.cos(t) * (r + 0.03 * np.cos(t * 17 + q)),
                    y + np.sin(t) * (r + 0.03 * np.cos(t * 17 + q)),
                    1.45 + 0.03 * np.sin(t * 17 + q),
                )
                for t in a
            ],
            0.036,
            7,
            caps=False,
        )
        for q in (0, np.pi)
    ]
    [
        k.poly(
            'sacred',
            [
                V(x + np.cos(t) * 1.04, y + np.sin(t) * 1.04, 1.40) + V(-np.sin(t), np.cos(t), 0) * p[0] + Z * p[1]
                for p in ((-0.05, 0), (0.05, 0), (0.07, -0.24), (-0.03, -0.24))
            ],
            V(-np.sin(t), np.cos(t), 0),
            dens=0,
            up=V(np.cos(t), np.sin(t), 0),
        )
        for t in np.linspace(-2.6, 2.6, 6)
    ]
    for n, x, y, s in (
        ('rock_a', -11.6, 40.2, 0.8),
        ('rock_d', -6.0, 47.0, 0.7),
        ('rock_b', 14.9, 34.8, 0.8),
        ('rock_c', 5.6, 47.8, 0.8),
        ('rock_a', 13.8, 46.0, 0.7),
        ('rock_b', -11.9, 33.6, 0.6),
    ):
        k.prop(n, x, y, 0, x, s)
    for i in range(90):
        s = g.random()
        x, y = (
            (g.uniform(-13, -5.8), g.uniform(27, 49))
            if s < 0.55
            else (g.uniform(13, 17), g.uniform(27, 49))
            if s < 0.8
            else (g.uniform(-5, 13), g.uniform(47.2, 49.1))
        )
        k.prop(
            ['fern_a', 'fern_b', 'fern_c', 'fern_d', 'shrub1_a', 'shrub1_c', 'shrub4_a', 'shrub4_b', 'weed_a', 'weed_c', 'nettle_b'][
                g.integers(11)
            ],
            x,
            y,
            0,
            g.uniform(0, 6),
            g.uniform(0.6, 1.3),
            False,
        ) if not (abs(x + 9.3) < 1.0 and 31.8 < y < 39.5) else None
    k.scatter.append(dict(kind='moss', x0=-13.0, x1=-5.6, y0=27.0, y1=49.0, z=H0))
    k.dz = 0
    verge(k, (-1.4, 26.4), (-13.1, 26.4), 26, 401, 0.12, 0.0)
    verge(k, (17.1, 26.4), (3.3, 26.4), 30, 402, 0.12, 0.0)


def build(k):
    ground(k)
    haiden(k)
    k.bare = 2.4
    grounds(k)
    k.bare = 99.0
