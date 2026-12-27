"""町の配置。x 東 / y 北。
路地（このファイル）は x=0 を南北に通り、南で通りに出る。北の突き当たりの祠の脇を抜けると、北の道と神社（shrine.py）。
東は商店街（market.py）、西は細道と家並み、通りの南側にも家が並ぶ（homes.py）。外まわりの崖や遠景は ring.py。"""

import numpy as np
from kit import Kit, X, Y, Z, V, unit
from parts import *
from fittings import *

from ring import LIMIT, EC, NC, WC, SC  # 猫が動ける範囲と、それを閉じる崖や壁の面
import ring, homes, market, shrine

ES = 5.62  # 南西と南東の 2 階建ての、壁の上端の高さ


def ground(k):
    k.quad('asphalt', (1.05, -22.5, 0), Y, -X, 44.5, 2.1, tag='asphalt', tint=0.5, rot=True)
    # 同じ高さの面どうしが重なると、描くたびに手前が入れ替わって、ちらつく。重なる所は、片方を holes で切り欠く
    k.quad('asphalt', (WC - 6, -26.7, 0), X, Y, EC - WC + 6.2, 4.3, tag='asphalt', tint=0.5, dens=30, holes=[(6, 6 + EC - WC, 4.2, 4.3)])
    for x, y, w, h, t in (
        (-0.95, -17, 0.62, 7.4, 0.12),
        (0.1, -2.6, 0.85, 4.2, 0.9),
        (-1.0, 11.5, 1.95, 0.8, 0.1),
        (-12, -25.6, 9, 0.7, 0.14),
        (4, -24.4, 5, 1.1, 0.85),
        (24.6, -25.4, 3.2, 1.6, 0.2),
        (-24, -24.8, 1.2, 1.9, 0.9),
        (-6.4, 23.4, 7.5, 0.7, 0.12),
        (12.0, 24.6, 4.2, 1.2, 0.85),
        (-20.0, 23.0, 1.7, 3.3, 0.2),
    ):
        k.quad('asphalt', (x, y, 0.003), X, Y, w, h, tint=t, dens=30, uvo=(x + 1.3, y + 0.7))
    for s in (-1, 1):
        drain(k, s * 1.2, -22.5, 22)
        for i in range(37):
            k.box(
                'concrete_dirty',
                (1.35 if s > 0 else -1.47, -22.38 + i * 1.2 + 0.003, -0.1),
                0.12,
                1.194,
                0.142,
                dens=36,
                ch=0.014,
                wear=0.6,
            )  # 縁石
    for x0, x1 in ((WC, -20.35), (-18.1, -1.35), (1.35, 23.3), (28.1, EC)):
        k.box('concrete_dirty', (x0, -22.5, -0.1), x1 - x0, 0.12, 0.16, dens=30, tag='concrete', ch=0.01)
    manhole(k, 0.35, -6.4)
    manhole(k, -3.2, -24.2)
    k.lathe('iron', [(0.12, 0.0005), (0.115, 0.004), (0, 0.004)], V(-0.55, 3.4, 0), 28)
    k.quad('concrete', (-10.9, -22.38, 0.03), X, Y, 9.55, 13.9, tag='concrete', dens=30)
    k.quad('concrete', (1.35, -22.38, 0.03), X, Y, 15.9, 10.5, tag='concrete', dens=30)
    k.quad('gravel', (1.35, -11.88, 0.03), X, Y, 15.9, 9.9, tag='soil', dens=30)
    k.quad('concrete', (1.35, -1.98, 0.03), X, Y, 15.9, 12.0, tag='concrete', dens=30)
    k.quad('grassground', (1.35, 10.02, 0.02), X, Y, 15.9, 12.6, tag='grass', dens=30)
    k.quad('soil', (-18.2, -8.48, 0.04), X, Y, 16.85, 14.6, tag='grass', dens=36)
    k.quad(
        'gravel', (-18.2, 6.12, 0.03), X, Y, 16.85, 16.5, tag='soil', dens=30, holes=[(0, 0.2, 0, 16.5)]
    )  # 塀（x = -18）から西は、路地の土
    k.quad('gravel', (-18.2, -22.38, 0.03), X, Y, 7.3, 13.9, tag='soil', dens=30, holes=[(0, 0.2, 0, 13.9)])
    k.box('concrete', (-1.35, 21.62, -0.1), 2.7, 1.0, 0.135, tag='concrete', dens=44, ch=0.012)
    # ---- 広げた区画
    g = lambda mat, x0, x1, y0, y1, z=0.03, tag='concrete', dens=26, **more: k.quad(
        mat, (x0, y0, z), X, Y, x1 - x0, y1 - y0, tag=tag, dens=dens, **more
    )
    k.box('concrete_dirty', (WC, -26.74, -0.1), EC - WC, 0.14, 0.15, dens=26, tag='concrete', ch=0.01)
    g('concrete', WC, EC, -28.7, -26.74)
    g('gravel', WC, EC, SC, -28.7, tag='soil', dens=22)  # 南側
    g('gravel', WC, -20.35, -22.38, 22.62, tag='soil', dens=22, holes=[(-20.4 - WC, -20.35 - WC, 0, 45)])
    g('soil', -20.4, -18.0, -22.45, 22.62, 0.03, 'soil', 30)
    k.quad('concrete', (-20.35, -22.6, 0.005), X, Y, 2.25, 0.24, tag='concrete', dens=24)  # 西の細道
    paved = (23.15 - WC + 3, 28.25 - WC + 3, 0, 0.1)  # 商店街の敷石が、道の端に掛かる所
    k.quad('asphalt', (WC - 3, 22.5, 0), X, Y, EC - WC + 3.2, 4.15, tag='asphalt', tint=0.4, dens=30, holes=[paved])
    manhole(k, -8.2, 24.9)
    manhole(k, 25.7, -24.6)  # 北の道
    for x0, x1 in ((WC, -20.35), (-18.1, -2.45), (1.7, 23.3), (28.1, EC)):
        k.box('concrete_dirty', (x0, 22.58, -0.1), x1 - x0, 0.13, 0.15, dens=26, tag='concrete', ch=0.01)
    g('soil', WC, -13.2, 26.5, NC, tag='soil', dens=22)
    g('concrete', 17.2, EC, 26.5, 33.0, dens=26)
    g('gravel', 17.2, EC, 33.0, NC, tag='soil', dens=20)
    for x0, x1, d in ((23.15, 23.46, 20), (23.74, 27.66, 34), (27.94, 28.25, 20)):
        k.quad('paver', (x0, -22.5, 0), X, Y, x1 - x0, 45.1, tag='concrete', dens=d, tint=0.5)
    for x in (23.46, 27.66):
        [
            k.quad('paver', (x, y, 0), X, Y, 0.28, h, tag='concrete', dens=20, tint=0.5) for y, h in ((-22.5, 0.12), (22.08, 0.52))
        ]  # 側溝の端
    k.quad('concrete', (17.0, -2.75, 0.032), X, Y, 6.3, 1.6, tag='concrete', dens=30)
    for x0, x1, y0, y1 in (
        (17.25, 23.3, -22.38, -21.9),
        (28.1, 35.8, -22.38, -21.9),
        (17.25, 23.3, 22.3, 22.62),
        (28.1, 35.8, 22.0, 22.62),
        (28.1, 35.8, 12.9, 14.5),
        (28.1, 35.8, -3.2, 1.4),
    ):
        g('concrete', x0, x1, y0, y1)
    g('gravel', 35.8, EC, -22.38, 22.62, tag='soil', dens=26)
    for x0, x1 in ((17.05, 23.35), (28.05, 35.85)):
        k.collide(
            [(x0, -22.4, -0.02), (x1, -22.4, -0.02), (x1, 22.6, -0.02), (x0, -22.4, -0.02), (x1, 22.6, -0.02), (x0, 22.6, -0.02)],
            'concrete',
        )  # 店の床下（描かない。万一のための受け）
    riser = lambda a, b: k.quad(
        'concrete_dirty', (*a, -0.03), unit(V(b[0] - a[0], b[1] - a[1], 0)), Z, float(np.hypot(b[0] - a[0], b[1] - a[1])), 0.0605, dens=16
    )  # 一段高い地面のへり
    for a, b in (
        ((WC, 26.5), (shrine.B['x0'], 26.5)),
        ((17.2, 26.5), (EC, 26.5)),
        ((28.1, 14.5), (28.1, 12.9)),
        ((28.1, 1.4), (28.1, -3.2)),
        ((23.3, -2.75), (23.3, -1.15)),
        ((23.3, -22.38), (23.3, -21.9)),
        ((23.3, 22.3), (23.3, 22.62)),
        ((28.1, -21.9), (28.1, -22.38)),
        ((28.1, 22.62), (28.1, 22.0)),
        ((EC, 22.62), (28.1, 22.62)),
        ((23.3, 22.62), (1.35, 22.62)),
        ((-20.4, -22.45), (-18.0, -22.45)),
    ):
        riser(a, b)


def w1(k):
    """南西: 2 階建てのモルタルの家。"""
    k.label = '路地 南西の 2 階'
    x0, x1, y0, y1 = -10.4, -2.25, -21.2, -9.7
    O = dict(
        E=[
            ('door', 1.0, 0.03, 1.75, 2.1),
            ('koshi', 4.0, 1.05, 1.6, 1.1),
            ('sash', 7.6, 0.95, 1.7, 1.2),
            ('sash', 1.2, 3.65, 1.7, 1.25),
            ('sash', 5.0, 3.65, 1.7, 1.25),
            ('slit', 9.3, 3.95, 0.6, 0.8),
        ],
        S=[('sash', 1.2, 0.95, 1.7, 1.2), ('big', 4.4, 0.45, 2.5, 1.95), ('sash', 1.0, 3.65, 1.7, 1.2), ('sash', 5.0, 3.65, 1.7, 1.2)],
        N=[('slit', 1.2, 1.5, 0.6, 0.8), ('frost', 4.6, 1.2, 1.2, 0.9), ('sash', 3.0, 3.7, 1.7, 1.1)],
        W=[('sash', 2, 1.0, 1.7, 1.2), ('sash', 6, 3.7, 1.7, 1.1)],
    )
    F = walls(k, x0, x1, y0, y1, ES, 'mortar_beige', O, band=(2.98,))
    roof(k, x0, x1, y0, y1, ES, 'gable', 'y', wall='mortar_beige', down=('E',))
    skirt(k, F['E'], 0.3, 11.2, 2.92, 0.92, down=(10.5, 0.86))
    skirt(k, F['S'], 0.2, 7.9, 2.92, 0.92)
    acshelf(k, F['E'], 8.3, 2.98, 0.98)
    meter(k, F['E'], 3.2, 1.45)
    pipes(k, F['E'], 6.6, 2.3)
    k.prop('ac1', x1 + 0.33, y0 + 6.1, 0.03, np.pi / 2)
    gasmeter(k, F['E'], 9.55, 0.8)
    k.box('sign', F['E'].P(2.95, 1.55, 0.0), 0.20, 0.09, 0.012, eu=Y, ev=Z, ch=0.002)
    F['E'].box('postbox', 2.93, 1.15, 0, 0.26, 0.32, 0.12, ch=0.01)
    f = F['E']  # 2 階の手すり
    for i in range(15):
        f.box('alu', 4.9 + i * 0.135, 3.55, 0.16, 0.014, 0.55, 0.014, ch=0.001, tint=0.25)
    for z in (3.52, 4.08):
        f.box('alu', 4.85, z, 0.15, 1.98, 0.035, 0.035, ch=0.004, tint=0.25, tag='metal')
    for u in (4.85, 6.8):
        f.box('alu', u, 4.08, 0, 0.03, 0.03, 0.17, tint=0.25)
    pots(k, -1.62, -13.6, ['potplant_a', 'planter1', 'potplant_b'], 0.72)
    pots(k, -1.62, -20.2, ['claypot', 'potplant_c', 'claypot'], 0.30)
    k.prop('periwinkle_1', -1.62, -12.86, 0.34)
    k.prop('periwinkle_2', -1.45, -12.8, 0.34, 1.0)
    k.prop('periwinkle_3', -1.8, -12.9, 0.34, 2.0)
    k.prop('bucket', -1.75, -11.1, 0.03, 0.4)
    k.prop('broom', -2.16, -10.6, 0.03, np.pi / 2)
    k.prop('stool', -1.75, -16.9, 0.03, 0.5)
    k.prop('potplant_c', -1.75, -16.9, 0.47, 2.0)


def w2(k):
    """西の平屋。縁側と庭。朝日が庭に入る。"""
    k.label = '路地 西の平屋'
    x0, x1, y0, y1 = -17.2, -9.4, -7.4, 5.0
    zw = 2.95
    O = dict(
        E=[
            ('shoji', 1.0, 0.48, 3.5, 1.95, dict(frame='planks_dark')),
            ('shoji', 5.0, 0.48, 3.5, 1.95, dict(frame='planks_dark')),
            ('koshi', 9.7, 1.1, 1.6, 1.0, dict(frame='planks_dark')),
        ],
        S=[('sash', 2, 1.0, 1.7, 1.2)],
        N=[('sash', 2, 1.0, 1.7, 1.2)],
        W=[],
    )
    F = walls(k, x0, x1, y0, y1, zw, 'mortar_yellow', O, corner='beam', tag='wood', band=(2.52,))
    roof(k, x0, x1, y0, y1, zw, 'hip', 'y', pitch=0.48, over=1.15, down=('E',))
    f = F['E']
    for i in range(10):
        f.box('deck', 0.5, 0.40, 0.02 + i * 0.098, 8.6, 0.03, 0.092, dens=44, ch=0.004, along=0)  # 縁側
    k.collide(box_tris((x1, y0 + 0.5, 0.30), (x1 + 1.0, y0 + 9.1, 0.43)), 'wood')
    for u in (0.55, 3.3, 6.1, 8.95):
        f.box('beam', u, 0, 0.86, 0.09, 0.40, 0.09, along=1)
        f.box('beam', u, 0.43, 0.90, 0.10, 2.03, 0.10, along=1)
        k.lathe('stone', [(0, 0.0), (0.17, 0.0), (0.15, 0.09), (0, 0.10)], f.P(u + 0.05, 0, 0.92), 14)
        k.collide(box_tris(f.P(u, 0.43, 0.90), f.P(u + 0.1, 2.4, 1.0)), 'wood')
    f.box('beam', 0.4, 2.42, 0.88, 8.8, 0.16, 0.11, along=0)
    f.box('beam', 0.5, 0.30, 0.94, 8.6, 0.10, 0.035, along=0)
    windbell(k, f.P(4.78, 2.42, 0.935), f.eu, 0.5)  # 縁側から跳べば、前足が届く
    k.cbox('stone', (x1 + 1.32, -2.6, 0.04), (0.45, 1.1, 0.20), ch=0.05, dens=44, tag='concrete')  # 沓脱石
    G = np.random.default_rng(5)
    for i, (x, y) in enumerate(
        ((-7.6, -2.5), (-6.9, -1.95), (-6.15, -1.6), (-5.4, -1.15), (-4.6, -1.0), (-3.8, -0.75), (-3.0, -0.65), (-2.25, -0.6))
    ):  # 飛石
        m = 11
        a = np.linspace(0, 2 * np.pi, m, endpoint=False) + G.uniform(-0.15, 0.15, m)
        r = G.uniform(0.23, 0.31) * G.uniform(0.88, 1.1, m)
        P = np.stack([x + np.cos(a) * r, y + np.sin(a) * r * 0.85, np.full(m, 0.095)], 1)
        C = V(x, y, 0)
        k.poly('stone', C + (P - C) * (0.90, 0.90, 1), X, dens=44, tag='concrete', up=Z)
        stone_edge(k, P, C)
    c = V(-6.1, 2.7, 0.04)  # 石灯籠
    k.lathe(
        'stone',
        [(0, 0), (0.24, 0), (0.23, 0.10), (0.15, 0.15), (0.10, 0.20), (0.095, 0.75), (0.13, 0.80), (0.20, 0.86), (0.20, 0.93), (0, 0.94)],
        c,
        6,
        wear=0.6,
    )
    for i in range(4):
        a = i * np.pi / 2 + 0.78
        k.cbox('stone', c + V(np.cos(a) * 0.12, np.sin(a) * 0.12, 0.93), (0.05, 0.05, 0.20), yaw=a)
    k.lathe(
        'stone',
        [(0, 1.12), (0.30, 1.12), (0.32, 1.16), (0.18, 1.27), (0.07, 1.33), (0.05, 1.36), (0.07, 1.42), (0.045, 1.49), (0, 1.52)],
        c,
        6,
        wear=0.8,
    )
    k.collide(box_tris(c - V(0.16, 0.16, 0), c + V(0.16, 0.16, 1.30)), 'concrete')
    k.collide(box_tris(c + V(-0.27, -0.27, 1.10), c + V(0.27, 0.27, 1.24)), 'concrete')
    c = V(-7.5, 0.9, 0.04)
    k.lathe('stone', [(0, 0), (0.27, 0), (0.30, 0.12), (0.28, 0.34), (0.25, 0.36), (0.19, 0.35), (0.17, 0.27), (0, 0.25)], c, 18, wear=0.7)
    k.lathe('water', [(0.178, 0.315), (0, 0.3151)], c, 24)
    k.gadget('basin', c + V(0, -0.178, 0.29), -Y, 0.3, 0.08, 0.356)
    k.collide(box_tris(c - V(0.25, 0.25, 0), c + V(0.25, 0.25, 0.35)), 'concrete')  # 手水鉢
    k.tube('bamboo', [c + V(0.55, 0.2, 0), c + V(0.55, 0.2, 0.62)], 0.028, 10)
    k.tube('bamboo', [c + V(0.62, 0.22, 0.60), c + V(0.10, 0.04, 0.52)], 0.02, 10)
    k.prop('tree', -5.0, 3.6, 0.02, 0.7, 1.0)
    k.prop('rock_a', -4.0, 4.6, 0.0, 1.0, 0.62)
    k.prop('rock_b', -7.0, 3.6, 0, 2.2, 0.55)
    k.prop('rock_c', -3.0, -4.4, 0, 0.4, 0.6)
    k.prop('rock_d', -4.5, -6.4, 0, 3.0, 0.5)
    for i in range(46):  # 低木の植え込み
        t = i / 46
        x, y = (-2.05 + G.normal(0, 0.12), -8.2 + t * 6.6) if i < 26 else (-2.1 + G.normal(0, 0.16), 0.6 + (i - 26) * 0.27)
        k.prop(
            ['shrub1_a', 'shrub1_b', 'shrub1_c', 'shrub4_a', 'shrub4_b'][G.integers(5)],
            x,
            y,
            0.03,
            G.uniform(0, 6.3),
            G.uniform(1.3, 2.3),
            False,
        )
    for i in range(30):
        k.prop(
            'fern_' + 'abcd'[G.integers(4)],
            *((-7.0, 3.6) if i < 9 else (-3.2, -4.9) if i < 18 else (-4.3, -6.7) if i < 24 else (-4.6, 4.7)) + G.normal(0, 0.55, 2),
            0.03,
            G.uniform(0, 6.3),
            G.uniform(0.5, 0.9),
            False,
        )
    for a in range(18):
        y = -8.25 + a * 0.075
        k.tube('bamboo', [V(-8.6 + a * 0.32, -8.2, 0.02), V(-8.6 + a * 0.32, -8.2, 1.25 + 0.02 * (a % 3))], 0.021, 8)
    for z in (0.35, 0.95):
        k.tube('bamboo', [V(-8.8, -8.16, z), V(-2.4, -8.16, z)], 0.017, 8)
    a, b = V(-3.4, -6.6, 0), V(-3.4, -3.2, 0)  # 物干し
    for p in (a, b):
        k.tube('steel', [p, p + Z * 1.75], 0.017, 10)
        k.tube('steel', [p + Z * 1.72 - X * 0.28, p + Z * 1.72 + X * 0.28], 0.011, 8)
        k.cbox('concrete', p + Z * 0.02, (0.36, 0.36, 0.12), dens=0, ch=0.02, tag='concrete')
    for s, h in ((-0.22, 1.75), (0.22, 1.75)):
        k.tube('bamboo', [a + X * s + Z * h - Y * 0.3, b + X * s + Z * h + Y * 0.3], 0.015, 10)
    laundry(k, 'cloth_white', V(-3.62, -6.3, 1.74), Y, 0.85, 0.95, 1)
    laundry(k, 'cloth_blue', V(-3.62, -5.3, 1.74), Y, 0.34, 0.8, 2)
    laundry(k, 'cloth_white', V(-3.62, -4.85, 1.74), Y, 0.34, 0.78, 3)
    laundry(k, 'cloth_white', V(-3.18, -6.0, 1.74), Y, 1.5, 1.25, 4)
    laundry(k, 'cloth_indigo', V(-3.18, -4.3, 1.74), Y, 0.6, 0.62, 5)
    k.prop('tub', -8.75, 3.0, 0.04, 0.2)
    k.prop('can', -7.9, 1.75, 0.04, 2.3)
    k.prop('claypot', -8.8, 3.9, 0.04, 0)
    k.prop('calathea_b', -8.8, 3.9, 0.20, 0, 1.0, False)
    k.prop('potplant_b', -8.7, 4.55, 0.04, 1.0)
    blockwall(k, (-1.42, -8.6), (-1.42, -1.25))
    blockwall(k, (-1.42, 0.05), (-1.42, 6.1))
    blockwall(k, (-1.5, 6.1), (-9.0, 6.1), h=1.4)
    blockwall(k, (-10.9, -8.6), (-1.45, -8.6), h=1.6, sukashi=False)
    for y in (-1.33, 0.13):
        k.cbox('concrete_dirty', (-1.42, y, 0), (0.26, 0.26, 1.78), dens=44, tag='concrete', ch=0.012, wear=0.6)
    k.box('sign', V(-1.285, 0.06, 1.35), 0.16, 0.085, 0.012, eu=Y, ev=Z, ch=0.002)
    k.box('postbox', V(-1.29, -1.46, 1.05), 0.24, 0.30, 0.11, eu=Y, ev=Z, ch=0.01)


def w3(k):
    """北西: 焼杉の 2 階建て。1 階の屋根がぐるりと回る。"""
    k.label = '路地 北西の 2 階'
    x0, x1, y0, y1 = -10.2, -2.5, 8.0, 20.6
    O = dict(
        E=[
            ('koshi', 1.0, 1.0, 1.7, 1.15, dict(frame='planks_dark')),
            ('koshi', 4.2, 1.0, 1.7, 1.15, dict(frame='planks_dark')),
            ('door', 8.0, 0.03, 1.8, 2.1),
            ('koshi', 1.4, 3.95, 2.0, 1.1, dict(frame='planks_dark')),
            ('koshi', 6.6, 3.95, 2.0, 1.1, dict(frame='planks_dark')),
        ],
        S=[('sash', 1.2, 1.0, 1.7, 1.2), ('sash', 4.6, 1.0, 1.7, 1.2), ('sash', 3.0, 3.95, 1.7, 1.05)],
        N=[('sash', 3, 3.95, 1.7, 1.0)],
        W=[('sash', 3, 3.95, 1.7, 1.0)],
    )
    F = walls(k, x0, x1, y0, y1, 5.7, 'yakisugi', O, corner='beam', tag='wood')
    roof(k, x0, x1, y0, y1, 5.7, 'gable', 'y', pitch=0.46, wall='yakisugi', down=('E',))
    skirt(k, F['E'], -0.2, 12.8, 3.2, 1.05, pitch=0.36, down=(12.0, 0.99))
    skirt(k, F['S'], 0.1, 7.9, 3.2, 1.35, pitch=0.36)
    k.prop('ac2', x1 + 0.86, y0 + 4.4, 3.0, np.pi / 2)
    [k.beam('beam', V(x1 + 0.10, y0 + y, 2.965), V(x1 + 1.14, y0 + y, 2.965), 0.07, 0.07) for y in (4.0, 4.8)]
    [k.box('beam', V(x1 + 1.02, y0 + y - 0.035, 2.80), 0.07, 0.07, 0.14, along=2) for y in (4.0, 4.8)]
    meter(k, F['E'], 7.2, 1.45)
    f = F['E']
    for i in range(24):
        p = f.P(0.6 + i * 0.24, 0, 0.02 + 0.32)
        q = f.P(0.6 + i * 0.24, 0.95, 0.06)
        k.tube('bamboo', [p, p + (q - p) * 0.45 + f.n * 0.06, q], 0.016, 7)  # 犬矢来
    for t in (0.3, 0.7):
        a = f.P(0.5, 0.95 * t, 0.36 - 0.26 * t + 0.07)
        k.tube('bamboo', [a, a + f.eu * 5.8], 0.013, 7)
    cloth(k, 'cloth_indigo', f.P(8.02, 2.06, 0.10), Y, 1.76, 0.52, 9, nx=20, amp=0.018)
    k.tube('bamboo', [f.P(7.85, 2.07, 0.10), f.P(9.95, 2.07, 0.10)], 0.014, 8)  # 暖簾
    pots(k, -1.72, 14.6, ['potplant_b', 'claypot', 'potplant_a'], 0.55)
    k.prop('shrub3_a', -1.72, 15.15, 0.20, 0, 1.0, False)
    pots(k, -1.72, 18.6, ['planter2'], 0.5, yaw=np.pi / 2)
    for i in range(6):
        k.prop('periwinkle_%d' % (i % 6 + 1), -1.72 + 0.05 * (i % 2), 18.15 + i * 0.18, 0.36, i * 1.1, 1.0, False)


def e1(k):
    """南東: 白い 2 階建て。"""
    k.label = '路地 南東の 2 階'
    x0, x1, y0, y1 = 2.35, 10.6, -21.2, -12.6
    O = dict(
        W=[
            ('sash', 1.0, 0.95, 1.7, 1.2),
            ('frost', 4.0, 1.25, 1.2, 0.9),
            ('door', 6.2, 0.03, 1.7, 2.1),
            ('sash', 1.1, 3.65, 1.7, 1.2),
            ('sash', 5.0, 3.65, 1.7, 1.2),
        ],
        N=[('slit', 5.6, 1.5, 0.6, 0.8), ('frost', 2.6, 1.2, 1.2, 0.9), ('sash', 3.4, 3.7, 1.7, 1.1)],
        S=[('big', 1.2, 0.45, 2.5, 1.95), ('sash', 5.2, 0.95, 1.7, 1.2), ('sash', 1.4, 3.65, 1.7, 1.2), ('sash', 5.2, 3.65, 1.7, 1.2)],
        E=[('sash', 3, 3.65, 1.7, 1.2)],
    )
    F = walls(k, x0, x1, y0, y1, ES, 'mortar_white', O, band=(2.98,))
    roof(k, x0, x1, y0, y1, ES, 'gable', 'x', wall='mortar_white', down=('N',))
    skirt(k, F['W'], 0.2, 8.4, 2.92, 0.95, down=(0.4, 0.89))
    skirt(k, F['N'], 0.3, 7.6, 2.92, 0.9)
    f = F['W']
    meter(k, f, 3.35, 1.45)
    k.prop('ac2', x0 - 0.33, y1 - 3.4, 0.03, -np.pi / 2)
    pipes(k, f, 3.0, 2.3)
    lpg(k, V(x0 + 3.2, y1 + 0.42, 0.03), Y, X)
    gasmeter(k, F['N'], 3.6, 0.8)
    k.prop('trashcan', 1.72, -14.2, 0.03, 1.2)
    k.prop('crate_y', 1.7, -13.25, 0.03, 0.1)
    k.prop('crate_r', 1.72, -13.22, 0.285, 1.4)
    pots(k, 1.65, -20.8, ['potplant_c', 'claypot', 'potplant_b', 'claypot'], 0.42)
    k.prop('shrub3_b', 1.65, -20.38, 0.2, 0, 1.0, False)
    k.prop('shrub3_c', 1.65, -19.54, 0.2, 0, 1.0, False)
    k.prop('hose', x0 - 0.02, -18.1, 1.0, -np.pi / 2, 1.0, False)


def e2(k):
    """東の平屋と、路地沿いのトタンの物置。"""
    k.label = '路地 東の平屋'
    x0, x1, y0, y1 = 5.0, 13.2, -11.3, -2.6
    O = dict(
        W=[('sash', 1.0, 0.95, 1.7, 1.2), ('door', 4.0, 0.03, 1.7, 2.1), ('koshi', 6.4, 1.1, 1.4, 1.0, dict(frame='planks_dark'))],
        N=[('frost', 2, 1.2, 1.2, 0.9), ('slit', 5.4, 1.5, 0.6, 0.8)],
        S=[('sash', 3, 1.0, 1.7, 1.2)],
        E=[],
    )
    F = walls(k, x0, x1, y0, y1, 2.95, 'planks_dark', O, corner='beam', tag='wood')
    roof(k, x0, x1, y0, y1, 2.95, 'gable', 'y', pitch=0.45, over=0.75, wall='planks_dark', down=('W',))
    a0, a1, b0, b1 = 1.62, 4.15, -10.9, -6.6
    h0, h1 = 2.02, 2.42
    g = faces(k, a0, a1, b0, b1)  # 物置
    for f, ff in g.items():
        hh = (h0, h1) if f == 'S' else (h1, h0) if f == 'N' else (h0, h0) if f == 'W' else (h1, h1)
        holes = [(0.5, 2.1, 0.0, 1.8)] if f == 'N' else [(1.2, 2.5, 1.0, 1.6)] if f == 'W' else []
        k.quad('planks_grey', ff.P(0, 0.06), ff.eu, Z, ff.L, min(hh) - 0.06, holes=holes, tag='wood', uvo=(ff.o @ ff.eu, 0), tint=0.6)
        if f in 'SN':
            L = ff.L
            k.poly('planks_grey', [ff.P(0, h0), ff.P(L, h0), ff.P(L if f == 'S' else 0, h1)], ff.eu, tag='wood', up=ff.n)
        for u in (0, ff.L - 0.08):
            ff.box('beam', u, 0, 0, 0.08, min(hh), 0.02, along=1)
    window(k, g['W'], 1.2, 1.06, 1.3, 0.6, 'frost', 'planks_dark')
    [g['N'].box('planks_grey', 0.5 + i * 0.133, 0.06, -0.06, 0.127, 1.78, 0.02, along=1, tint=0.3) for i in range(12)]
    k.collide(box_tris((a1 - 2.1, b1 - 0.05, 0), (a1 - 0.5, b1, 1.86)), 'wood')
    g['N'].box('beam', 0.5, 0.5, -0.04, 1.6, 0.08, 0.025)
    g['N'].box('beam', 0.5, 1.4, -0.04, 1.6, 0.08, 0.025)
    es = unit(V(a1 - a0 + 0.3, 0, (h1 - h0) * 1.12))
    A = V(a0 - 0.30, b1 + 0.22, h0 - 0.02)
    corrugated(k, A, -Y, es, b1 - b0 + 0.44, (a1 - a0 + 0.42) / es[0])
    for y in (b0 + 0.02, (b0 + b1) / 2, b1 - 0.08):
        k.beam('beam', V(a0 - 0.24, y, h0 - 0.065), V(a1 + 0.05, y, h1 - 0.01), 0.05, 0.07)
    k.prop('tub', 2.0, -5.9, 0.03, 0.7)
    k.prop('ladder', 3.55, -5.75, 0.03, 0.4)
    k.prop('box', 1.85, -5.05, 0.03, 0.3)
    k.prop('box', 2.4, -5.15, 0.03, 1.7, 0.9)
    k.prop('crate_y', 2.95, -5.0, 0.03, 0.2)
    k.prop('potplant_a', 4.5, -4.9, 0.03, 1.0)
    k.prop('ac1', 8.6, y1 + 0.33, 0.03, np.pi)
    pipes(k, F['N'], 3.7, 2.3)
    blockwall(k, (1.45, -2.5), (1.45, -6.35), h=1.2, sukashi=False)
    blockwall(k, (4.6, -2.32), (1.45, -2.32), h=1.2, sukashi=False)


def e3(k):
    """東の 2 階建て。1 階屋根の上に物干し台。"""
    k.label = '路地 東の 2 階'
    x0, x1, y0, y1 = 2.75, 11.2, -0.75, 9.2
    O = dict(
        W=[
            ('door', 0.8, 0.03, 1.7, 2.1),
            ('koshi', 3.4, 1.1, 1.5, 1.05),
            ('sash', 6.4, 0.95, 1.7, 1.2),
            ('big', 2.6, 3.55, 2.5, 1.75),
            ('sash', 6.8, 3.75, 1.7, 1.15),
        ],
        S=[('slit', 1.5, 1.5, 0.6, 0.8), ('frost', 4.4, 1.2, 1.2, 0.9), ('sash', 3, 3.75, 1.7, 1.1)],
        N=[('sash', 1.4, 1.0, 1.7, 1.2), ('sash', 5.0, 1.0, 1.7, 1.2), ('sash', 1.4, 3.75, 1.7, 1.1), ('sash', 5.0, 3.75, 1.7, 1.1)],
        E=[('sash', 3, 3.75, 1.7, 1.1)],
    )
    F = walls(k, x0, x1, y0, y1, 5.75, 'mortar_grey', O, band=(3.02,))
    roof(k, x0, x1, y0, y1, 5.75, 'hip', 'y', pitch=0.45, down=('W',))
    f = F['W']
    skirt(k, f, 0.1, 9.8, 3.02, 1.28, pitch=0.30, down=(9.3, 1.22))
    skirt(k, F['N'], 0.3, 8.0, 3.02, 0.9, pitch=0.32)
    u0, u1, d1, zd = 2.2, 5.9, 1.22, 3.34  # 物干し台
    for i in range(12):
        f.box('planks_grey', u0, zd - 0.03, 0.04 + i * 0.099, u1 - u0, 0.03, 0.088, dens=44, along=0, ch=0.004)
    k.collide(box_tris(f.P(u0, zd - 0.06, 0) * (1, 1, 1), f.P(u1, zd, d1)), 'wood')
    for u in (u0, (u0 + u1) / 2, u1 - 0.06):
        f.box('beam', u, 2.66, d1 - 0.10, 0.06, zd - 2.66 + 1.0, 0.06, along=1)
        f.box('beam', u, zd - 0.10, 0, 0.06, 0.07, d1, along=2)
    for z in (0.55, 0.97):
        f.box('beam', u0, zd + z, d1 - 0.10, u1 - u0, 0.05, 0.05, along=0)
        [f.box('beam', u, zd + z, 0.02, 0.05, 0.05, d1 - 0.10, along=2) for u in (u0, u1 - 0.06)]
    k.collide(box_tris(f.P(u0, zd + 0.5, d1 - 0.10), f.P(u1, zd + 1.02, d1 - 0.04)), 'wood')
    for u in (u0, u1 - 0.06):
        k.collide(box_tris(f.P(u, zd + 0.5, 0), f.P(u + 0.06, zd + 1.02, d1 - 0.05)), 'wood')
    for i in range(22):
        f.box('planks_grey', u0 + 0.1 + i * 0.168, zd + 0.05, d1 - 0.085, 0.035, 0.9, 0.015, along=1)
    k.tube('steel', [f.P(u0, 5.05, 0.75), f.P(u1, 5.05, 0.75)], 0.014, 8)
    [k.tube('steel', [f.P(u, 5.05, 0), f.P(u, 5.05, 0.82)], 0.012, 8) for u in (u0 + 0.3, u1 - 0.3)]
    laundry(k, 'cloth_white', f.P(u0 + 0.5, 5.04, 0.75), -Y, 0.8, 0.9, 21)
    laundry(k, 'cloth_blue', f.P(u0 + 1.5, 5.04, 0.75), -Y, 0.34, 0.75, 22)
    laundry(k, 'cloth_white', f.P(u0 + 2.0, 5.04, 0.75), -Y, 0.34, 0.75, 23)
    meter(k, f, 2.8, 1.45)
    k.prop('ac1', x0 - 0.33, 5.0, 0.03, -np.pi / 2)
    pipes(k, f, 4.95 - 0.3, 2.5)
    gasmeter(k, f, 8.6, 0.8)
    k.prop('ac2', 5.6, y0 - 0.33, 0.03, 0)
    pipes(k, F['S'], 3.5, 2.4)
    lpg(k, V(9.4, y0 - 0.38, 0.03), -Y, X)
    pots(k, 1.72, 6.7, ['planter2'], 0.4, yaw=np.pi / 2)
    [k.prop('periwinkle_%d' % (i % 6 + 1), 1.72 + 0.04 * (-1) ** i, 6.3 + i * 0.15, 0.36, i, 1.0, False) for i in range(6)]
    pots(k, 1.68, 1.55, ['potplant_a', 'potplant_c', 'claypot'], 0.45)
    k.prop('fern_a', 1.68, 2.45, 0.2, 0, 0.5, False)


def e4(k):
    """北東の空き地。草と土管。"""
    blockwall(k, (1.6, 9.75), (16.9, 9.75), h=1.6, sukashi=False)
    woodfence(k, (17.0, 9.9), (17.0, 22.4), 1.8)
    woodfence(k, (16.9, 22.3), (12.6, 22.3), 1.8)
    woodfence(k, (12.0, 22.3), (1.7, 22.3), 1.8)
    for i in range(5):
        x, y = 1.72, 10.9 + i * 2.6
        k.tube('beam', [V(x, y, 0), V(x, y, 0.62)], 0.035, 10)
        k.collide(box_tris((x - 0.04, y - 0.04, 0), (x + 0.04, y + 0.04, 0.62)), 'wood')
    for z in (0.32, 0.54):
        for i in range(4):
            k.wire(V(1.72, 10.9 + i * 2.6, z), V(1.72, 13.5 + i * 2.6, z), 0.05, 0.007, 'rope')
    r0, r1, L = 0.46, 0.56, 2.3
    th = np.linspace(0, 2 * np.pi, 33)
    d = unit(V(0.35, 1, 0))
    s = np.cross(d, Z)
    c0 = V(9.2, 15.0, 0.02)
    for a, z in ((-0.575, r1), (0.575, r1), (0, r1 + r1 * 2 * 0.866)):
        c = c0 + s * a + Z * z
        ring = lambda r, t: c + np.outer(np.cos(th) * r, s) + np.outer(np.sin(th) * r, Z) + d * t
        N = np.outer(np.cos(th), s) + np.outer(np.sin(th), Z)
        T = np.array([(i, i + 1, i + 34, i, i + 34, i + 33) for i in range(32)]).reshape(-1, 3)
        for r, sg in ((r1, 1), (r0, -1)):
            cid = k.chart(2 * np.pi * r, L, 36)
            P = np.concatenate([ring(r, 0), ring(r, L)])
            C = np.concatenate([np.stack([np.full(33, cid), th * r, np.full(33, t)], 1) for t in (0, L)])
            U = np.concatenate([np.stack([th * r, np.full(33, t)], 1) for t in (0, L)])
            k.add('concrete_dirty', 'L', P, np.tile(N, (2, 1)) * sg, U, C, T if sg < 0 else T[:, ::-1], 0.4, 1.0, 0.5)
            k.collide(P[T if sg < 0 else T[:, ::-1]], 'concrete')
        for t, sg in ((0, -1), (L, 1)):
            P = np.concatenate([ring(r0, t), ring(r1, t)])
            k.add(
                'concrete_dirty',
                'V',
                P,
                d * sg,
                np.concatenate([np.stack([th * r0, th * 0], 1), np.stack([th * r0, th * 0 + 0.1], 1)]),
                None,
                T if sg > 0 else T[:, ::-1],
                0.4,
            )
            k.collide(P[T if sg > 0 else T[:, ::-1]], 'concrete')
    for y in (0.45, 1.85):
        k.cbox('planks_grey', c0 + d * y - s * 0.0, (2.3, 0.10, 0.06), yaw=np.arctan2(s[1], s[0]))
    k.scatter.append(dict(kind='grass', x0=1.75, x1=16.9, y0=9.95, y1=22.2))
    k.scatter.append(dict(kind='moss', x0=-8.3, x1=-1.55, y0=-8.4, y1=6.0))
    k.prop('crate_r', 7.6, 15.3, 0.02, 0.5)
    k.prop('rock_b', 13.2, 19.4, 0, 1.0, 0.7)
    k.prop('rock_c', 5.1, 19.6, 0, 1.0, 0.5)
    k.prop('tree', 13.9, 12.6, 0, 3.4, 1.12)
    G = np.random.default_rng(8)
    for i in range(60):
        x, y = G.uniform(2.2, 16.4), G.uniform(10.3, 21.8)
        k.prop(
            ['dandelion_a', 'dandelion_b', 'dandelion_c', 'nettle_a', 'nettle_b', 'weed_a', 'shrub3_a', 'shrub3_d'][G.integers(8)],
            x,
            y,
            0.02,
            G.uniform(0, 6.3),
            G.uniform(0.9, 1.6),
            False,
        )


def north(k):
    """突き当たりの塀と祠。"""
    blockwall(k, (1.6, 22.55), (-0.95, 22.55), h=2.0, sukashi=False)
    blockwall(k, (-2.4, 22.55), (-10.4, 22.55), h=2.0, sukashi=False)
    [k.cbox('concrete_dirty', (x, 22.55, 0), (0.24, 0.24, 2.14), dens=36, tag='concrete', ch=0.012, wear=0.6) for x in (-0.95, -2.4)]
    c = V(0, 22.12, 0.03)
    k.cbox('stone', c, (1.05, 0.62, 0.26), dens=44, tag='concrete', ch=0.03)
    k.cbox('stone', c + Z * 0.26, (0.80, 0.50, 0.16), dens=44, tag='concrete', ch=0.02)
    b = c + Z * 0.42
    for x in (-0.29, 0.29):
        for y in (-0.17, 0.17):
            k.cbox('hinoki_dark', b + V(x, y, 0), (0.045, 0.045, 0.62), along=2)
    k.cbox('hinoki_dark', b, (0.66, 0.42, 0.03), dens=0)
    k.cbox('hinoki_dark', b + V(0, 0.18, 0.03), (0.58, 0.015, 0.58))
    [k.cbox('hinoki_dark', b + V(x, 0, 0.03), (0.015, 0.34, 0.58)) for x in (-0.29, 0.29)]
    k.cbox('hinoki_dark', b + V(0, -0.185, 0.52), (0.62, 0.03, 0.08))
    k.prop('catstatue', 0, 22.12, 0.48, 0, 1.25, False)
    for s in (-1, 1):
        es = unit(V(-s, 0, 0.62))
        A = b + V(s * 0.50, -0.38 if s > 0 else 0.36, 0.52)
        eu = Y * s
        corrugated(k, A, eu, es, 0.74, 0.59, mat='copper', pitch=0.05, amp=0.003, tag='tin', dens=60)
    k.tube('copper', [b + V(0, -0.40, 0.835), b + V(0, 0.38, 0.835)], 0.028, 10)
    k.collide(box_tris(b + V(-0.3, -0.2, 0), b + V(0.3, 0.2, 0.6)), 'wood')
    k.prop('potplant_c', -0.62, 21.75, 0.03, 1.0)
    k.prop('potplant_c', 0.62, 21.75, 0.03, 2.0)


def edges(k):
    """路地の区画を囲む塀。通り抜けの穴と、電柱・電線。"""
    blockwall(k, (17.0, 9.7), (17.0, -1.15), h=1.8, sukashi=False)
    blockwall(k, (17.0, -2.75), (17.0, -22.3), h=1.8, sukashi=False)
    blockwall(k, (-18.0, -22.3), (-18.0, 22.5), h=1.8, sukashi=False, doors=((12.6, 13.4, 0.6), (29.2, 30.0, 0.6)))
    blockwall(k, (-10.4, 22.5), (-18.0, 22.5), h=1.8, sukashi=False)
    blockwall(k, (-10.6, -22.3), (-18.0, -22.3), h=1.6)
    blockwall(k, (17.0, -22.3), (10.9, -22.3), h=1.6)
    for y in (-1.15, -2.75):
        k.cbox('concrete_dirty', (17.0, y, 0), (0.24, 0.24, 1.95), dens=36, tag='concrete', ch=0.012, wear=0.6)
    homes.gatewall(k, (-20.4, -22.3), (-31.2, -22.3), [(5.4, 7.0)], 1.45, True)
    homes.gatewall(k, (-31.2, 22.45), (-20.4, 22.45), [(3.2, 4.6)], 1.5)
    blockwall(k, (-20.42, 22.4), (-20.42, 21.2), h=1.5, sukashi=False)
    blockwall(k, (-20.42, -21.4), (-20.42, -22.3), h=1.45, sukashi=False)
    G = np.random.default_rng(12)
    for i in range(120):  # 塀ぎわの雑草
        s = G.choice([-1, 1])
        y = G.uniform(-21.8, 21.6)
        x = s * (1.36 + G.uniform(-0.02, 0.05))
        k.prop(
            ['weed_a', 'weed_b', 'weed_c', 'weed_d', 'weed_e', 'dandelion_c', 'dandelion_d', 'nettle_c', 'fern_d'][G.integers(9)],
            x,
            y,
            0.0,
            G.uniform(0, 6.3),
            G.uniform(0.6, 1.15),
            False,
        )
    homes.verge(k, (23, 22.72), (3, 22.72), 26, 501, 0.12, 0.0)
    homes.verge(k, (-3, 22.72), (-18, 22.72), 22, 502, 0.12, 0.0)
    homes.verge(k, (-21, -22.62), (-31, -22.62), 12, 503, 0.1, 0.0)
    homes.verge(k, (22, 26.42), (37, 26.42), 14, 504, 0.2, 0.0)
    pole(k, -1.58, -9.15, 9.0, True, 0.0)
    pole(k, 1.62, 9.55, 8.8, False, 0.0)
    pole(k, 1.75, -22.15, 9.2, True, np.pi / 2)
    pole(k, -20.95, -22.05, 9.0, False, np.pi / 2)
    pole(k, 16.4, -22.05, 9.0, False, np.pi / 2)
    pole(k, 1.95, 22.95, 8.8, True, 0.0)
    pole(k, 27.9, -27.0, 9.0, True, 0.0)
    pole(k, 22.3, 26.75, 8.8, False, 0.0)
    pole(k, -13.6, 22.9, 8.8, False, np.pi / 2)
    pole(k, 14.9, 22.9, 8.8, False, np.pi / 2)
    pole(k, -20.95, 22.85, 8.8, True, np.pi / 2)
    pole(k, 37.4, -22.2, 9.0, False, np.pi / 2)
    P = [(1.75, -22.15, 9.2), (-1.58, -9.15, 9.0), (1.62, 9.55, 8.8), (1.95, 22.95, 8.8)]
    for (x0, y0, h0), (x1, y1, h1) in zip(P, P[1:]):
        for s in (-0.69, 0, 0.69):
            k.wire((x0 + (0 if y0 < -20 else s), y0 + (s if y0 < -20 else 0), h0 - 0.22), (x1 + s, y1, h1 - 0.22), 0.28)
        for s in (-0.5, 0.5):
            k.wire((x0 + (0 if y0 < -20 else s), y0, h0 - 0.92), (x1 + s, y1, h1 - 0.92), 0.33)
        for i, dz in enumerate((3.2, 3.4, 3.65)):
            k.wire((x0 + 0.12, y0, h0 - dz), (x1 + 0.12, y1, h1 - dz), 0.38 + 0.05 * i, (0.013, 0.009, 0.016)[i])
    E = lambda a, b, y0, y1, h0=9.0, h1=9.0: (
        [k.wire((a, y0 + s, h0 - 0.22), (b, y1 + s, h1 - 0.22), 0.36) for s in (-0.69, 0, 0.69)],
        [k.wire((a, y0 + 0.1, h0 - dz), (b, y1 + 0.1, h1 - dz), 0.48, 0.012) for dz in (3.2, 3.5)],
    )
    E(1.75, -20.95, -22.15, -22.05, 9.2)
    E(1.75, 16.4, -22.15, -22.05, 9.2)
    E(16.4, 27.9, -22.05, -27.0)
    E(-20.95, -46, -22.05, -22.0)
    E(1.95, -13.6, 22.95, 22.9, 8.8, 8.8)
    E(-13.6, -20.95, 22.9, 22.85, 8.8, 8.8)
    E(1.95, 14.9, 22.95, 22.9, 8.8, 8.8)
    E(14.9, 22.3, 22.9, 26.75, 8.8, 8.8)
    E(-20.95, -46, 22.85, 22.8, 8.8, 8.8)
    E(27.9, 37.4, -27.0, -22.2)
    for a, b in (
        ((-1.58, -9.15, 5.9), (-2.25, -11.0, 5.0)),
        ((-1.58, -9.1, 5.8), (5.6, -6.0, 3.1)),
        ((1.62, 9.55, 5.8), (2.75, 7.5, 5.2)),
        ((1.62, 9.55, 5.7), (-2.5, 11.5, 5.2)),
        ((-1.58, -9.1, 5.7), (-9.6, -5.5, 3.0)),
        ((1.75, -22, 5.9), (2.4, -20.5, 5.0)),
        ((1.75, -22.1, 5.8), (1.8, -29.4, 5.3)),
        ((-20.95, -22.0, 5.7), (-20.7, -18, 5.1)),
        ((-20.95, 22.8, 5.6), (-20.7, 19, 4.9)),
        ((-13.6, 22.9, 5.6), (-9.8, 20.4, 5.4)),
        ((16.4, -22.05, 5.7), (12, -28.6, 5.2)),
        ((1.95, 22.95, 5.6), (-2.5, 20.2, 5.5)),
        ((27.9, -27, 5.7), (24, -28.4, 5.1)),
    ):
        k.wire(a, b, 0.22, 0.007)


def gaps(k):
    """軒を連ねる店のあいだの細いすき間を、板金でふさぐ（猫が落ちて挟まらないように）。"""
    for x0, x1, L in (
        (market.WX0, market.WX1, ((-15.0, -14.6, 4.3), (-8.3, -8.0, 2.6), (5.1, 5.4, 4.6), (11.3, 11.6, 2.9), (16.4, 16.7, 2.9))),
        (market.EX0, market.EX1, ((-15.2, -14.9, 2.9), (-9.6, -9.3, 2.9), (7.6, 7.9, 2.6))),
    ):
        for y0, y1, h in L:
            k.box('siding_grey', (x0 + 0.06, y0 - 0.01, 0), x1 - x0 - 0.12, y1 - y0 + 0.02, h, tag='metal', dens=20, ch=0.004, along=2)


def build():
    k = Kit(3)
    for f in (
        ground,
        w1,
        w2,
        w3,
        e1,
        e2,
        e3,
        e4,
        north,
        edges,
        gaps,
        homes.south,
        homes.west,
        homes.northwest,
        market.build,
        shrine.build,
        ring.build,
    ):
        f(k)
    return k


if __name__ == '__main__':
    k = build()
    k.pack()
    M = list(k.merged())
    n = sum(len(m[-1]) for m in M)
    print(
        '三角形',
        n,
        '瓦',
        sum(len(t['us']) for t in k.tiles),
        'チャート',
        len(k.charts),
        '縮小',
        round(k.scale, 3),
        '充填',
        round(k.fill, 3),
        '小物',
        len(k.props),
        '当たり',
        sum(len(c[0]) for c in k.col),
    )
    from collections import Counter

    c = Counter()
    for m in M:
        c[(m[0], m[1], m[2])] += len(m[-1])
    for a, b in c.most_common(25):
        print(a, b)
