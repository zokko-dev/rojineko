"""商店街「ねこまち通り」。x 23.3〜28.1 を南北に通る。西側の店は朝日を正面に受け、東側の店の裏は崖下の細道。
どの店も、箱や自販機 → 日よけ・庇 → 庇の上の看板 → 屋根と登れる。"""

import numpy as np
from kit import X, Y, Z, V, grid_tris, unit
from parts import *
from fittings import *
from homes import house, verge, garden

WX0, WX1, EX0, EX1 = 17.1, 23.3, 28.1, 35.8


def shop(
    k,
    side,
    y0,
    y1,
    zw,
    wall,
    roofs,
    front,
    upper=(),
    rear=(),
    sides=None,
    seed=0,
    corner=None,
    tag='concrete',
    band=None,
    base=0.12,
    dens=None,
):
    box = (WX0, WX1, y0, y1) if side == 'W' else (EX0, EX1, y0, y1)
    f, r = ('E', 'W') if side == 'W' else ('W', 'E')
    O = {f: [*front, *upper], r: list(rear), 'N': [], 'S': []}
    O.update(sides or {})
    k.shop = True
    F = house(k, box, zw, wall, roofs, O, seed, corner, band, base, f, tag, False, dens or {f: 44, r: 24, '*': 18})
    k.shop = False
    return F[f], F[r], F


def facade(k, f, z0, z1, mat, u0=0.0, u1=None, t=0.16, holes=(), cap='concrete_dirty', dens=40):
    """看板建築の立ち上がり。屋根を隠す薄い壁で、上に乗れる。"""
    u1 = u1 or f.L
    f.quad(mat, u0, z0, 0.03, u1 - u0, z1 - z0, dens=dens, tag='concrete', tint=0.5, uvo=(u0, z0), holes=holes)
    k.quad(
        mat,
        f.P(u1, z0, 0.03 - t),
        -f.eu,
        Z,
        u1 - u0,
        z1 - z0,
        dens=20,
        tag='concrete',
        tint=0.5,
        holes=[(u1 - u0 - h[1], u1 - u0 - h[0], h[2], h[3]) for h in holes],
    )
    for u, n in ((u0, 1), (u1, -1)):
        k.quad(mat, f.P(u - 0.004 * n, z0, 0.03 - t if n > 0 else 0.03), f.n * n, Z, t, z1 - z0, dens=20, tint=0.5, tag='concrete')
    f.box(cap, u0 - 0.02, z1, -t + 0.01, u1 - u0 + 0.04, 0.06, t + 0.05, ch=0.012, dens=30, tag='concrete', along=0)
    k.foothold(*f.P((u0 + u1) / 2, z1 + 0.06, -0.03))
    k.foothold(*f.P(u0 + 0.5, z1 + 0.06, -0.03))


def windows(z, us, w=1.6, h=1.15, kind='sash', **e):
    return [(kind, u, z, w, h, e) for u in us]


def rack(k, f, u, w, d0, z, seed, kinds=('apple', 'yuzu', 'onion', 'potato')):
    """八百屋の段々の台。"""
    g = np.random.default_rng(seed)
    C = ['y1', 'y2', 'y3', 'y4']
    for j, (d, zz) in enumerate(((d0, z), (d0 - 0.42, z + 0.20), (d0 - 0.84, z + 0.40))):
        f.box('planks_grey', u, zz - 0.03, d - 0.20, w, 0.03, 0.42, ch=0.004, along=0, dens=30, tag='wood')
        f.box('planks_grey', u, max(zz - 0.17, 0.05), d + 0.20, w, 0.14, 0.02, ch=0.003, along=0)
        for x in (u + 0.03, u + w - 0.09):
            f.box('beam', x, 0.05, d - 0.15, 0.06, zz - 0.08, 0.06, ch=0, along=1)
        n = int(w / 0.46)
        for i in range(n):
            q = u + 0.25 + (w - 0.5) * i / max(n - 1, 1)
            p = f.P(q, zz, d)
            r = g.random()
            yaw = np.arctan2(f.eu[1], f.eu[0])
            if r < 0.70:
                produce(k, p[0], p[1], zz, kinds[(i + j) % len(kinds)], 10, seed * 31 + i * 7 + j, yaw)
            elif r < 0.85:
                [k.put('cabbage', p + f.eu * a + f.n * b, size=0.085) for a, b in ((-0.11, -0.05), (0.10, -0.06), (0, 0.09))]
            else:
                [daikon(k, p + f.eu * (a - 0.1) - f.n * 0.15 + Z * 0.04, f.n) for a in (0, 0.08, 0.16, 0.24)]
            if g.random() < 0.7:
                decal(k, C[g.integers(4)], f.P(q - 0.1, zz + 0.10, d + 0.19), f.eu, unit(Z - f.n * 0.3), 0.22, 0.14)
                decal(k, 'y1', f.P(q + 0.12, zz + 0.10, d + 0.188), -f.eu, unit(Z - f.n * 0.3), 0.22, 0.14)


def west_side(k):
    # W1 喫茶店。角に立つタイル張りの看板建築
    k.label = '茶とら'
    f, r, F = shop(
        k,
        'W',
        -21.9,
        -15.0,
        5.0,
        'mortar_brown',
        ('hip', 'x', dict(rmat='tin_grey', pitch=0.30, over=0.35)),
        [('glassfront', 2.6, 0.12, 3.7, 2.25, dict(goods='cans', waist=0.75, bars=0, curtain=0.28)), ('door', 0.7, 0.12, 1.3, 2.1)],
        windows(3.35, (1.0, 4.2)),
        windows(3.4, (1.2, 4.4), kind='frost', w=1.2, h=0.9),
        dict(S=[('glassfront', 1.2, 0.12, 3.6, 2.25, dict(goods=None, waist=0.75, bars=0, curtain=0.45)), *windows(3.35, (0.9, 3.9))]),
        41,
    )
    facade(k, f, 2.72, 6.1, 'ftile_brown', holes=[(u - 0.06, u + 1.66, 0.57, 1.84) for u in (1.0, 4.2)])
    g = F['S']
    facade(k, g, 2.72, 6.1, 'ftile_brown', holes=[(u - 0.06, u + 1.66, 0.57, 1.84) for u in (0.9, 3.9)])
    tiled_dado(k, f, 2.6, 3.7, 0.74, 'ftile_brown')
    awning(k, f, 2.5, 3.9, 2.95, 1.15, 0.42, ('cloth_green', 'cloth_cream'))
    awning(k, g, 1.1, 3.8, 2.95, 1.0, 0.40, ('cloth_green', 'cloth_cream'))
    signboard(k, f, 'cafe', 1.2, 4.98, 0.05, 0.07)
    vsign(k, f, 'v_cafe', 0.35, 3.1, 0.10)
    f.box('concrete_dirty', 0, 2.62, 0, 6.9, 0.10, 0.42, ch=0.01, dens=30, tag='concrete')
    g.box('concrete_dirty', 0, 2.62, 0, 6.2, 0.10, 0.42, ch=0.01, dens=30, tag='concrete')
    k.prop('aboard', 23.95, -20.0, 0.03, 1.75)
    k.prop('potplant_a', 23.8, -21.45, 0.03, 0.4)
    k.prop('potplant_b', 23.75, -15.35, 0.03, 1.0)
    k.prop('bench', 23.78, -17.7, 0.03, np.pi / 2, 1.0)
    k.put('goban', V(23.80, -17.7, 0.03), d=Y)  # 縁台の上の、打ちかけの碁盤（描くのは src/play/goban.ts）
    acshelf(k, r, 3.2, 2.7, 0.75)
    beercase(k, 17.6, -22.25, 2)
    # W2 八百屋。間口いっぱいに開いた店
    k.label = '三毛青果'
    f, r, F = shop(
        k,
        'W',
        -14.6,
        -8.3,
        4.75,
        'planks_dark',
        ('gable', 'y', dict(over=0.50, gover=0.12)),
        [('open', 0.35, 0.05, 5.6, 2.35, dict(depth=2.6))],
        [('koshi', 1.0, 3.35, 1.8, 0.95, dict(frame='planks_dark')), ('koshi', 3.6, 3.35, 1.8, 0.95, dict(frame='planks_dark'))],
        windows(3.2, (1.0, 4.0), h=1.0),
        seed=42,
        corner='beam',
        tag='wood',
    )
    skirt(k, f, 0.05, 6.25, 2.88, 1.05, pitch=0.26)
    signboard(k, f, 'yaoya', 0.55, 2.80, 0.80, 0.09, stand=True, feet=2.6)
    awning(k, f, 0.2, 5.9, 2.52, 1.75, 0.42, ('cloth_green', 'cloth_cream'), 0.33)
    rack(k, f, 0.5, 2.5, 0.75, 0.36, 3)
    rack(k, f, 3.3, 2.5, 0.75, 0.36, 4, ('potato', 'apple', 'yuzu', 'onion'))
    rack(k, f, 0.5, 1.9, -1.45, 0.42, 5)
    shelves(k, f, 2.9, 2.9, -2.22, 0.40, 2.0, 'cans')
    beercase(k, 21.4, -9.1, 3)
    beercase(k, 21.0, -13.7, 2, 1.5)
    k.prop('crate_w', 24.2, -8.9, 0.03, 1.6, 1.0)
    k.prop('crate_w', 24.22, -8.9, 0.37, 1.5, 0.9)
    produce(k, 24.22, -8.88, 0.69, 'apple', 12, 77, 1.5)
    k.prop('basket2', 24.5, -14.0, 0.03, 0, 1.6, False)
    flag(k, 24.55, -14.55, 'f_veg', 2.1, 0.3)
    k.prop('box', 24.1, -14.3, 0.03, 0.3)
    k.foothold(24.22, -8.9, 0.69)
    # W3 古本屋。平屋の板壁とトタン
    k.label = 'しっぽ書房'
    f, r, F = shop(
        k,
        'W',
        -8.0,
        -2.75,
        2.85,
        'planks_green',
        ('gable', 'y', dict(rmat='tin_brown', pitch=0.40, over=0.62, gover=0.14)),
        [
            ('glassfront', 0.45, 0.1, 2.7, 2.15, dict(goods='books', waist=0.40, bars=2, frame='planks_dark')),
            ('glassfront', 3.4, 0.1, 1.4, 2.15, dict(goods='books', waist=0.40, bars=2, frame='planks_dark')),
        ],
        (),
        windows(1.2, (1.6,), h=0.9, kind='frost'),
        seed=43,
        tag='wood',
        corner='beam',
    )
    signboard(k, f, 'book', 0.8, 2.80, 0.66, 0.08, stand=True, feet=2.62)
    vsign(k, f, 'v_book', 5.0, 1.25, 0.08)
    for y, m in ((-7.0, 2), (-5.75, 2)):
        for j in range(m):
            z = 0.34 + 0.30 * j
            k.box('planks_grey', V(23.42, y - 0.5, z - 0.03), 0.30 - 0.05 * j, 1.0, 0.03, ch=0.003)
            decal(k, 'books', V(23.44 + 0.24 - 0.05 * j, y - 0.48, z), Y, Z, 0.96, 0.22, crop=(0.1 * j, 0.1 * j + 0.6))
            k.box('planks_grey', V(23.42, y - 0.5, z), 0.02, 1.0, 0.25, ch=0.003)
            k.gadget('books', V(23.68 - 0.05 * j, y, z), X, 0.96, 0.22, 0.2)
        [
            k.box('beam', V(23.42 + 0.24 * a, y - 0.5 + 0.96 * b, 0.03), 0.04, 0.04, 0.86 if a == 0 else 0.34, ch=0)
            for a in (0, 1)
            for b in (0, 1)
        ]
        k.collide(box_tris((23.42, y - 0.5, 0.05), (23.72, y + 0.5, 0.60)), 'wood')
        k.foothold(23.6, y, 0.60)
    beercase(k, 23.75, -3.2, 4)
    k.prop('stool', 23.75, -4.3, 0.03, 0.2)
    # W4 理容室。水色の外壁
    k.label = 'はちわれ'
    f, r, F = shop(
        k,
        'W',
        -1.15,
        5.1,
        4.95,
        'mortar_blue',
        ('gable', 'y', dict(rmat='kawara_brown', over=0.50, gover=0.14)),
        [
            ('glassfront', 0.6, 0.1, 3.0, 2.2, dict(goods=None, waist=0.85, bars=0, curtain=0.35, frame='paint_white')),
            ('door', 4.3, 0.1, 1.3, 2.1),
        ],
        windows(3.4, (0.9, 3.9)),
        windows(3.4, (1.0, 4.0), h=1.0),
        dict(S=windows(3.4, (2.0,), h=1.0)),
        44,
        corner='paint_white',
    )
    canopy(k, f, 0.1, 6.1, 2.78, 1.05, 'tin_blue')
    signboard(k, f, 'barber', 0.8, 2.76, 0.74, 0.08, 'paint_white', stand=True, feet=2.62)
    tiled_dado(k, f, 0.6, 3.0, 0.84, 'ftile_white')
    c = f.P(3.95, 1.35, 0.16)
    R = __import__('signs').rect('pole')
    th = np.linspace(0, 2 * np.pi, 17)
    P = np.concatenate([c + np.stack([np.cos(th) * 0.085, np.sin(th) * 0.085, np.full(17, h)], 1) for h in (0, 0.60)])
    N = np.tile(np.stack([np.cos(th), np.sin(th), 0 * th], 1), (2, 1))
    U = np.concatenate([np.stack([R[0] + (R[2] - R[0]) * th / (2 * np.pi), np.full(17, v)], 1) for v in (R[1], R[3])])
    k.add('signs', 'V', P, N, U, None, grid_tris(1, 16), 0.5)
    [
        k.lathe(
            'stainless',
            [(0, 0), (0.10, 0), (0.10, 0.06), (0.06, 0.11), (0, 0.12)]
            if s > 0
            else [(0, -0.12), (0.06, -0.11), (0.10, -0.06), (0.10, 0), (0, 0)],
            c + Z * (0.6 if s > 0 else 0),
            16,
        )
        for s in (1, -1)
    ]
    k.beam('stainless', c + Z * 0.3 - X * 0.16, c + Z * 0.3, 0.05, 0.5, ch=0.004)
    vending(k, 23.75, 4.75, np.pi / 2, 'vend2')
    k.prop('chair', 23.85, 1.0, 0.03, np.pi / 2 + 0.2)
    k.prop('potplant_b', 23.7, -0.75, 0.03, 2.0)
    # W5 金物屋。緑青の銅板を張った看板建築
    k.label = 'さび鉄金物店'
    f, r, F = shop(
        k,
        'W',
        5.4,
        11.3,
        4.85,
        'planks_grey',
        ('gable', 'y', dict(rmat='tin_green', pitch=0.36, over=0.30, gover=0.12)),
        [
            ('glassfront', 0.4, 0.1, 2.5, 2.25, dict(goods='cans', waist=0.38, bars=1)),
            ('open', 3.1, 0.06, 2.4, 2.30, dict(depth=1.9, inner='planks_dark')),
        ],
        windows(3.42, (0.9, 3.4), h=1.1),
        windows(3.3, (1.0, 3.7), h=1.0),
        seed=45,
        tag='wood',
    )
    facade(k, f, 2.72, 5.85, 'dohan', holes=[(u - 0.06, u + 1.66, 0.64, 1.86) for u in (0.9, 3.4)])
    f.box('dohan', -0.02, 2.60, 0, 5.94, 0.14, 0.55, ch=0.01, dens=30, tag='tin', along=0)
    f.box('dohan', -0.02, 5.10, 0.03, 5.94, 0.10, 0.12, ch=0.01, dens=0)
    signboard(k, f, 'hard', 0.45, 2.80, 0.30, 0.08, stand=True, feet=2.7)
    awning(k, f, 0.2, 5.5, 2.55, 1.25, 0.40, ('cloth_navy',))
    [
        k.prop(n, 23.75 + dx, y, 0.03, a, s)
        for n, dx, y, a, s in (
            ('tub', 0.05, 6.0, 0, 1.0),
            ('bucket', 0.0, 6.7, 1, 1.0),
            ('bucket', 0.3, 6.95, 2, 0.9),
            ('can', 0.1, 7.45, 1.6, 1.0),
            ('trashcan', 0.1, 10.9, 0.3, 1.0),
        )
    ]
    k.prop('ladder', 23.60, 8.0, 0.03, 1.5)
    [k.prop('broom', 22.4, 9.0 + i * 0.28, 0.06, -np.pi / 2, 1.0, False) for i in range(3)]
    k.prop('box', 22.0, 9.6, 0.06, 0.2)
    beercase(k, 22.0, 10.4, 2)
    shelves(k, f, 3.15, 1.5, -1.52, 0.35, 2.05, 'cans', 0.34)
    # W6 パン屋。平屋に立ち上がり看板
    k.label = 'こむぎ猫'
    f, r, F = shop(
        k,
        'W',
        11.6,
        16.4,
        3.0,
        'mortar_pink',
        ('shed', 'W', dict(rmat='tin_grey', pitch=0.12, over=0.30, gover=0.12, gwall='mortar_pink')),
        [
            ('glassfront', 0.5, 0.1, 2.4, 2.2, dict(goods=None, waist=0.70, bars=0, frame='planks_new')),
            ('glassfront', 3.2, 0.1, 1.1, 2.2, dict(goods=None, waist=0.9, bars=1, frame='planks_new', n=1)),
        ],
        (),
        windows(1.3, (1.5,), h=0.9, kind='frost'),
        seed=46,
    )
    facade(k, f, 2.72, 4.35, 'mortar_pink')
    signboard(k, f, 'bread', 0.4, 3.35, 0.04, 0.07, 'planks_new')
    awning(k, f, 0.35, 4.1, 2.70, 1.05, 0.40, ('cloth_red', 'cloth_cream'), 0.28)
    for j, zz in enumerate((0.86, 1.12)):
        f.box('planks_new', 0.55, zz - 0.03, -0.55 - 0.25 * j, 2.3, 0.03, 0.32, ch=0, ao=0.6)
        for i in range(9):
            p = f.P(0.75 + i * 0.24, zz, -0.40 - 0.25 * j)
            k.lathe('breadcol', [(0, 0), (0.075, 0.01), (0.085, 0.045), (0.06, 0.085), (0, 0.10)], p, 10)
    k.prop('aboard', 24.05, 15.8, 0.03, 1.4)
    k.prop('planter1', 23.65, 13.3, 0.03, np.pi / 2)
    [k.prop('periwinkle_%d' % (i + 1), 23.65, 13.0 + i * 0.12, 0.30, i, 1.1, False) for i in range(5)]
    k.prop('chair', 23.8, 14.6, 0.03, np.pi / 2 - 0.3)
    beercase(k, 23.7, 16.1, 2)
    # W7 角の写真館。鉄筋の 2 階建て、屋上に出られる
    k.label = 'ひげ写真館'
    y0, y1 = 16.7, 22.3
    F = walls(
        k,
        WX0,
        WX1,
        y0,
        y1,
        5.6,
        'rc',
        dict(
            E=[
                ('glassfront', 0.5, 0.1, 2.4, 2.2, dict(goods=None, waist=0.45, bars=0, frame='alu', curtain=0.5)),
                ('glassfront', 3.5, 0.1, 1.5, 2.2, dict(goods=None, waist=0.3, bars=0, frame='alu', n=2, curtain=0.62)),
                *windows(3.3, (0.6, 3.3), h=1.35),
            ],
            N=[('frost', 1.4, 1.5, 1.2, 0.9), *windows(3.3, (0.8, 3.8), h=1.35)],
            W=windows(3.4, (1.8,), h=1.0),
        ),
        base=0.12,
        tag='concrete',
        dens={'E': 40, 'N': 34, '*': 18},
    )
    f, g = F['E'], F['N']
    roof_flat(k, WX0, WX1, y0, y1, 5.6, 0.62, mat='rc')
    f.quad('ftile_white', 0, 0.12, 0.012, 5.6, 2.5, dens=36, holes=[(0.44, 2.96, 0, 2.2), (3.44, 5.06, 0, 2.2)], tint=0.5)
    f.box('rc', -0.02, 2.74, 0, 5.64, 0.14, 0.95, ch=0.012, dens=34, tag='concrete', along=0)
    g.box('rc', 0, 2.74, 0, 6.2, 0.14, 0.55, ch=0.012, dens=30, tag='concrete', along=0)
    signboard(k, f, 'photo', 0.5, 2.90, 0.74, 0.08, 'paint_black', stand=True, feet=2.88)
    vsign(k, g, 'v_photo', 0.5, 3.1, 0.08, 'paint_black')
    k.foothold(*f.P(1.0, 2.88, 0.5))
    k.foothold(*f.P(4.0, 2.88, 0.5))
    k.cbox('rc', (19.2, 20.6, 5.6), (2.0, 1.8, 2.1), dens=20, tag='concrete', ch=0.02)
    k.box('rc', (18.1, 19.6, 7.7), 2.2, 2.0, 0.12, dens=20, tag='concrete', ch=0.01)
    [k.cbox('steel', (21.6 + a * 0.5, 18.0 + b * 0.5, 5.6), (0.06, 0.06, 0.9)) for a in (-1, 1) for b in (-1, 1)]
    k.lathe('steelgrey', [(0, 0.9), (0.62, 0.9), (0.62, 1.95), (0.55, 2.05), (0, 2.12)], (21.6, 18.0, 5.6), 22)
    k.collide(box_tris((21.1, 17.5, 6.5), (22.1, 18.5, 7.65)), 'metal')
    k.prop('ac1', 19.0, 17.1, 5.62, np.pi)
    k.foothold(19.0, 17.1, 6.23)
    beercase(k, 23.7, 21.6, 3)
    postbox_round(k, 23.75, 22.05 - 5.0)


def east_side(k):
    # E1 和菓子屋。黒漆喰の土蔵造り
    k.label = 'またたび堂'
    f, r, F = shop(
        k,
        'E',
        -21.9,
        -15.2,
        4.95,
        'shikkui_black',
        ('gable', 'y', dict(over=0.52, gover=0.30, pitch=0.48, gwall='shikkui_black')),
        [
            ('glassfront', 0.6, 0.1, 2.9, 2.2, dict(goods='cans', waist=0.42, bars=1)),
            ('glassfront', 4.0, 0.1, 2.0, 2.2, dict(goods=None, waist=0.5, bars=2, n=2, curtain=0.0)),
        ],
        [('koshi', 1.0, 3.4, 1.7, 0.95, dict(frame='planks_dark')), ('koshi', 4.0, 3.4, 1.7, 0.95, dict(frame='planks_dark'))],
        windows(3.3, (1.0, 4.0)),
        dict(
            S=[
                ('koshi', 1.2, 1.1, 1.7, 1.1, dict(frame='planks_dark')),
                ('koshi', 4.4, 1.1, 1.7, 1.1, dict(frame='planks_dark')),
                ('koshi', 2.8, 3.4, 1.8, 0.9, dict(frame='planks_dark')),
            ]
        ),
        51,
        corner='shikkui_black',
    )
    g = F['S']
    [q.quad('shikkui', 0, 2.95, 0.008, q.L, 0.26, dens=30) for q in (f, g)]
    [q.quad('ftile_white', 0.0, 0.13, 0.010, 0.55 if q is f else 0.9, 1.0, dens=30, tint=0.5) for q in (f, g)]
    skirt(k, f, 0.05, 6.65, 2.92, 1.10, pitch=0.28)
    skirt(k, g, 0.05, 7.6, 2.92, 0.85)
    signboard(k, f, 'sweets', 1.1, 2.80, 0.82, 0.10, stand=True, feet=2.62)
    noren(k, f, 'n_sweets', 4.05, 2.12, 3)
    k.prop('bench', 27.68, -18.1, 0.03, -np.pi / 2)
    k.cbox('paint_red', (27.70, -18.1, 0.50), (0.36, 1.10, 0.012), ch=0)
    pots(k, 27.8, -21.6, ['potplant_b', 'claypot'], 0.5)
    pots(k, 27.8, -15.7, ['potplant_a'], 0.5)
    lantern(k, f.P(0.35, 2.35, 0.28))
    lantern(k, f.P(6.3, 2.35, 0.28))
    k.prop('shrub4_a', 27.8, -21.1, 0.2, 0, 1.2, False)
    beercase(k, 36.3, -20.5, 3)
    # E2 肉屋。タイル張りの平屋に高い看板壁
    k.label = 'ぶち精肉店'
    f, r, F = shop(
        k,
        'E',
        -14.9,
        -9.6,
        3.05,
        'mortar_white',
        ('gable', 'x', dict(rmat='tin_grey', pitch=0.26, over=0.14, gover=0.10)),
        [
            ('glassfront', 0.5, 0.1, 2.7, 2.2, dict(goods=None, waist=0.95, bars=0, frame='stainless')),
            ('glassfront', 3.6, 0.1, 1.3, 2.2, dict(goods=None, waist=0.3, bars=0, frame='stainless', n=1)),
        ],
        (),
        windows(1.3, (1.6,), h=0.9, kind='frost'),
        seed=52,
    )
    facade(k, f, 2.62, 4.55, 'ftile_white')
    tiled_dado(k, f, 0.5, 2.7, 0.94, 'ftile_white')
    f.quad('ftile_white', 0.0, 0.13, 0.012, 0.48, 2.5, dens=30, tint=0.5)
    f.quad('ftile_white', 4.92, 0.13, 0.012, 0.38, 2.5, dens=30, tint=0.5)
    signboard(k, f, 'meat', 0.35, 3.45, 0.04, 0.08, 'paint_white')
    awning(k, f, 0.3, 4.7, 2.72, 1.0, 0.36, ('cloth_red', 'cloth_cream', 'cloth_cream'), 0.22)
    decal(k, 'p3', f.P(3.95, 1.35, -0.02), f.eu, Z, 0.42, 0.30)
    [k.box('stainless', f.P(0.6 + i * 0.86, 1.02, -0.72), 0.78, 0.46, 0.03, eu=f.eu, ev=f.n, en=Z, ch=0.004, ao=0.8) for i in range(3)]
    [
        k.lathe(
            'meatred' if (i + j) % 3 else 'breadcol',
            [(0, 0), (0.05, 0.004), (0.055, 0.025), (0.03, 0.045), (0, 0.05)],
            f.P(0.72 + i * 0.19, 1.05, -0.62 + 0.14 * j),
            9,
        )
        for i in range(13)
        for j in range(2)
    ]
    vending(k, 27.68, -10.2, -np.pi / 2, 'vend1')
    beercase(k, 36.4, -12.0, 2)
    acground(k, r, 1.0)
    # E3 魚屋。青い金属屋根と波板の壁
    k.label = 'くつした'
    f, r, F = shop(
        k,
        'E',
        -9.3,
        -3.2,
        4.55,
        'siding_grey',
        ('gable', 'y', dict(rmat='tin_blue', pitch=0.36, over=0.50, gover=0.14)),
        [('open', 0.3, 0.04, 5.5, 2.40, dict(depth=2.4, inner='ftile_white', frame='steel'))],
        windows(3.25, (0.9, 3.7), h=1.0),
        windows(3.2, (1.0,), h=1.0),
        dict(N=windows(3.2, (2.0,), h=1.0, kind='frost', w=1.2)),
        53,
        dens={'W': 40, 'N': 30, '*': 18},
    )
    canopy(k, f, 0.05, 6.05, 2.86, 1.15, 'tin_blue', 0.20)
    signboard(k, f, 'fish', 0.55, 2.76, 0.86, 0.08, 'paint_blue', stand=True, feet=2.6)
    awning(k, f, 0.3, 5.4, 2.50, 1.5, 0.32, ('cloth_navy', 'cloth_cream', 'cloth_navy'), 0.45)
    for i in range(3):
        c = f.P(1.2 + i * 1.75, 0, 0.35)
        k.cbox('stainless', c + Z * 0.44, (0.62, 1.5, 0.04), ch=0.004, dens=0, tag='metal')
        [k.cbox('steel', c + V(a * 0.26, b * 0.68, 0.04), (0.04, 0.04, 0.42)) for a in (-1, 1) for b in (-1, 1)]
        [styro(k, c + V(-0.03, -0.38 + 0.76 * j, 0.48), 5, i * 3 + j, -np.pi / 2) for j in (0, 1)]
        k.foothold(*(c + Z * 0.60))
    [styro(k, f.P(0.9 + i * 0.66, 0.05, 0.98), 4, i + 20, -np.pi / 2) for i in range(2)]
    beercase(k, 29.9, -8.7, 3, 0, 5)
    k.prop('tub', 28.9, -3.9, 0.04, 0.4)
    vsign(k, f, 'v_fish', 0.12, 3.05, 0.12)
    flag(k, 27.55, -9.0, 'f_sale', 2.1, 0.5)
    noren(k, f, 'n_fish', 3.7, 2.40, 5)
    # 空き区画: 自転車置き場と自販機。崖下まで日が差しこむ
    y0, y1 = -3.05, 1.25
    [
        k.tube('steel', [V(x, y, 0), V(x, y, z)], 0.03, 10)
        or k.collide(box_tris((x - 0.03, y - 0.03, 0), (x + 0.03, y + 0.03, z)), 'metal')
        for x, z in ((30.0, 2.22), (34.6, 1.98))
        for y in (y1 - 1.75, y1 - 0.1)
    ]
    es = unit(V(-4.9, 0, 0.25))
    corrugated(k, V(34.75, y1 - 1.95, 2.00), Y, es, 1.95, 4.95, mat='tin')
    [k.beam('steel', V(30.0, y, 2.20), V(34.6, y, 1.965), 0.05, 0.05) for y in (y1 - 1.75, y1 - 0.1)]
    k.foothold(30.6, 0.2, 2.23)
    k.foothold(33.5, 0.2, 2.1)
    for i, m in enumerate(('paint_green', 'paint_red', 'paint_cream', 'paint_blue')):
        bicycle(k, 30.75 + i * 0.92, 0.35, 1.42 + 0.05 * (i % 2), m)
    vending(k, 28.75, 0.75, 0.0, 'vend1')
    vending(k, 28.75, -2.65, np.pi, 'vend2')
    k.prop('trashcan', 29.55, 0.85, 0.03, 1.0)
    k.prop('chair', 29.6, -2.6, 0.03, 2.6)
    beercase(k, 34.9, -2.4, 4)
    k.prop('hose', 31.5, -3.18, 1.0, np.pi, 1.0, False)
    verge(k, (30.0, -2.95), (35.5, -2.95), 14, 201, 0.2)
    verge(k, (36.2, 1.1), (30.5, 1.1), 10, 202, 0.2)
    k.prop('box', 34.2, -2.6, 0.03, 0.3)
    # E4 靴屋。シャッターが閉まっている
    k.label = 'くろ靴店'
    f, r, F = shop(
        k,
        'E',
        1.4,
        7.6,
        4.90,
        'siding_cream',
        ('gable', 'y', dict(over=0.50, gover=0.14)),
        [
            ('shutter', 0.5, 0.08, 3.0, 2.3, dict(mat='shutter_beige', paper='p3')),
            ('shutter', 3.75, 0.08, 1.9, 2.3, dict(mat='shutter_beige', up=0.42)),
        ],
        windows(3.35, (0.9, 3.8)),
        windows(3.3, (1.0, 4.0), h=1.0),
        dict(S=windows(3.3, (1.4, 4.6), h=1.0)),
        54,
        corner='siding_brown',
        dens={'W': 40, 'S': 32, '*': 18},
    )
    canopy(k, f, 0.1, 6.1, 2.86, 1.0, 'tin_brown')
    signboard(k, f, 'shoes', 0.6, 2.80, 0.70, 0.08, stand=True, feet=2.66)
    pots(k, 27.8, 2.4, ['claypot', 'potplant_c', 'claypot'], 0.36)
    acshelf(k, r, 3.0, 2.6, 0.8)
    beercase(k, 27.75, 6.9, 3)
    # E5 茶舗。瓦の平屋
    k.label = 'ひだまり茶舗'
    f, r, F = shop(
        k,
        'E',
        7.9,
        12.9,
        2.90,
        'mortar_yellow',
        ('gable', 'y', dict(rmat='kawara_silver', over=0.78, gover=0.14, pitch=0.46)),
        [
            ('glassfront', 0.4, 0.1, 2.6, 2.1, dict(goods='cans', waist=0.42, bars=2)),
            ('glassfront', 3.25, 0.1, 1.35, 2.1, dict(goods=None, waist=0.5, bars=2, n=2)),
        ],
        (),
        windows(1.2, (1.4,), h=0.9, kind='frost'),
        seed=55,
        corner='beam',
        tag='wood',
    )
    signboard(k, f, 'tea', 0.4, 2.70, 0.82, 0.09, stand=True, feet=2.6)
    noren(k, f, 'n_tea', 3.1, 2.06, 6)
    windbell(k, f.P(5.7, 2.60, 0.72), f.eu, 0.55)  # 横に積んだ箱から跳べば、前足が届く
    k.prop('bench', 27.75, 9.6, 0.03, -np.pi / 2)
    k.prop('potplant_a', 27.75, 12.4, 0.03, 2.0)
    vsign(k, f, 'v_tea', 0.18, 0.95, 0.10)
    k.lathe('planks_new', [(0, 0), (0.24, 0), (0.28, 0.32), (0.27, 0.62), (0.23, 0.68), (0, 0.68)], (27.75, 11.4, 0.03), 18)
    [k.lathe('straw', [(0.285, z), (0.295, z + 0.03), (0.285, z + 0.06)], (27.75, 11.4, 0.03), 18) for z in (0.18, 0.42)]
    k.collide(box_tris((27.55, 11.2, 0), (27.95, 11.6, 0.71)), 'wood')
    k.foothold(27.75, 11.4, 0.71)
    # E6 米屋。角の大きな町家
    k.label = 'みけ米店'
    f, r, F = shop(
        k,
        'E',
        14.5,
        22.0,
        5.05,
        'planks_dark',
        ('gable', 'y', dict(over=0.55, gover=0.36, gwall='shikkui')),
        [
            ('open', 0.5, 0.05, 3.2, 2.35, dict(depth=2.4, inner='planks_brown')),
            ('glassfront', 4.1, 0.1, 2.8, 2.25, dict(goods='cans', waist=0.42, bars=1)),
        ],
        [('koshi', 0.9, 3.4, 2.2, 1.0, dict(frame='planks_dark')), ('koshi', 4.4, 3.4, 2.2, 1.0, dict(frame='planks_dark'))],
        windows(3.3, (1.0, 4.8), h=1.0),
        dict(
            N=[
                ('koshi', 1.2, 1.1, 1.7, 1.1, dict(frame='planks_dark')),
                ('koshi', 4.6, 1.1, 1.7, 1.1, dict(frame='planks_dark')),
                ('koshi', 2.8, 3.4, 1.8, 1.0, dict(frame='planks_dark')),
            ]
        ),
        56,
        corner='beam',
        tag='wood',
        dens={'W': 42, 'N': 34, '*': 18},
    )
    g = F['N']
    [
        q.quad('shikkui', 0, 3.05, 0.012, q.L, 1.95, dens=34, tint=0.5, holes=[(h[0] - 0.04, h[1] + 0.04, 0.31, 1.42) for h in hs])
        for q, hs in ((f, ((0.9, 3.1), (4.4, 6.6))), (g, ((2.8, 4.6),)))
    ]
    skirt(k, f, 0.05, 7.45, 2.95, 1.10, pitch=0.28)
    skirt(k, g, 0.05, 7.6, 2.95, 0.85)
    signboard(k, f, 'rice', 0.9, 2.82, 0.82, 0.10, stand=True, feet=2.64)
    vsign(k, f, 'v_rice', 7.0, 3.1, 0.12)
    G = np.random.default_rng(4)
    for i in range(3):
        for j in range(3 - i):
            c = V(29.9, 20.9 - 0.62 * j - 0.31 * i, 0.05 + 0.20 * i)
            k.cbox('straw', c, (0.80, 0.54, 0.20), ch=0.07, dens=0)
            k.collide(box_tris(c - (0.4, 0.27, 0), c + (0.4, 0.27, 0.20)), 'cloth')
    k.foothold(29.9, 20.3, 0.65)
    shelves(k, f, 0.55, 3.1, -2.02, 0.95, 2.1, 'cans', 0.38)
    [
        k.box('planks_new', f.P(0.62 + i * 1.0, 0.05, -2.0), 0.92, 0.55, 0.5, eu=f.eu, ev=Z, en=f.n, ch=0.006, dens=20, tag='wood', along=0)
        for i in range(3)
    ]
    beercase(k, 27.75, 21.5, 2)
    k.prop('crate_w', 27.7, 17.9, 0.03, 1.5)
    k.prop('basket2', 27.7, 17.4, 0.03, 0, 1.7, False)


def street(k):
    """街灯、電柱、門、頭上の提灯と電線。"""
    for x, y, a in (
        (23.72, -14.75, np.pi / 2),
        (27.70, -5.6 - 9.4, np.pi / 2),
        (23.72, -2.0, np.pi / 2),
        (27.70, 7.75, np.pi / 2),
        (23.72, 11.45, np.pi / 2),
        (27.70, 20.9, np.pi / 2),
    ):
        lamp(k, x, y, a - np.pi / 2)
    for x in (23.62, 27.78):
        k.tube('paint_green', [V(x, -22.75, 0), V(x, -22.75, 4.9)], 0.075, 16)
        k.collide(box_tris((x - 0.07, -22.82, 0), (x + 0.07, -22.68, 4.9)), 'metal')
        k.lathe('gold', [(0, 4.88), (0.09, 4.9), (0.10, 5.0), (0.03, 5.08), (0, 5.14)], (x, -22.75, 0), 14)
        k.lathe('concrete', [(0, 0), (0.17, 0), (0.16, 0.22), (0, 0.24)], (x, -22.75, 0), 16)
    t = np.linspace(-1, 1, 15)
    [k.tube('paint_green', [V(25.7 + q * 2.08, -22.75, z + r * (1 - q * q)) for q in t], 0.035, 10) for z, r in ((3.80, 0.0), (4.72, 0.30))]
    k.box('planks_dark', V(23.70, -22.79, 3.86), 4.0, 0.08, 0.84, ch=0.008)
    decal(k, 'arch', V(23.72, -22.795, 3.94), X, Z, 3.96, 0.66)
    decal(k, 'arch', V(27.68, -22.705, 3.94), -X, Z, 3.96, 0.66)
    k.collide(box_tris((23.6, -22.80, 3.78), (27.8, -22.70, 4.72)), 'wood')
    k.foothold(25.7, -22.75, 4.72)
    for y in (-18.2, -12.3, -6.6, -1.0, 6.6, 12.2, 17.6):
        lantern_string(k, (23.25, y, 4.35), (28.15, y + 0.5, 4.30), 7, 0.32)
    pole(k, 27.80, -9.45, 8.8, True, 0.0)
    pole(k, 27.80, 13.7, 8.8, False, 0.0)
    W = [(27.8, -22.9 - 3.5, 9.0), (27.8, -9.45, 8.8), (27.8, 13.7, 8.8), (22.3, 26.75, 8.8)]
    for (x0, y0, h0), (x1, y1, h1) in zip(W, W[1:]):
        for s in (-0.69, 0, 0.69):
            k.wire((x0 + s, y0, h0 - 0.22), (x1 + s, y1, h1 - 0.22), 0.32)
        for i, dz in enumerate((3.2, 3.5)):
            k.wire((x0 + 0.12, y0, h0 - dz), (x1 + 0.12, y1, h1 - dz), 0.40 + 0.05 * i, (0.013, 0.010)[i])
    for a, b in (
        ((27.8, -9.4, 5.6), (23.3, -11.0, 4.4)),
        ((27.8, -9.4, 5.5), (28.2, -6.0, 4.2)),
        ((27.8, 13.7, 5.6), (23.3, 14.0, 4.1)),
        ((27.8, 13.7, 5.5), (28.2, 16.5, 4.7)),
        ((27.8, 13.7, 5.4), (23.3, 8.0, 5.4)),
    ):
        k.wire(a, b, 0.22, 0.007)
    G = np.random.default_rng(6)
    k.quad('black', (23.3, -22.4, -0.05), X, Y, 0.01, 0.01, dens=0)
    for x in (23.60, 27.80):
        drain(k, x, -22.4, 22.2, 0.28)
    for i in range(60):
        x = G.choice([23.36, 28.04])
        y = G.uniform(-21.8, 22)
        k.prop(
            ['weed_a', 'weed_b', 'weed_c', 'weed_d', 'dandelion_d'][G.integers(5)], x, y, 0.02, G.uniform(0, 6), G.uniform(0.5, 0.95), False
        )
    verge(k, (38.05, -22), (38.05, 22), 46, 210, 0.5)
    verge(k, (35.95, 22), (35.95, -22), 22, 211, 0.3)
    for x, y, n in ((36.4, -17.2, 2), (36.3, 4.0, 3), (37.6, 10.2, 2), (36.4, 18.5, 4)):
        beercase(k, x, y, n, 0.2, int(y) + 60)
    lpg(k, V(36.2, -6.2, 0.03), X, Y)
    lpg(k, V(36.2, 10.9, 0.03), X, Y)
    k.prop('ladder', 37.5, -8.0, 0.03, 0.2)
    k.prop('trashcan', 37.6, 15.2, 0.03, 1.0)
    k.prop('tub', 37.4, -14.5, 0.03, 1.0)


def bath(k):
    """通りの北の突き当たり。銭湯「三毛の湯」。入母屋の大屋根と高い煙突。"""
    k.label = '三毛の湯'
    k.bare = 2.4
    x0, x1, y0, y1 = 19.4, 33.8, 30.4, 43.0
    zw = 4.6
    F = walls(
        k,
        x0,
        x1,
        y0,
        y1,
        zw,
        'mortar_white',
        dict(
            S=[
                ('koshi', 0.9, 1.1, 2.0, 1.3, dict(frame='planks_dark')),
                ('koshi', 11.5, 1.1, 2.0, 1.3, dict(frame='planks_dark')),
                ('frost', 1.2, 3.1, 1.6, 0.8),
                ('frost', 11.6, 3.1, 1.6, 0.8),
            ],
            E=[('frost', u, 2.6, 1.7, 0.9) for u in (1.2, 4.2, 7.2, 10.0)],
            W=[('frost', u, 2.6, 1.7, 0.9) for u in (1.2, 4.2, 7.2, 10.0)],
            N=[('frost', u, 2.6, 1.7, 0.9) for u in (2.0, 6.0, 10.0)],
        ),
        corner='beam',
        band=(2.9,),
        dens={'S': 40, '*': 24},
    )
    irimoya(k, x0, x1, y0, y1, zw, 'x', 0.50, 0.85, wall='mortar_white', down=('S',))
    f = F['S']
    f.quad('ftile_green', 0, 0.36, 0.014, 4.2, 0.66, dens=36, tint=0.5)
    f.quad('ftile_green', 10.2, 0.36, 0.014, 4.2, 0.66, dens=36, tint=0.5)
    # 玄関棟: 妻を正面に見せる
    k.label = '三毛の湯の玄関'
    px0, px1, py = 23.6, 29.6, 28.0
    zp = 3.05
    P = walls(
        k,
        px0,
        px1,
        py,
        y0,
        zp,
        'planks_dark',
        dict(
            S=[
                ('glassfront', 0.55, 0.12, 2.1, 2.2, dict(goods=None, waist=0.5, bars=2, n=2, curtain=0)),
                ('glassfront', 3.35, 0.12, 2.1, 2.2, dict(goods=None, waist=0.5, bars=2, n=2)),
            ]
        ),
        skip=('N',),
        corner='beam',
        base=0.12,
        tag='wood',
        dens=40,
    )
    roof(k, px0, px1, py, y0 + 1.2, zp, 'gable', 'y', pitch=0.52, over=0.75, gover=0.75, wall='shikkui', rmat='kawara')
    g = P['S']
    noren(k, g, 'n_yu', 0.65, 2.28, 11)
    noren(k, g, 'n_yu', 3.45, 2.28, 12)
    decal(k, 'p5', g.P(2.82, 1.3, 0.012), g.eu, Z, 0.36, 0.5)
    lantern(k, g.P(0.3, 2.75, 0.45), 0.17, 0.46)
    lantern(k, g.P(5.7, 2.75, 0.45), 0.17, 0.46)
    k.put('pails', g.P(2.95, 0.12, 0.17), d=g.eu)  # 三角に積んだ湯桶（描くのは src/play/pails.ts）
    k.box('granite', g.P(0.3, 0, 0), 5.4, 0.95, 0.12, eu=g.eu, ev=g.n, en=Z, dens=36, tag='concrete', ch=0.012)
    [
        k.box('beam', V(px0 + 0.7 + i * 1.5, py - 0.5, zp + 0.22 + 0.35 * (1 - abs(i - 1.5) / 1.5)), 0.10, 0.5, 0.10, ch=0.006)
        for i in range(4)
    ]
    for s, x in ((1, 21.4), (-1, 31.8)):
        k.prop('planter2', x, 28.2, 0.03, 0)
        [k.prop('shrub1_%s' % 'abc'[i % 3], x - 0.45 + 0.18 * i, 28.2, 0.28, i, 1.2, False) for i in range(6)]
    # 見た目どおりの 0.65 m だと、銭湯の裏へ塀を越えて入れて、出られなくなる
    k.prop('bench', 22.7, 29.95, 0.03, 0, seat=0.47)
    bicycle(k, 30.6, 28.9, 1.35, 'paint_cream')
    bicycle(k, 31.3, 28.95, 1.5, 'paint_green')
    stone_lantern(k, 20.4, 28.3, 0.8)
    garden(k, 19.6, 22.6, 29.4, 30.1, 9, 301)
    garden(k, 30.2, 33.6, 29.5, 30.1, 9, 302)
    vending(k, 33.2, 28.6, -0.0 + np.pi * 0, 'vend1')
    [acshelf(k, F['W'], u, 2.5, 1.12) for u in (6.1,)]
    beercase(k, 18.75, 36.9, 4)
    acshelf(k, F['E'], 5.9, 2.5, 1.12, 'ac1')
    beercase(k, 34.4, 36.9, 4)
    k.foothold(18.75, 36.9, 1.05)
    c = V(29.6, 46.4, 0)
    t = np.linspace(0, 1, 9)
    k.tube('rc', [c + Z * 17 * q for q in t], 0.72 - 0.22 * t, 28, tint=0.5)
    k.tube('rc_dark', [c + Z * 16.7, c + Z * 17.1], 0.57, 24)
    [k.tube('steel', [c + Z * z, c + Z * (z + 0.08)], 0.735 - 0.22 * z / 17, 28, caps=False) for z in np.arange(1.5, 16, 1.6)]
    k.cbox('concrete', c, (2.2, 2.2, 0.5), dens=30, tag='concrete', ch=0.03)
    a = np.linspace(0, 2 * np.pi, 13)
    R = V(0, 0, 0)
    T = []
    for p, q in zip(a, a[1:]):
        u, v = c + V(np.cos(p), np.sin(p), 0) * 0.66, c + V(np.cos(q), np.sin(q), 0) * 0.66
        T += [u, v, v + Z * 17, u, v + Z * 17, u + Z * 17]
    k.collide(T, 'concrete')
    rc = __import__('signs').rect('chimney')
    th = np.linspace(-0.86, 0.86, 11) - np.pi / 2
    zz = np.array([9.6, 15.2])
    rr = 0.725 - 0.22 * zz / 17
    Q = np.concatenate([np.stack([c[0] + np.cos(th) * rr[i], c[1] + np.sin(th) * rr[i], np.full(11, zz[i])], 1) for i in (0, 1)])
    N = np.tile(np.stack([np.cos(th), np.sin(th), 0 * th], 1), (2, 1))
    s = (th - th[0]) / (th[-1] - th[0])
    k.add(
        'signs',
        'V',
        Q,
        N,
        np.concatenate([np.stack([rc[0] + (rc[2] - rc[0]) * s, np.full(11, v)], 1) for v in (rc[1], rc[3])]),
        None,
        grid_tris(1, 10),
        0.5,
    )
    G = np.random.default_rng(17)
    wx0, wx1, wy0, wy1 = 20.0, 26.2, 46.6, 48.7  # 薪小屋
    for x in (wx0 + 0.1, (wx0 + wx1) / 2, wx1 - 0.1):
        for y, z in ((wy0 + 0.1, 2.15), (wy1 - 0.1, 2.5)):
            k.box('beam', V(x - 0.06, y - 0.06, 0), 0.12, 0.12, z, along=2)
            k.collide(box_tris((x - 0.06, y - 0.06, 0), (x + 0.06, y + 0.06, z)), 'wood')
    corrugated(k, V(wx0 - 0.3, wy0 - 0.35, 2.13), X, V(0, 1, 0.17), wx1 - wx0 + 0.6, wy1 - wy0 + 0.75)
    k.foothold(22.0, 47.4, 2.35)
    k.foothold(25.0, 47.4, 2.35)
    for r in range(9):
        for i in range(34):
            x = wx0 + 0.35 + i * 0.165 + G.normal(0, 0.015)
            k.tube(
                'cedar_bark',
                [V(x, wy0 + 0.75 + G.normal(0, 0.04), 0.12 + r * 0.135), V(x + G.normal(0, 0.02), wy1 - 0.35, 0.12 + r * 0.135)],
                0.066,
                6,
                size=0.05,
            )
    k.collide(box_tris((wx0 + 0.28, wy0 + 0.75, 0), (wx1 - 0.28, wy1 - 0.35, 1.27)), 'wood')
    k.foothold(22.0, wy0 + 1.1, 1.27)
    beercase(k, 27.2, 47.6, 3)
    k.prop('trashcan', 28.0, 48.2, 0.03, 1.0)
    verge(k, (18.6, 45.0), (34, 45.0), 16, 303, 2.0)
    k.bare = 99.0


def build(k):
    k.bare = 2.9
    west_side(k)
    east_side(k)
    k.bare = 99.0
    street(k)
    bath(k)
