"""通りの南側・西の細道・神社の西隣の家並み。どの家も、塀 → 下屋 → 室外機や物干し台 → 大屋根と登れる。"""

import numpy as np
from kit import X, Y, Z, V, unit
from parts import *
from fittings import *


def spread(L, n, w=1.7, m=1.1):
    return [m + (L - 2 * m - w) * (i / max(n - 1, 1) if n > 1 else 0.5) for i in range(n)]


def house(k, box, zw, wall, roofs, ops, seed=0, corner=None, band=None, base=0.35, front='N', tag='concrete', auto=True, dens=None):
    """箱と屋根。ops に無い面は、おとなしい窓を自動で入れる。roofs = (種類, 軸, {roof の追加})"""
    x0, x1, y0, y1 = box
    g = np.random.default_rng(seed)
    O = {}
    two = zw > 4
    for f, L in (('S', x1 - x0), ('N', x1 - x0), ('E', y1 - y0), ('W', y1 - y0)):
        if f in ops:
            O[f] = ops[f]
            continue
        if not auto:
            continue
        O[f] = []
        fr = 'planks_dark' if tag == 'wood' else 'alu'
        for z in (1.0, 3.72) if two else (1.0,):
            for u in spread(L, 2 if L < 8 else 3):
                r = g.random()
                if r < 0.22:
                    continue
                kd = 'sash' if r < 0.62 else 'frost' if r < 0.8 else 'koshi' if tag == 'wood' else 'slit'
                w, h = (1.7, 1.15) if kd != 'slit' else (0.6, 0.8)
                O[f].append((kd, u, z + (0.25 if kd == 'slit' else 0), w, h, dict(frame=fr) if kd == 'koshi' else {}))
    F = walls(k, x0, x1, y0, y1, zw, wall, O, base=base, corner=corner, band=band, tag=tag, dens=dens or {front: 40, '*': 26})
    kind, ax, e = roofs
    tin = e.get('rmat', 'kawara').startswith('tin')
    (roof_tin if tin else roof)(k, x0, x1, y0, y1, zw, kind, ax, wall=e.pop('gwall', wall), wdens=30, **e)
    return F


def gatewall(k, a, b, gaps=(), h=1.2, sukashi=False, posts=True):
    """門の所をあけたブロック塀。gaps は a からの距離の組。"""
    a, b = np.array(a, float), np.array(b, float)
    L = np.linalg.norm(b - a)
    e = (b - a) / L
    u = 0.0
    for g0, g1 in [*gaps, (L, L)]:
        if g0 - u > 0.3:
            blockwall(k, a + e * u, a + e * g0, h=h, sukashi=sukashi)
        if g1 > g0 and posts:
            for q in (g0, g1):
                p = a + e * q
                k.cbox('concrete_dirty', (p[0], p[1], 0), (0.24, 0.24, h + 0.16), dens=30, tag='concrete', ch=0.012, wear=0.6)
        u = g1


def bamboofence(k, a, b, h=1.5):
    """割竹を並べた建仁寺垣。"""
    a, b = V(*a, 0.04), V(*b, 0.04)
    L = np.linalg.norm(b - a)
    e = unit(b - a)
    n = np.cross(e, Z)
    corrugated(k, a, e, Z, L, h - 0.04, mat='bamboo_old', pitch=0.052, amp=0.013, tag='wood', dens=24)
    for z in (0.22, h * 0.5, h - 0.16):
        [k.tube('bamboo_old', [a + n * 0.028 * s + Z * z, b + n * 0.028 * s + Z * z], 0.022, 7, size=0.09) for s in (-1, 1)]
    k.tube('bamboo_old', [a + Z * (h - 0.02), b + Z * (h - 0.02)], 0.045, 10)
    k.collide(box_tris(np.minimum(a, b) - np.abs(n) * 0.05, np.maximum(a, b) + np.abs(n) * 0.05 + Z * (h - 0.02)), 'wood')
    for i in range(int(L / 1.8) + 1):
        p = a + e * min(1.8 * i, L)
        k.tube('beam', [p, p + Z * (h + 0.03)], 0.045, 9)


def garden(k, x0, x1, y0, y1, n, seed, big=()):
    """植え込みと下草。big は木や石 [(名前, x, y, 拡大)]"""
    G = np.random.default_rng(seed)
    for m, x, y, s in big:
        k.prop(m, x, y, 0.02 if m in ('tree', 'zelk') else 0, G.uniform(0, 6.3), s)
    for i in range(n):
        m = ['shrub1_a', 'shrub1_b', 'shrub1_c', 'shrub4_a', 'shrub3_d', 'fern_a', 'fern_c', 'fern_d', 'periwinkle_4', 'nettle_a'][
            G.integers(10)
        ]
        k.prop(m, G.uniform(x0, x1), G.uniform(y0, y1), 0.03, G.uniform(0, 6.3), G.uniform(1.0, 1.9), False)


def verge(k, a, b, n, seed, off=0.05, z=0.03):
    """塀や壁ぎわの雑草。"""
    G = np.random.default_rng(seed)
    a, b = np.array(a, float), np.array(b, float)
    e = b - a
    m = np.array([-e[1], e[0]]) / np.linalg.norm(e)
    for i in range(n):
        p = a + e * G.random() + m * G.uniform(-0.02, off + 0.05)
        k.prop(
            [
                'weed_a',
                'weed_b',
                'weed_c',
                'weed_d',
                'weed_e',
                'dandelion_c',
                'dandelion_d',
                'dandelion_a',
                'nettle_c',
                'nettle_b',
                'fern_d',
            ][G.integers(11)],
            p[0],
            p[1],
            z,
            G.uniform(0, 6.3),
            G.uniform(0.6, 1.25),
            False,
        )


# ------------------------------------------------------------------ 通りの南側（北の面が通りに向く）
def south(k):
    k.bare = 2.4
    Yr = -26.74
    # S1 黄土色の壁、いぶし銀の寄棟
    k.label = '南 1 黄土色の家'
    F = house(
        k,
        (-29.4, -21.8, -36.8, -28.4),
        5.35,
        'mortar_yellow',
        ('hip', 'x', dict(rmat='kawara_silver', over=0.52, down=('N',))),
        dict(
            N=[
                ('door', 1.0, 0.03, 1.7, 2.1),
                ('koshi', 4.2, 1.05, 1.7, 1.1),
                ('sash', 1.0, 3.72, 1.7, 1.15),
                ('sash', 4.6, 3.72, 1.7, 1.15),
            ]
        ),
        1,
        band=(2.98,),
    )
    f = F['N']
    skirt(k, f, 0.2, 7.4, 2.95, 0.95, mat='kawara_silver', down=(7.0, 0.88))
    acshelf(k, f, 3.4, 2.86)
    meter(k, f, 3.1, 1.45)
    gatewall(k, (-21.7, Yr), (-29.6, Yr), [(1.0, 2.6)], 1.25)
    pots(k, -23.9, -27.9, ['potplant_a'], 0.4)
    pots(k, -26.4, -27.6, ['planter2'], 0.4)
    k.prop('shrub3_a', -26.4, -27.6, 0.24, 0, 1.3, False)
    acground(k, F['E'], 5.6)
    # S2 角波の外壁、茶色い瓦、2 階に物干し台
    k.label = '南 2 角波の家'
    F = house(
        k,
        (-19.6, -11.8, -37.0, -28.0),
        5.30,
        'siding_cream',
        ('gable', 'x', dict(rmat='kawara_brown', over=0.52, gover=0.32, down=('N',))),
        dict(N=[('sash', 0.9, 1.0, 1.7, 1.2), ('door', 5.0, 0.03, 1.7, 2.1), ('big', 1.3, 3.5, 2.5, 1.75), ('frost', 5.6, 3.95, 1.2, 0.8)]),
        2,
        corner='siding_brown',
    )
    f = F['N']
    skirt(k, f, 4.2, 7.6, 2.72, 0.92, mat='kawara_brown')
    balcony(k, f, 0.8, 4.1, 2.95, 1.12, posts=None, seed=4)
    gasmeter(k, f, 3.5, 0.8)
    k.prop('stool', -12.9, -27.5, 0.03, 0.4)
    k.prop('potplant_b', -12.4, -27.6, 0.03, 1.0)
    beercase(k, -18.9, -27.65, 2)
    k.prop('box', -18.3, -27.6, 0.03, 0.3)
    pipes(k, F['W'], 2.0, 2.4)
    k.prop('ac1', -19.93, -31.0, 0.03, -np.pi / 2)
    acground(k, F['E'], 5.1)
    # S3 庭のある平屋。竹垣ごしに松のような庭木
    k.label = '南 3 庭の平屋'
    F = house(
        k,
        (-9.8, -2.6, -36.6, -30.2),
        2.85,
        'planks_dark',
        ('hip', 'x', dict(pitch=0.48, over=0.75, down=('N',))),
        dict(
            N=[
                ('koshi', 0.8, 1.05, 1.6, 1.0, dict(frame='planks_dark')),
                ('door', 3.0, 0.03, 1.7, 2.1),
                ('koshi', 5.2, 1.05, 1.5, 1.0, dict(frame='planks_dark')),
            ]
        ),
        3,
        corner='beam',
        tag='wood',
    )
    bamboofence(k, (-10.6, Yr), (-6.4, Yr), 1.35)
    bamboofence(k, (-4.9, Yr), (-1.7, Yr), 1.35)
    for x in (-6.35, -4.95):
        k.tube('beam', [V(x, Yr, 0), V(x, Yr, 1.75)], 0.07, 10)
        k.collide(box_tris((x - 0.06, Yr - 0.06, 0), (x + 0.06, Yr + 0.06, 1.75)), 'wood')
    garden(k, -10.2, -6.9, -29.9, -27.1, 16, 4, [('tree', -8.6, -28.4, 0.74), ('rock_b', -9.7, -27.5, 0.5)])
    garden(k, -4.4, -2.0, -29.8, -27.1, 9, 5, [('rock_c', -3.2, -27.6, 0.45)])
    stone_lantern(k, -3.4, -28.9, 0.62)
    acground(k, F['E'], 3.0)
    [flagstone(k, -5.65, y, r, i, 0.085) for i, (y, r) in enumerate(((-27.2, 0.30), (-27.95, 0.27), (-28.7, 0.31), (-29.4, 0.28)))]
    # S4 木造アパート。鉄の外階段と廊下
    k.label = '南 4 またたび荘'
    x0, x1, y0, y1 = -0.2, 8.0, -36.8, -29.6
    F = house(
        k,
        (x0, x1, y0, y1),
        5.25,
        'siding_blue',
        ('gable', 'x', dict(rmat='tin_brown', pitch=0.30, over=0.62, gover=0.35, down=('N',))),
        dict(
            N=[(t, u, z, w, h, {}) for z in (0.12, 3.05) for t, u, w, h in (('frost', 0.6, 1.0, 1.0), ('frost', 4.6, 1.0, 1.0))]
            + [('door', u, z, 1.0, 2.0) for z in (0.12,) for u in (2.2, 6.2)],
            S=[('sash', u, z, 1.7, 1.2) for z in (1.0, 3.7) for u in (1.0, 5.2)],
        ),
        4,
        base=0.12,
    )
    f = F['N']
    zd = 2.92
    for u in (2.2, 6.2):
        f.box('paint_cream', u, zd, 0.0, 0.95, 2.0, 0.035, ch=0.004, tint=0.4)
        f.box('chrome', u + 0.82, zd + 0.95, 0.035, 0.03, 0.12, 0.05, ch=0.004)
    f.box('concrete', 0, zd - 0.10, 0, 8.2, 0.10, 1.25, dens=30, tag='concrete', ch=0.006)
    f.box('paint_red', -0.004, zd - 0.164, 1.184, 8.208, 0.16, 0.07, ch=0.004, dens=0)
    for u in (0.05, 2.7, 5.4, 8.05):
        f.box('paint_red', u, 0, 1.15, 0.09, zd - 0.1, 0.09, along=1, ch=0.004)
        k.collide(box_tris(f.P(u, 0, 1.15), f.P(u + 0.09, zd, 1.24)), 'metal')
        f.box('paint_red', u + 0.02, zd, 1.19, 0.045, 1.02, 0.045, along=1, ch=0)
    for z in (0.35, 0.68, 1.0):
        f.box('paint_red', 1.2, zd + z, 1.195, 6.95, 0.035, 0.035, ch=0)
    for i in range(44):
        f.box('paint_red', 1.25 + i * 0.157, zd + 0.06, 1.205, 0.014, 0.95, 0.014, ch=0)
    k.collide(box_tris(f.P(1.2, zd, 1.18), f.P(8.2, zd + 1.03, 1.25)), 'metal')
    k.foothold(*f.P(3.0, zd + 1.03, 1.215))
    k.foothold(*f.P(6.0, zd + 1.03, 1.215))
    k.foothold(*f.P(3.4, zd, 0.6))
    n = 15
    run = 0.255  # 階段: 廊下の手前を西から東へ下りる（壁から 1.3〜2.2 m）
    for i in range(n):
        z = zd - (i + 1) * zd / (n + 1)
        u = 0.05 + i * run
        k.box('steel', f.P(u, z - 0.025, 1.30), 0.27, 0.035, 0.86, eu=f.eu, ev=Z, en=f.n, ch=0.003, dens=0, tint=0.35)
        k.collide(box_tris(f.P(u, z - 0.03, 1.30), f.P(u + 0.27, z + 0.012, 2.16)), 'metal')
    for d in (1.29, 2.17):
        k.beam('paint_red', f.P(0, zd - 0.10, d), f.P(n * run + 0.1, zd - (n + 0.35) * zd / (n + 1), d), 0.035, 0.20, ch=0.003)
        k.beam('paint_red', f.P(0.02, zd + 0.82, d), f.P(n * run, 0.95, d), 0.03, 0.03, ch=0)
        [
            k.beam(
                'paint_red',
                f.P(0.05 + i * run * 2.7, zd - i * 2.7 * zd / (n + 1) - 0.1, d),
                f.P(0.05 + i * run * 2.7, zd - i * 2.7 * zd / (n + 1) + 0.82, d),
                0.025,
                0.025,
                ch=0,
            )
            for i in range(6)
        ]
    vsign(k, F['W'], 'v_apart', 0.5, 1.6, 0.05)
    decal(k, 'p4', f.P(3.7, 1.1, 0.012), f.eu, Z, 0.36, 0.5)
    bicycle(k, 2.2, -27.95, 1.50, 'paint_blue')
    bicycle(k, 2.95, -27.95, 1.44, 'paint_red')
    gatewall(k, (-1.0, Yr), (1.5, Yr), h=1.1)
    [lpg(k, V(x, -37.2, 0.03), -Y, X) for x in (2.0, 6.0)]
    meter(k, f, 1.85, 1.45)
    meter(k, f, 5.85, 1.45)
    pots(k, 7.3, -27.6, ['planter1'], 0.4)
    # S5 桃色がかった壁の家。玄関の庇とカーポートの低い屋根
    k.label = '南 5 桃色の家'
    F = house(
        k,
        (10.2, 17.8, -36.9, -28.6),
        5.40,
        'mortar_pink',
        ('hip', 'y', dict(over=0.55, down=('N',))),
        dict(
            N=[
                ('sash', 0.9, 0.95, 1.7, 1.2),
                ('door', 4.8, 0.03, 1.75, 2.1),
                ('sash', 0.9, 3.75, 1.7, 1.15),
                ('sash', 4.6, 3.75, 1.7, 1.15),
            ],
            E=[('big', 1.2, 0.45, 2.5, 1.95), ('sash', 5.2, 1.0, 1.7, 1.2), ('sash', 1.4, 3.75, 1.7, 1.15), ('sash', 5.0, 3.75, 1.7, 1.15)],
        ),
        5,
        band=(3.0,),
    )
    f = F['N']
    skirt(k, f, 0.2, 7.4, 2.98, 1.0, down=(0.5, 0.92))
    acshelf(k, f, 3.6, 2.90, 0.98, 'ac1')
    gatewall(k, (18.6, Yr), (9.6, Yr), [(2.2, 3.8)], 1.45, True)
    meter(k, f, 3.6, 1.45)
    garden(k, 10.4, 13.6, -28.3, -27.1, 9, 8)
    k.prop('tree', 11.6, -27.75, 0.02, 1.9, 0.58)
    skirt(k, F['E'], 0.4, 7.8, 2.92, 0.85)
    # S6 町医者。水色の漆喰、入口の小屋根
    k.label = '南 6 みみずく医院'
    F = house(
        k,
        (19.8, 28.6, -37.0, -28.4),
        5.30,
        'mortar_blue',
        ('hip', 'x', dict(rmat='kawara_brown', over=0.55, pitch=0.42, down=('N',))),
        dict(
            N=[
                ('koshi', 0.8, 1.0, 1.6, 1.25, dict(frame='planks_green')),
                ('door', 3.6, 0.03, 1.8, 2.15),
                ('koshi', 6.3, 1.0, 1.6, 1.25, dict(frame='planks_green')),
                ('sash', 0.9, 3.7, 1.6, 1.2),
                ('sash', 3.7, 3.7, 1.6, 1.2),
                ('sash', 6.4, 3.7, 1.6, 1.2),
            ]
        ),
        6,
        corner='paint_white',
        band=(3.0,),
    )
    f = F['N']
    skirt(k, f, 2.7, 6.3, 2.95, 1.35, mat='kawara_brown')
    [
        f.box('paint_white', u, 0.03, 1.12, 0.12, 2.5, 0.12, along=1, ch=0.008)
        or k.collide(box_tris(f.P(u, 0, 1.12), f.P(u + 0.12, 2.5, 1.24)), 'wood')
        for u in (2.95, 5.95)
    ]
    f.box('paint_white', 2.8, 2.46, 1.10, 3.4, 0.14, 0.14, ch=0.006)
    signboard(k, f, 'clinic', 3.3, 2.62, 1.12, 0.06, 'paint_white')
    k.foothold(*f.P(4.5, 3.15, 1.15))
    acshelf(k, f, 1.7, 2.86, 0.95)
    skirt(k, f, 0.2, 2.6, 2.74, 0.7, mat='kawara_brown')
    [
        k.box('granite', f.P(3.3, 0, 0.75 + 0.3 * i), 2.4, 0.3, 0.13 - 0.055 * i, eu=f.eu, ev=f.n, en=Z, dens=30, tag='concrete', ch=0.012)
        for i in (0, 1)
    ]
    pots(k, 22.4, -27.5, ['planter2'], 0.4)
    pots(k, 26.0, -27.4, ['planter2'], 0.4)
    [
        k.prop('shrub1_%s' % 'abc'[i % 3], x + (i % 4) * 0.28 - 0.4, -27.5 + 0.1 * (i % 2), 0.26, i, 1.1, False)
        for x in (22.4, 26.0)
        for i in range(5)
    ]
    k.prop('bench', 21.0, -27.85, 0.03, np.pi)
    beercase(k, 28.0, -27.85, 3)
    # S7 角の小さな平屋。緑の金属屋根
    k.label = '南 7 角の平屋'
    F = house(
        k,
        (30.6, 36.8, -35.6, -28.8),
        2.80,
        'planks_grey',
        ('gable', 'y', dict(rmat='tin_green', pitch=0.36, over=0.55, gover=0.5, down=('W',))),
        dict(N=[('door', 0.8, 0.03, 1.7, 2.1), ('koshi', 3.4, 1.0, 1.7, 1.1, dict(frame='planks_dark'))]),
        7,
        corner='beam',
        tag='wood',
    )
    gatewall(k, (38.1, Yr), (30.0, Yr), [(1.9, 3.3)], 1.3, True)
    garden(k, 30.8, 34.0, -28.4, -27.1, 12, 11, [('rock_d', 32.0, -27.9, 0.42)])
    k.prop('tub', 36.3, -28.3, 0.03, 0.1)
    acground(k, F['W'], 2.4)
    k.prop('can', 35.9, -28.25, 0.03, 1.0)
    # 家のあいだと裏
    for x, y in ((-20.7, -30.4), (-10.75, -31.0), (-1.4, -31.6), (9.1, -30.8), (18.8, -31.2), (29.6, -30.6)):
        beercase(k, x, y, 2, 0.3, int(x))
    for i, (x0, x1) in enumerate(((-30, -20), (-19, -12), (-9, -2), (0, 8), (10, 18), (20, 28), (30, 37))):
        verge(k, (x0, -28.0 + 0.3), (x1, -28.0 + 0.3), 7, 40 + i, 0.5)
        verge(k, (x1, -39.3), (x0, -39.3), 12, 60 + i, 0.7)
    k.prop('ladder', -20.4, -34.0, 0.03, 1.5)
    k.prop('trashcan', 9.0, -33.2, 0.03, 0.4)
    k.prop('bucket', 18.9, -34.6, 0.03, 0.2)
    lpg(k, V(-15.6, -37.45, 0.03), -Y, X)
    lpg(k, V(24.0, -37.45, 0.03), -Y, X)
    lpg(k, V(-25.0, -37.2, 0.03), -Y, X)
    k.bare = 99.0


# ------------------------------------------------------------------ 西の細道（東の面が細道に向く）
def west(k):
    k.bare = 2.4
    # N1 若草色の 2 階建て
    k.label = '西 1 若草色の家'
    F = house(
        k,
        (-28.4, -20.7, -21.0, -12.6),
        5.30,
        'mortar_green',
        ('gable', 'y', dict(over=0.52, gover=0.36, down=('E',))),
        dict(
            E=[
                ('sash', 0.9, 1.0, 1.7, 1.2),
                ('door', 3.8, 0.03, 1.7, 2.1),
                ('koshi', 6.2, 1.05, 1.5, 1.05),
                ('sash', 1.0, 3.72, 1.7, 1.15),
                ('sash', 5.4, 3.72, 1.7, 1.15),
            ],
            S=[('sash', 1.0, 1.0, 1.7, 1.2), ('big', 4.2, 0.45, 2.5, 1.95), ('sash', 1.2, 3.72, 1.7, 1.15), ('sash', 4.8, 3.72, 1.7, 1.15)],
        ),
        21,
        front='E',
    )
    f = F['E']
    skirt(k, f, 0.2, 8.2, 2.92, 0.92, down=(7.8, 0.86))
    acshelf(k, f, 3.9, 2.84, 0.92)
    meter(k, f, 3.2, 1.45)
    gasmeter(k, f, 5.7, 0.8)
    beercase(k, -20.35, -20.4, 3)
    pots(k, -20.35, -18.6, ['potplant_c', 'claypot', 'potplant_b'], 0.42)
    pots(k, -20.35, -14.3, ['planter1'], 0.5, yaw=np.pi / 2)
    # N2 庭のある焼杉の平屋
    k.label = '西 2 焼杉の平屋'
    F = house(
        k,
        (-28.8, -22.8, -10.2, -2.6),
        2.90,
        'yakisugi',
        ('hip', 'y', dict(rmat='kawara_silver', pitch=0.46, over=0.80, down=('E',))),
        dict(E=[('shoji', 0.8, 0.48, 2.6, 1.95, dict(frame='planks_dark')), ('door', 4.6, 0.03, 1.7, 2.1)]),
        22,
        corner='beam',
        front='E',
        tag='wood',
    )
    f = F['E']
    bamboofence(k, (-20.45, -11.4), (-20.45, -6.3), 1.5)
    bamboofence(k, (-20.45, -4.9), (-20.45, -1.4), 1.5)
    for i in range(6):
        f.box('deck', 0.6, 0.40, 0.02 + i * 0.098, 3.0, 0.03, 0.092, dens=36, ch=0.004, along=0)
    k.collide(box_tris(f.P(0.6, 0.30, 0), f.P(3.6, 0.43, 0.62)), 'wood')
    [f.box('beam', u, 0, 0.5, 0.09, 0.4, 0.09, along=1) for u in (0.65, 3.45)]
    garden(
        k, -22.2, -20.8, -10.9, -6.6, 15, 23, [('tree', -21.5, -8.9, 0.62), ('rock_c', -21.6, -10.6, 0.5), ('rock_a', -21.5, -6.9, 0.42)]
    )
    garden(k, -22.2, -20.8, -4.6, -1.7, 9, 24)
    stone_lantern(k, -21.6, -2.4, 0.6)
    acground(k, F['S'], 3.2)
    # N3 茶色い壁の 2 階建て。細道の上に物干し台が張り出す
    k.label = '西 3 茶色の家'
    F = house(
        k,
        (-28.4, -20.8, 0.4, 8.8),
        5.35,
        'mortar_brown',
        ('hip', 'y', dict(rmat='kawara_brown', over=0.52, down=('E',))),
        dict(
            E=[
                ('koshi', 0.7, 1.05, 1.6, 1.05),
                ('door', 3.1, 0.03, 1.7, 2.1),
                ('sash', 5.9, 1.0, 1.7, 1.2),
                ('big', 1.4, 3.5, 2.5, 1.75),
                ('sash', 5.8, 3.75, 1.7, 1.15),
            ]
        ),
        25,
        front='E',
        band=(3.0,),
    )
    f = F['E']
    balcony(k, f, 1.0, 4.4, 2.96, 1.15, posts=None, seed=6)
    skirt(k, f, 4.6, 8.2, 2.86, 0.88, mat='kawara_brown', down=(3.2, 0.8))
    meter(k, f, 5.1, 1.45)
    k.prop('ac1', -20.8 + 0.33, 7.4, 0.03, np.pi / 2)
    pipes(k, f, 7.75, 2.3)
    k.foothold(-20.47, 7.4, 0.64)
    beercase(k, -20.4, 1.0, 2)
    k.prop('stool', -20.35, 5.0, 0.03, 0.4)
    k.prop('broom', -20.72, 8.3, 0.03, np.pi / 2)
    # N4 土蔵ふうの白壁と板張り。妻を細道に見せる
    k.label = '西 4 土蔵ふうの家'
    F = house(
        k,
        (-28.2, -20.7, 11.2, 20.6),
        5.10,
        'shikkui',
        ('gable', 'x', dict(over=0.50, gover=0.40, pitch=0.50, gwall='shikkui')),
        dict(
            E=[
                ('koshi', 1.0, 1.0, 1.7, 1.15, dict(frame='planks_dark')),
                ('door', 4.2, 0.03, 1.8, 2.1),
                ('koshi', 7.0, 1.0, 1.5, 1.15, dict(frame='planks_dark')),
                ('koshi', 2.0, 3.7, 1.5, 0.9, dict(frame='planks_dark')),
                ('koshi', 5.9, 3.7, 1.5, 0.9, dict(frame='planks_dark')),
            ]
        ),
        26,
        corner='beam',
        front='E',
        tag='wood',
    )
    f = F['E']
    f.quad('planks_dark', 0, 0.36, 0.014, 9.4, 0.60, dens=36, tint=0.5)
    skirt(k, f, 0.1, 9.3, 2.95, 0.95)
    acshelf(k, f, 3.1, 2.86, 0.94, 'ac1')
    pots(k, -20.35, 12.4, ['potplant_a', 'claypot', 'potplant_c'], 0.5)
    noren(k, f, 'n_tea', 4.25, 2.06, 8)
    k.prop('bench', -20.40, 17.9, 0.03, np.pi / 2)
    for y, s in ((-11.6, 1), (-0.6, 2), (9.9, 3)):
        beercase(k, -24.2 + s, y, 2, 0.4, s)
        k.prop('trashcan' if s == 2 else 'bucket', -26.0, y, 0.03, s)
    for i in range(5):
        verge(k, (-30.9, -21 + i * 9), (-30.9, -13 + i * 9), 9, 80 + i, 0.8)
        verge(k, (-18.25, -13 + i * 9), (-18.25, -21 + i * 9), 10, 90 + i, 0.12)
    G = np.random.default_rng(14)
    [
        flagstone(k, -19.15 + G.uniform(-0.12, 0.12), y, G.uniform(0.22, 0.32), i, 0.075, 10, 32)
        for i, y in enumerate(np.arange(-21.4, 21.8, 0.82))
    ]
    k.bare = 99.0


# ------------------------------------------------------------------ 神社の西隣
def northwest(k):
    k.bare = 2.4
    k.label = '北西 1 白壁の家'
    F = house(
        k,
        (-22.6, -15.0, 28.4, 36.6),
        5.30,
        'shikkui',
        ('gable', 'x', dict(over=0.55, gover=0.38, down=('S',))),
        dict(
            S=[
                ('door', 0.9, 0.03, 1.75, 2.1),
                ('koshi', 3.6, 1.05, 1.7, 1.1, dict(frame='planks_dark')),
                ('sash', 6.0, 1.0, 1.3, 1.1),
                ('koshi', 1.0, 3.75, 2.0, 1.0, dict(frame='planks_dark')),
                ('koshi', 4.6, 3.75, 2.0, 1.0, dict(frame='planks_dark')),
            ]
        ),
        31,
        corner='beam',
        front='S',
        tag='wood',
    )
    f = F['S']
    f.quad('planks_dark', 0, 0.36, 0.014, 7.6, 0.62, dens=36, tint=0.5)
    skirt(k, f, 0.1, 7.5, 2.95, 1.05, down=(7.1, 0.97))
    acshelf(k, f, 3.5, 2.84, 1.0)
    gatewall(k, (-23.2, 26.55), (-14.2, 26.55), [(1.4, 2.9)], 1.3, True)
    garden(k, -20.0, -15.2, 27.0, 28.0, 14, 33, [('rock_b', -16.0, 27.5, 0.45)])
    k.prop('tree', -18.4, 27.45, 0.02, 1.1, 0.56)
    skirt(k, F['E'], 0.3, 7.9, 2.9, 0.8)
    k.label = '北西 2 平屋'
    F = house(
        k,
        (-30.4, -24.8, 28.6, 35.8),
        2.80,
        'mortar_grey',
        ('gable', 'y', dict(rmat='tin_brown', pitch=0.32, over=0.55, gover=0.40, down=('E',))),
        dict(S=[('door', 0.7, 0.03, 1.7, 2.1), ('sash', 3.2, 1.0, 1.7, 1.2)]),
        34,
        front='S',
    )
    gatewall(k, (-31.0, 26.55), (-24.0, 26.55), [(1.2, 2.7)], 1.2)
    acground(k, F['E'], 1.2)
    beercase(k, -25.6, 27.9, 3)
    pots(k, -26.6, 27.4, ['planter2'], 0.4)
    # 裏の畑: 畝と、青菜・葱・支柱
    G = np.random.default_rng(9)
    x0, x1 = -29.8, -17.0
    for r in range(8):
        y = 38.6 + r * 1.12
        m = 24
        u = np.linspace(0, x1 - x0, m)
        P = np.concatenate(
            [
                np.stack([x0 + u, np.full(m, y + dy), 0.03 + h + G.normal(0, 0.012, m) * (h > 0)], 1)
                for dy, h in ((-0.36, 0), (-0.16, 0.17), (0.16, 0.17), (0.36, 0))
            ]
        )
        T = np.concatenate(
            [
                [(m * q + i, m * q + i + 1, m * (q + 1) + i + 1), (m * q + i, m * (q + 1) + i + 1, m * (q + 1) + i)]
                for q in range(3)
                for i in range(m - 1)
            ]
        )
        N = np.repeat(np.array([[0, -0.7, 0.7], [0, -0.3, 0.95], [0, 0.3, 0.95], [0, 0.7, 0.7]]), m, 0)
        cid = k.chart(x1 - x0, 1.1, 24)
        C = np.concatenate([np.stack([np.full(m, cid), u, np.full(m, v)], 1) for v in (0, 0.35, 0.72, 1.1)])
        k.add('leafsoil', 'L', P, unit(N), P[:, :2], C, T, 0.5)
        k.collide(P[T], 'soil')
        for i in range(30):
            x = x0 + 0.3 + (x1 - x0 - 0.6) * i / 29 + G.normal(0, 0.05)
            if G.random() < 0.12:
                continue
            if r % 4 == 0:
                k.put('cabbage', (x, y, 0.19), size=G.uniform(0.08, 0.13))
            elif r % 4 == 1:
                # 葉は 4 本。株元からのずれ dx・dy と、葉先の高さ
                k.put('negi', (x, y, 0.18), leaves=[(dx, dy, 0.52 + G.uniform(0, 0.1)) for dx, dy in G.normal(0, 0.02, (4, 2))])
                k.rng.random(8)  # この後に作る物の色むらを変えないよう、8 回ぶん進めておく
            elif r % 4 == 2:
                k.prop(['shrub4_a', 'shrub3_d', 'shrub4_b'][i % 3], x, y, 0.18, G.uniform(0, 6), G.uniform(0.9, 1.4), False)
            elif i % 3 == 0:
                k.tube('bamboo', [V(x, y - 0.3, 0.05), V(x, y + 0.0, 1.55)], 0.010, 5)
                k.tube('bamboo', [V(x, y + 0.3, 0.05), V(x, y + 0.0, 1.55)], 0.010, 5)
                k.prop('periwinkle_%d' % (i % 5 + 1), x, y, 0.16, i, 1.6, False)
        if r % 4 == 3:
            k.tube('bamboo', [V(x0, y, 1.5), V(x1, y, 1.5)], 0.010, 5)
    k.label = '畑の物置'
    b = (-23.2, -20.4, 47.0 - 0.2, 48.9 - 0.2)
    F = walls(
        k,
        *b[:2],
        b[2],
        b[3],
        2.05,
        'planks_grey',
        dict(S=[('shutter', 0.5, 0.03, 1.7, 1.75, dict(mat='siding_brown'))]),
        base=0.03,
        tag='wood',
        dens=30,
    )
    roof_tin(k, b[0], b[1], b[2], b[3], 2.05, 'shed', 'S', pitch=0.18, over=0.28, gover=0.28, wall='planks_grey', rmat='tin_brown')
    k.prop('tub', -24.2, 47.6, 0.03, 0.5)
    k.prop('can', -19.8, 47.4, 0.03, 2.0)
    k.prop('basket2', -19.6, 46.9, 0.03, 0, 1.5, False)
    k.bare = 99.0
