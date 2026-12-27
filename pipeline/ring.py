"""町の外まわり。東と北は石積みの崖、西は倉庫と集合住宅、南は校舎とアパートが遊べる範囲を閉じる。
どれも当たり判定つきで、範囲の端は見えない壁ではなく、これらの壁になる。その外は遠景の家並み。"""

import numpy as np
from kit import X, Y, Z, V, unit
from parts import *
from fittings import *

LIMIT = dict(x0=-31.25, x1=38.25, y0=-39.85, y1=49.25)  # 猫が動ける範囲（崖や壁の面のすぐ外）
EC, NC, WC, SC = 38.32, 49.3, -31.3, -39.9  # 東の崖・北の崖・西の壁・南の壁の面


def closure(k, a, b, h, z=0.0):
    a, b = V(*a, z), V(*b, z)
    k.collide([a, b, b + Z * h, a, b + Z * h, a + Z * h], 'concrete')


def cliffs(k):
    """間知石の崖と、上の道・柵・家。"""
    q = lambda mat, p, eu, w, h, d=34, **e: k.quad(mat, p, eu, Z, w, h, dens=d, tint=0.5, **e)
    y0, y1 = -40.2, NC
    q('ishigaki', V(EC, y1, 0), -Y, y1 - y0, 4.9, 30)
    k.box('concrete_dirty', V(EC - 0.06, y0, 4.9), 0.55, y1 - y0, 0.22, ch=0.02, dens=20)
    q('rc', V(EC + 0.30, y1, 5.12), -Y, y1 - y0, 1.55, 18)
    k.box('concrete_dirty', V(EC + 0.24, y0, 6.67), 0.30, y1 - y0, 0.10, ch=0.015, dens=16)
    closure(k, (EC, y0), (EC, y1), 10.5)
    x0, x1 = WC - 0.3, EC + 0.6
    q('ishigaki', V(B0, NC, H0), X, 17.2 - B0, 4.3, 32)
    q('ishigaki', V(x0, NC, 0), X, B0 - x0, 5.65, 30)
    q('ishigaki', V(17.2, NC, 0), X, EC - 17.2, 5.65, 30)
    k.box('concrete_dirty', V(x0, NC - 0.06, 5.65), x1 - x0, 0.5, 0.2, ch=0.02, dens=20)
    closure(k, (x0, NC), (x1, NC), 10.5)
    for y in np.arange(-38, 48, 2.4):
        for z in (1.1, 3.0):
            k.tube('concrete_pole', [V(EC + 0.02, y + z, z), V(EC - 0.05, y + z, z - 0.01)], 0.045, 10)
            k.tube('black', [V(EC - 0.048, y + z, z), V(EC - 0.052, y + z, z)], 0.034, 10)
    for x in np.arange(-30, 37, 2.6):
        k.tube('concrete_pole', [V(x, NC + 0.02, 3.4), V(x, NC - 0.05, 3.39)], 0.045, 10)
        k.tube('black', [V(x, NC - 0.048, 3.4), V(x, NC - 0.052, 3.4)], 0.034, 10)
    for y in np.arange(y0 + 0.5, y1, 2.0):
        k.tube('paint_white', [V(EC + 0.42, y, 6.7), V(EC + 0.42, y, 7.75)], 0.024, 7)
    for z in (7.1, 7.4, 7.72):
        k.tube('paint_white', [V(EC + 0.42, y0 + 0.5, z), V(EC + 0.42, y1, z)], 0.018, 6, size=0.09)
    G = np.random.default_rng(31)  # 石垣から垂れる草、崖下の草、北の斜面の茂み
    for i in range(150):
        t = G.random()
        e = t < 0.6
        s = G.uniform(1.0, 2.2)
        n = ['fern_a', 'fern_c', 'fern_d', 'shrub4_b', 'weed_a', 'weed_d', 'periwinkle_3', 'nettle_a'][G.integers(8)]
        if e:
            k.prop(
                n,
                EC - 0.02 if G.random() < 0.6 else EC + 0.15,
                G.uniform(-38, 48),
                G.choice([1.3, 2.5, 3.6, 5.1, 5.12, 5.12]),
                G.uniform(0, 6),
                s,
                False,
            )
        else:
            k.prop(
                n, G.uniform(-30, 38), NC + (0.0 if G.random() < 0.4 else 0.2), G.choice([2.6, 3.8, 5.8, 5.85]), G.uniform(0, 6), s, False
            )
    k.part = 'mid'
    k.quad('asphalt', V(EC + 0.5, y0, 6.55), X, Y, 5.4, y1 - y0 + 6, dens=8)
    k.quad('leafsoil', V(EC + 5.9, y0, 6.5), X, Y, 30, y1 - y0 + 30, dens=2)
    P = np.array([[x0 - 30, NC + 0.3, 5.8], [x1 + 1, NC + 0.3, 5.8], [x1 + 1, NC + 9, 9.4], [x0 - 30, NC + 9, 9.4]])
    k.poly('grassground', P, X, dens=6, up=Z)
    k.poly(
        'grassground', [[x0 - 30, NC + 9, 9.4], [x1 + 30, NC + 9, 9.4], [x1 + 30, NC + 60, 14.5], [x0 - 30, NC + 60, 14.5]], X, dens=2, up=Z
    )
    k.part = 'main'
    for i in range(46):  # 北の森
        x = -34 + 76 * (i + G.uniform(-0.3, 0.3)) / 45
        y = NC + G.uniform(1.6, 7.5)
        n = ['zelk_l', 'zelk_l', 'tree_l', 'kusu_l'][G.integers(4)]
        k.prop(n, x, y, 5.6 + (y - NC) * 0.41, G.uniform(0, 6), dict(zelk_l=1.0, tree_l=1.7, kusu_l=0.75)[n] * G.uniform(0.8, 1.15), False)
    for i in range(70):
        x, y = G.uniform(-32, 40), NC + G.uniform(0.35, 3.0)
        k.prop(
            ['fern_b', 'fern_c', 'shrub1_a', 'shrub1_b', 'nettle_a'][G.integers(5)],
            x,
            y,
            5.78 + (y - NC) * 0.41,
            G.uniform(0, 6),
            G.uniform(1.6, 3.4),
            False,
        )


B0, H0 = -13.2, 1.35


def block(k, x0, x1, y0, y1, floors, mat, face, seed, z0=0.0, fh=2.9, kind='apart', dens=14):
    """鉄筋の建物。face は町に向く面。細かさは中くらい。"""
    g = np.random.default_rng(seed)
    H = floors * fh + 0.3
    F = faces(k, x0, x1, y0, y1)
    k.part = 'mid'
    for f, q in F.items():
        near = f in face
        ops = []
        for j in range(floors):
            z = z0 + 0.3 + j * fh
            if kind == 'school':
                m = int(q.L / 2.6)
                for i in range(m):
                    u = (q.L - m * 2.6) / 2 + i * 2.6 + 0.2
                    ops.append((u, z + 0.85, 2.2, 1.65))
            else:
                m = max(int(q.L / 3.2), 1)
                for i in range(m):
                    u = (q.L - m * 3.2) / 2 + i * 3.2 + 0.7
                    if near or g.random() < 0.5:
                        ops.append((u, z + 0.9, 1.7, 1.2))
        k.quad(
            mat,
            q.P(0, z0),
            q.eu,
            Z,
            q.L,
            H,
            holes=[(o[0], o[0] + o[2], o[1] - z0, o[1] - z0 + o[3]) for o in ops] if near else (),
            dens=dens if near else 4,
            tint=0.5,
        )
        for o in ops:
            if near:
                k.bare = 0
                with k.ghost():
                    window(k, q, *o, 'sash' if g.random() < 0.8 else 'frost')
                k.bare = 99.0
            else:
                q.quad('glass_far', o[0], o[1], 0.02, o[2], o[3], dens=0)
        for j in range(1, floors):
            q.box('rc_dark', 0, z0 + 0.3 + j * fh - 0.12, 0, q.L, 0.16, 0.05, ch=0)
    k.quad('concrete', V(x0, y0, z0 + H - 0.06), X, Y, x1 - x0, y1 - y0, dens=5)
    [
        q.box('concrete_dirty', -0.05, z0 + H - 0.08 + 0.01 * (f in 'SN'), -0.15, q.L + 0.1, 0.14, 0.22 + 0.01 * (f in 'SN'), ch=0)
        or q.quad(mat, 0, z0 + H - 0.5, 0, 0.01, 0.01, dens=0)
        for f, q in F.items()
    ]
    k.box(mat, V((x0 + x1) / 2 - 1.5, (y0 + y1) / 2 - 1.3, z0 + H - 0.5), 3, 2.6, 2.6, ch=0, dens=0)
    k.part = 'main'
    T = [box_tris((x0, y0, z0), (x1, y1, z0 + H))]
    k.collide(np.concatenate(T), 'concrete')


def west_wall(k):
    """西の端: 集合住宅、トタンの倉庫、もう 1 棟の集合住宅。"""
    block(k, -43, WC, -21.8, -7.0, 3, 'mortar_white', 'E', 61)
    x0, x1, y0, y1 = -46, WC, -6.4, 12.4
    F = faces(k, x0, x1, y0, y1)
    f = F['E']
    f.quad('siding_grey', 0, 1.0, 0, f.L, 7.4, dens=18, tag='metal', tint=0.5)
    f.quad('cblock', 0, 0, 0.04, f.L, 1.0, dens=30, tag='concrete', tint=0.5)
    f.box('concrete_dirty', 0, 1.0, 0, f.L, 0.06, 0.08, dens=20, ch=0.01)
    for u in np.arange(1.5, f.L - 2, 4.2):
        f.box('steel', u - 0.05, 5.3, 0, 2.1, 0.06, 0.06, ch=0)
        f.quad('frost', u, 5.36, 0.03, 2.0, 1.0, dens=0)
        [f.box('steel', u + i * 0.5, 5.36, 0.03, 0.035, 1.0, 0.03, ch=0) for i in range(5)]
    for u in np.arange(0, f.L, 3.1):
        f.box('steel', u, 1.0, 0.0, 0.14, 7.4, 0.05, ch=0, along=1)
    k.part = 'mid'
    [F[g].quad('siding_grey', 0, 0, 0, F[g].L, 8.4, dens=4, tint=0.5) for g in 'SNW']
    k.part = 'main'
    closure(k, (WC, y0), (WC, y1), 8.4)
    k.part = 'mid'
    roof_far(k, x0, x1, y0, y1, 8.4, 'gable', 'y', 'siding_grey', 0.4, 0.2, 3, 'tin_brown')
    k.part = 'main'
    block(k, -42, WC, 13.0, 27.6, 3, 'mortar_beige', 'E', 62)
    for y0, y1 in ((-7.0, -6.4), (12.4, 13.0), (27.6, NC)):
        blockwall(k, (WC + 0.02, y0 - 0.05), (WC + 0.02, y1 + 0.05), h=2.6 if y1 < 20 else 2.2, sukashi=False)
        closure(k, (WC - 0.02, y0), (WC - 0.02, y1), 10)
    closure(k, (WC - 0.02, -26.6), (WC - 0.02, -21.8), 10)
    closure(k, (WC - 0.02, SC), (WC - 0.02, -26.6), 10)
    n = 9
    y0 = -26.9  # 通りの西の端は工事の囲い
    for i in range(n):
        k.box('paint_white', V(WC - 0.03, y0 + i * 0.585, 0.05), 0.035, 0.575, 2.95, ch=0.004, dens=24, along=2, tint=0.4 + 0.3 * (i % 2))
        k.box('paint_white', V(WC + 0.005, y0 + i * 0.585 + 0.27, 0.05), 0.02, 0.03, 2.95, ch=0)
    for z in (0.6, 1.6, 2.6):
        k.tube('steel', [V(WC - 0.10, y0, z), V(WC - 0.10, y0 + n * 0.585, z)], 0.024, 8)
    k.collide(box_tris((WC - 0.04, y0, 0), (WC + 0.01, y0 + n * 0.585, 3.0)), 'metal')
    for y in (-26.0, -25.0, -24.0, -23.1):
        k.lathe('paint_yellow', [(0, 0), (0.20, 0), (0.20, 0.03), (0.13, 0.04), (0.035, 0.68), (0, 0.69)], (-30.75, y, 0.003), 16)
        k.lathe('paint_white', [(0.098, 0.22), (0.075, 0.35)], (-30.75, y, 0.008), 16)
        k.collide(box_tris((-30.85, y - 0.1, 0), (-30.65, y + 0.1, 0.5)), 'metal')


def south_wall(k):
    """南の端: 学校と集合住宅。手前に金網の柵。"""
    block(k, -16, 24, -53, SC - 0.4, 3, 'rc', 'N', 63, kind='school', fh=3.4)
    block(k, -44, -18.5, -52, SC - 0.1, 3, 'mortar_yellow', 'N', 64)
    block(k, 26.5, 46, -52, SC - 0.1, 3, 'mortar_grey', 'N', 65)
    k.part = 'main'
    decal(k, 'clock', V(4.0 + 1.0, SC - 0.36, 9.3), -X, Z, 1.5, 1.5)
    a, b = V(WC - 0.3, SC, 0), V(EC + 0.3, SC, 0)
    k.quad('concrete_dirty', b + Y * 0.06, -X, Z, b[0] - a[0], 0.5, dens=24, tint=0.5)
    k.box('concrete_dirty', a + V(0, -0.08, 0.5), b[0] - a[0], 0.16, 0.06, ch=0.01, dens=20)
    closure(k, a[:2], b[:2], 11.5)
    for x in np.arange(a[0] + 1, b[0], 2.0):
        k.tube('paint_green', [V(x, SC, 0.5), V(x, SC, 2.9)], 0.028, 8)
    for z in (0.62, 1.75, 2.88):
        k.tube('paint_green', [V(a[0], SC, z), V(b[0], SC, z)], 0.018, 6, size=0.09)
    n = int((b[0] - a[0]) / 0.16)
    s = np.arange(n) * 0.16 + a[0]  # 金網（粗い菱目）
    for i in range(0, n, 1):
        for sg in (1, -1):
            x = s[i]
            k.box(
                'steel',
                V(x, SC - 0.003, 0.6),
                0.006,
                3.2 * 0.72,
                0.006,
                eu=unit(V(1, 0, -0.7 * sg)),
                ev=unit(V(0.7 * sg, 0, 1)),
                ch=0,
                tint=0.35,
            )


def town_mid(k):
    """範囲のすぐ外の家。"""
    G = np.random.default_rng(31)
    M = ('mortar_white', 'mortar_beige', 'mortar_grey', 'planks_dark', 'yakisugi', 'mortar_yellow')
    z1 = 6.5
    L = [
        (45, 53, -39, -30, z1),
        (45.5, 54, -27, -18, z1),
        (45, 53, -15, -6, z1),
        (45.3, 54, -3, 6.5, z1),
        (45, 53.5, 9, 18, z1),
        (45.6, 54, 21, 30, z1),
        (45, 53, 33, 42, z1),
        (-60, -51, -22, -12, 0),
        (-61, -51, -8, 2, 0),
        (-60, -52, 5, 15, 0),
        (-61, -52, 18, 28, 0),
        (-44, -34.5, 30, 39.5, 0),
        (-45, -35, 41.5, 50, 0),
        (-56, -47, 31, 41, 0),
        (-47, -38, -36, -27.5, 0),
        (-60, -51, -37, -27, 0),
    ]
    k.part = 'mid'
    for i, (x0, x1, y0, y1, z) in enumerate(L):
        m = M[(i * 5 + 1) % 6]
        two = i % 4 != 2
        zw = 5.65 if two else 3.0
        O = {}
        k.dz = z
        k.bare = 0
        for f, W in (('S', x1 - x0), ('N', x1 - x0), ('E', y1 - y0), ('W', y1 - y0)):
            O[f] = [('sash', u, zz, 1.7, 1.15) for zz in ((1.0, 3.7) if two else (1.0,)) for u in (1.2, W - 3.2) if G.random() < 0.8]
        with k.ghost():
            walls(
                k,
                x0,
                x1,
                y0,
                y1,
                zw,
                m,
                O,
                band=(2.98,) if two and m.startswith('mortar') else None,
                corner=None if m.startswith('mortar') else 'beam',
                dens=10,
            )
        roof_far(
            k,
            x0,
            x1,
            y0,
            y1,
            zw,
            'hip' if i % 3 == 0 else 'gable',
            'y' if i % 2 else 'x',
            m,
            0.55,
            dens=8,
            mat='kawara_far' if i % 3 else 'kawara_far_b',
        )
        k.dz = 0
        k.bare = 99.0
    k.part = 'main'


def far(k):
    """屋根から見える町並み。"""
    G = np.random.default_rng(77)
    k.part = 'far'
    M = ('fw_white', 'fw_beige', 'fw_grey', 'fw_dark', 'fw_yellow', 'fw_white')
    for ix in range(-14, 16):
        for iy in range(-15, 11):
            cx, cy = ix * 12.2 + (6 if iy % 2 else 0), iy * 13.4 - 1.5
            hill = 6.5 if cx > 44 else 0.0
            if -66 < cx < 59 and -58 < cy < 62 or cy > 58 or G.random() < 0.10:
                continue
            r = np.hypot(cx, cy)
            if r > 175:
                continue
            k.dz = hill
            w, d = G.uniform(7, 9.6), G.uniform(8, 10.8)
            cx += G.uniform(-1, 1)
            cy += G.uniform(-1, 1)
            m = M[G.integers(6)]
            x0, x1, y0, y1 = cx - w / 2, cx + w / 2, cy - d / 2, cy + d / 2
            apt = r > 75 and G.random() < 0.05
            z = G.choice([2.9, 5.6, 5.6, 5.8]) if not apt else 3 * G.integers(3, 6)
            for f, g in faces(k, x0, x1, y0, y1).items():
                k.quad(m, g.P(0, 0), g.eu, Z, g.L, z, dens=1.2, tint=0.5)
                for zz in np.arange(1.0, z - 1.4, 2.75):
                    for u in np.arange(1.0, g.L - 1.8, 2.7 if apt else 3.3):
                        if G.random() < 0.75:
                            g.quad('fw_frame', u - 0.05, zz - 0.05, 0.015, 1.7, 1.2, dens=0, tint=0.3)
                            [g.quad('fw_glass', u + 0.83 * q, zz, 0.03, 0.77, 1.1, dens=0) for q in (0, 1)]
            if apt:
                k.quad('fw_floor', (x0, y0, z), X, Y, w, d, dens=1.2)
                [
                    k.box('fw_floor', *b, ch=0.0, dens=0)
                    for b in (
                        ((x0 - 0.1, y0 - 0.1, z - 0.1), w + 0.2, 0.15, 0.8),
                        ((x0 - 0.1, y1 - 0.05, z - 0.1), w + 0.2, 0.15, 0.8),
                        ((x0 - 0.1, y0, z - 0.1), 0.15, d, 0.8),
                        ((x1 - 0.05, y0, z - 0.1), 0.15, d, 0.8),
                    )
                ]
                k.box('fw_white', (cx - 1.4, cy - 1.4, z), 2.8, 2.8, 2.4, dens=0)
            else:
                roof_far(
                    k,
                    x0,
                    x1,
                    y0,
                    y1,
                    z,
                    'hip' if G.random() < 0.35 else 'gable',
                    'x' if G.random() < 0.5 else 'y',
                    m,
                    dens=1.2,
                    mat='kawara_far' if G.random() < 0.8 else 'kawara_far_b',
                )
            if G.random() < 0.22 and r < 125:
                k.prop('tree_far', cx + w / 2 + 1.6, cy + G.uniform(-3, 3), 0, G.uniform(0, 6), G.uniform(0.9, 1.5), False)
    k.dz = 0.0
    for x in np.arange(-150, 151, 30.0):
        for y in (-78, -110):
            k.tube('fw_floor', [V(x, y, 0), V(x, y, 9)], np.array([0.16, 0.1]), 8)
            k.beam('steel', V(x - 0.7, y, 8.6), V(x + 0.7, y, 8.6), 0.08, 0.08)
            [k.wire((x + s, y, 8.7), (x + 30 + s, y, 8.7), 0.5, 0.012, n=7) for s in (-0.6, 0.6)]
    H = np.random.default_rng(3)
    n = 64
    a = np.linspace(-0.15, np.pi + 0.15, n)  # 北に連なる山
    for R, h0, h1 in ((150, 16, 44), (230, 30, 74)):
        e = np.convolve(H.random(n + 8), np.ones(9) / 9, 'valid')
        h = h0 + (h1 - h0) * (e - e.min()) / np.ptp(e) * np.sin(np.clip(a, 0, np.pi)) ** 0.6
        P = np.concatenate(
            [np.stack([np.cos(a) * R, np.sin(a) * R + 30, 0 * a - 2], 1), np.stack([np.cos(a) * (R + 40), np.sin(a) * (R + 40) + 30, h], 1)]
        )
        i = np.arange(n - 1)
        k.add(
            'mountain',
            'V',
            P,
            unit(np.concatenate([np.stack([-np.cos(a), -np.sin(a), 0 * a + 0.8], 1)] * 2)),
            P[:, :2] * 0.02 * 8,
            None,
            np.concatenate([np.stack([i, i + n, i + n + 1], 1), np.stack([i, i + n + 1, i + 1], 1)]),
            0.5,
            0.5,
        )
    k.quad('gravel', (-280, -280, -0.06), X, Y, 560, 560, dens=0.5)
    k.part = 'main'


def build(k):
    for f in (cliffs, west_wall, south_wall, town_mid, far):
        f(k)
