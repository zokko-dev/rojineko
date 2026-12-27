"""商店街の看板・のれん・のぼり・貼り紙。すべて架空の屋号。1 枚の画像（2048 角）にまとめて描く。
町の側は RECT から位置と実寸を読む。画像は textures.py が draw() で作る。"""

import os
import numpy as np

SIZE = 2048
# 名前: (幅 m, 高さ m, 画素/m, 描き方, 引数...)
I = {
    # 店の正面の看板  board(文字, 地, 字, 書体, 添え書き)
    'cafe': (4.6, 0.70, 210, 'board', '珈琲 茶とら', (58, 36, 24), (236, 214, 170), 'mincho', 'COFFEE・軽食'),
    'yaoya': (5.2, 0.72, 200, 'board', '三毛青果', (236, 226, 196), (24, 92, 44), 'midashi', '野菜 くだもの'),
    'book': (3.6, 0.56, 210, 'board', 'しっぽ書房', (44, 60, 66), (232, 226, 206), 'mincho', '古本 買います'),
    'barber': (4.6, 0.66, 205, 'board', '理容 はちわれ', (228, 232, 230), (28, 52, 98), 'maru', '調髪・顔そり'),
    'hard': (5.0, 0.76, 200, 'board', 'さび鉄金物店', (62, 84, 74), (226, 220, 186), 'midashi', '鍋 釜 刃物 工具'),
    'bread': (4.0, 0.60, 205, 'board', 'パン こむぎ猫', (238, 206, 150), (120, 52, 24), 'maru', '焼きたて'),
    'photo': (4.2, 0.80, 200, 'board', 'ひげ写真館', (30, 30, 34), (222, 206, 160), 'kaku', '記念写真・証明写真'),
    'sweets': (4.4, 0.72, 205, 'board', 'またたび堂', (54, 40, 30), (214, 182, 104), 'kyokasho', '御菓子司'),
    'meat': (4.6, 0.80, 200, 'board', 'ぶち精肉店', (176, 36, 30), (246, 240, 226), 'midashi', '自家製コロッケ'),
    'fish': (5.0, 0.72, 200, 'board', '魚の くつした', (22, 66, 124), (242, 242, 236), 'midashi', '鮮魚・干物'),
    'shoes': (5.0, 0.66, 200, 'board', 'くろ靴店', (206, 196, 170), (52, 34, 26), 'maru', '修理も承ります'),
    'tea': (4.2, 0.62, 205, 'board', 'ひだまり茶舗', (50, 78, 48), (238, 230, 196), 'kyokasho', '煎茶・ほうじ茶'),
    'rice': (5.2, 0.76, 200, 'board', 'みけ米店', (92, 62, 38), (240, 232, 208), 'midashi', '米 味噌 たまご'),
    'arch': (4.9, 0.80, 235, 'board', 'ねこまち通り', (36, 96, 82), (250, 244, 224), 'maru', '商店会'),
    'clinic': (2.4, 0.50, 215, 'board', 'みみずく医院', (240, 240, 234), (36, 60, 72), 'mincho', '内科 小児科'),
    # 縦の袖看板  tate(文字, 地, 字, 書体)
    'v_cafe': (0.42, 1.9, 200, 'tate', '珈琲茶とら', (120, 34, 26), (246, 232, 200), 'mincho'),
    'v_book': (0.40, 1.5, 200, 'tate', '古本', (232, 224, 200), (40, 40, 40), 'mincho'),
    'v_fish': (0.42, 1.7, 200, 'tate', '鮮魚', (24, 72, 136), (246, 246, 240), 'midashi'),
    'v_rice': (0.42, 1.7, 200, 'tate', 'お米', (238, 230, 206), (120, 30, 24), 'midashi'),
    'v_tea': (0.40, 1.6, 200, 'tate', 'お茶', (46, 84, 48), (240, 234, 206), 'kyokasho'),
    'v_photo': (0.46, 2.2, 190, 'tate', '写真館', (28, 28, 32), (226, 208, 150), 'kaku'),
    'v_apart': (0.30, 1.0, 230, 'tate', 'またたび荘', (222, 214, 192), (52, 40, 32), 'mincho'),
    'chimney': (1.1, 5.2, 74, 'tate', '三毛の湯', (196, 190, 178), (40, 40, 42), 'midashi'),
    # のれん  noren(文字, 地, 字, 書体, 垂れの数)
    'n_yu': (1.9, 0.70, 200, 'noren', 'ゆ', (26, 44, 96), (240, 238, 228), 'midashi', 3),
    'n_sweets': (1.9, 0.52, 190, 'noren', '菓子', (96, 58, 34), (240, 230, 206), 'kyokasho', 4),
    'n_fish': (1.9, 0.52, 190, 'noren', '魚', (30, 74, 128), (240, 240, 234), 'midashi', 4),
    'n_tea': (1.7, 0.50, 190, 'noren', '茶', (56, 84, 52), (240, 234, 210), 'kyokasho', 4),
    # のぼり
    'f_sale': (0.45, 1.7, 180, 'tate', '大売出し', (190, 34, 28), (252, 236, 120), 'midashi'),
    'f_ice': (0.45, 0.62, 230, 'ice'),
    'f_veg': (0.45, 1.7, 180, 'tate', '朝採り野菜', (40, 122, 52), (252, 250, 236), 'midashi'),
    # 紙と札
    'p1': (0.36, 0.50, 300, 'paper', '迷い猫\nさがしています', (240, 236, 224), (40, 36, 34)),
    'p2': (0.36, 0.50, 300, 'paper', '秋の\n猫まつり', (236, 196, 96), (120, 30, 26)),
    'p3': (0.42, 0.30, 300, 'paper', '本日定休日', (244, 242, 234), (160, 32, 28)),
    'p4': (0.36, 0.50, 300, 'paper', '町内会\nおしらせ', (226, 236, 230), (30, 56, 70)),
    'p5': (0.36, 0.50, 300, 'paper', '火の用心', (246, 240, 226), (180, 34, 26)),
    'p6': (0.50, 0.36, 280, 'paper', '自転車は\nこちらへ', (244, 232, 120), (34, 34, 34)),
    'y1': (0.24, 0.15, 460, 'paper', '一山\n二百円', (248, 244, 224), (176, 30, 26)),
    'y2': (0.24, 0.15, 460, 'paper', '甘いよ\n三百円', (250, 226, 110), (40, 40, 40)),
    'y3': (0.24, 0.15, 460, 'paper', '特売\n百円', (248, 240, 230), (30, 80, 50)),
    'y4': (0.24, 0.15, 460, 'paper', '産地直送', (240, 246, 236), (30, 60, 120)),
    'gaku': (0.46, 0.66, 260, 'gaku', '三毛神社'),
    'ema': (0.13, 0.09, 700, 'ema'),
    'omikuji': (0.36, 0.22, 300, 'paper', '開運\nおみくじ', (240, 232, 210), (170, 34, 26)),
    'vend1': (1.0, 1.83, 260, 'vend', (188, 32, 28)),
    'vend2': (1.0, 1.83, 260, 'vend', (226, 228, 226)),
    'pole': (0.18, 0.60, 330, 'pole'),
    'chochin': (0.80, 0.32, 260, 'chochin', '祭'),
    'books': (1.6, 0.30, 300, 'books'),
    'cans': (1.6, 0.26, 280, 'cans'),
    'clock': (1.2, 1.2, 120, 'clock'),
    # 魚の横腹と、野菜の葉
    'aji': (0.30, 0.10, 1250, 'sakana', (46, 74, 88), (186, 196, 200), 1),
    'tai': (0.30, 0.10, 1250, 'sakana', (150, 46, 40), (226, 150, 138), 0),
    'leaf': (0.20, 0.20, 900, 'leaf', (92, 128, 58), (196, 210, 150)),
}


def _pack():
    """段詰め。戻り値は {名前: (x, y, w, h)}（画素、左上が原点）。"""
    q = {n: (int(round(v[0] * v[2] * 0.93)), int(round(v[1] * v[2] * 0.93))) for n, v in I.items()}
    at = {}
    x = y = row = 4
    for n in sorted(q, key=lambda n: (-q[n][1], -q[n][0])):
        w, h = q[n]
        if x + w + 4 > SIZE:
            x = 4
            y += row + 6
            row = 0
        at[n] = (x, y, w, h)
        x += w + 6
        row = max(row, h)
    assert y + row <= SIZE, ('看板の画像が足りない', y + row)
    return at


AT = _pack()


def rect(n):
    """(u0, v0, u1, v1)。v は上向き。端の画素を避けて少し内側。"""
    x, y, w, h = AT[n]
    return (x + 0.75) / SIZE, 1 - (y + h - 0.75) / SIZE, (x + w - 0.75) / SIZE, 1 - (y + 0.75) / SIZE


def size(n):
    return I[n][0], I[n][1]


# 看板ごとの書体。どれも Google Fonts の OFL の書体で、fetch_assets.py が assets/fonts/ に置く
FONTS = dict(
    mincho='ShipporiMinchoB1-Bold',
    kaku='ZenKakuGothicNew-Black',
    maru='ZenMaruGothic-Bold',
    midashi='DelaGothicOne-Regular',
    kyokasho='KleeOne-SemiBold',
)


def _font(name, px):
    from PIL import ImageFont

    return ImageFont.truetype(f'{os.path.dirname(os.path.abspath(__file__))}/../assets/fonts/{FONTS[name]}.ttf', px)


def draw():
    """色（sRGB 0〜1）と粗さを返す。"""
    from PIL import Image, ImageDraw, ImageFilter

    g = np.random.default_rng(3)
    out = Image.new('RGB', (SIZE, SIZE), (90, 86, 80))
    rough = np.full((SIZE, SIZE), 0.55, np.float32)

    def center(d, box, s, f, fill, **k):
        b = d.textbbox((0, 0), s, font=f, **k)
        d.text(((box[0] + box[2] - b[0] - b[2]) / 2, (box[1] + box[3] - b[1] - b[3]) / 2), s, font=f, fill=fill, **k)

    def fit(d, s, name, w, h):
        px = int(h)
        f = _font(name, px)
        b = d.textbbox((0, 0), s, font=f)
        if b[2] - b[0] > w:
            px = max(int(px * w / (b[2] - b[0])), 6)
            f = _font(name, px)
        return f

    for n, v in I.items():
        x, y, w, h = AT[n]
        kind, a = v[3], v[4:]
        im = Image.new('RGB', (w, h), a[1] if kind in ('board', 'tate', 'noren', 'paper') else (230, 226, 214))
        d = ImageDraw.Draw(im)
        r = 0.5
        if kind == 'board':
            s, _, c, f, sub = a
            lw = int(w * 0.70)
            d.rectangle((3, 3, w - 4, h - 4), outline=c, width=max(h // 50, 1))
            center(d, (int(w * 0.02), 0, lw, h), s, fit(d, s, f, lw * 0.88, h * 0.66), c)
            center(d, (lw, int(h * 0.1), w - int(w * 0.02), h), sub, fit(d, sub, 'maru', (w - lw) * 0.86, h * 0.27), c)
        elif kind == 'tate':
            s, _, c, f = a
            m = len(s)
            ch = (h * 0.92) / m
            q = int(min(w * 0.78, ch * 0.92))
            F = _font(f, q)
            for i, t in enumerate(s):
                b = (0, h * 0.04 + ch * i, w, h * 0.04 + ch * (i + 1))
                if t == 'ー':
                    t = '｜'
                center(d, b, t, F, c)
            if n != 'chimney':
                d.rectangle((2, 2, w - 3, h - 3), outline=c, width=2)
            r = 0.8 if n[:2] == 'f_' else 0.5
        elif kind == 'noren':
            s, c0, c, f, m = a
            r = 0.9
            F = fit(d, s, f, w * 0.5, h * 0.72)
            center(d, (0, int(h * 0.1), w, h), s, F, c)
            [d.rectangle((w * i / m - 1.5, h * 0.24, w * i / m + 1.5, h), fill=tuple(int(q * 0.25) for q in c0)) for i in range(1, m)]
            if n == 'n_yu':
                d.line([(0, h * 0.05), (w, h * 0.05)], fill=c, width=2)
        elif kind == 'paper':
            s, c0, c = a
            L = s.split('\n')
            r = 0.85
            m = len(L)
            for i, t in enumerate(L):
                q = (w * 0.06, h * (0.10 + 0.8 * i / m), w * 0.94, h * (0.10 + 0.8 * (i + 1) / m))
                center(d, q, t, fit(d, t, 'midashi' if h > w or w < 130 else 'maru', w * 0.84, h * 0.72 / m), c)
            if h > w:
                for i in range(4):
                    d.line(
                        [(w * 0.12, h * (0.92 - i * 0.02)), (w * (0.5 + 0.4 * g.random()), h * (0.92 - i * 0.02))],
                        fill=tuple(int(q * 0.6 + 60) for q in c),
                        width=1,
                    )
        elif kind == 'ice':
            d.rectangle((0, 0, w, h), fill=(236, 242, 246))
            [d.ellipse((w * (0.05 + 0.2 * i), h * 0.78, w * (0.35 + 0.2 * i), h * 1.1), outline=(40, 90, 170), width=4) for i in range(4)]
            center(d, (0, 0, w, h * 0.8), '氷', _font('midashi', int(h * 0.62)), (196, 30, 34))
            r = 0.85
        elif kind == 'gaku':
            d.rectangle((0, 0, w, h), fill=(38, 28, 22))
            d.rectangle((w * 0.1, h * 0.08, w * 0.9, h * 0.92), fill=(24, 52, 48))
            ch = h * 0.8 / 4
            [
                center(d, (0, h * 0.1 + ch * i, w, h * 0.1 + ch * (i + 1)), t, _font('mincho', int(ch * 0.9)), (214, 176, 84))
                for i, t in enumerate(a[0])
            ]
        elif kind == 'ema':
            d.rectangle((0, 0, w, h), fill=(206, 172, 120))
            d.ellipse((w * 0.10, h * 0.30, w * 0.42, h * 0.85), fill=(60, 48, 42))
            d.polygon([(w * 0.12, h * 0.45), (w * 0.15, h * 0.15), (w * 0.25, h * 0.34)], fill=(60, 48, 42))
            d.polygon([(w * 0.40, h * 0.45), (w * 0.37, h * 0.15), (w * 0.28, h * 0.34)], fill=(60, 48, 42))
            [
                d.line([(w * (0.55 + 0.1 * i), h * 0.2), (w * (0.55 + 0.1 * i), h * (0.6 + 0.25 * g.random()))], fill=(50, 40, 36), width=2)
                for i in range(4)
            ]
        elif kind == 'vend':
            c = a[0]
            d.rectangle((0, 0, w, h), fill=c)
            d.rectangle((w * 0.06, h * 0.05, w * 0.94, h * 0.56), fill=(214, 222, 226))
            P = [(180, 40, 36), (36, 88, 150), (230, 186, 60), (60, 120, 66), (236, 234, 224), (96, 56, 36), (222, 120, 40)]
            r = 0.28
            for j in range(3):
                yy = h * (0.075 + 0.16 * j)
                d.rectangle((w * 0.06, yy + h * 0.135, w * 0.94, yy + h * 0.150), fill=(150, 154, 156))
                for i in range(9):
                    cc = P[g.integers(7)]
                    xx = w * (0.085 + 0.095 * i)
                    tall = 0.115 if g.random() < 0.5 else 0.09
                    d.rounded_rectangle((xx, yy + h * (0.132 - tall), xx + w * 0.07, yy + h * 0.132), 3, fill=cc)
                    d.rectangle(
                        (xx, yy + h * (0.10 - tall / 3), xx + w * 0.07, yy + h * (0.112 - tall / 3)),
                        fill=tuple(min(255, q + 70) for q in cc),
                    )
                    d.line([(xx + 2, yy + h * (0.135 - tall)), (xx + 2, yy + h * 0.13)], fill=(250, 250, 250))
                    d.rectangle(
                        (xx + w * 0.01, yy + h * 0.138, xx + w * 0.06, yy + h * 0.147),
                        fill=(40, 150, 90) if g.random() < 0.8 else (170, 40, 40),
                    )
            d.rectangle((w * 0.70, h * 0.60, w * 0.90, h * 0.72), fill=(60, 62, 66))
            d.rectangle((w * 0.74, h * 0.62, w * 0.86, h * 0.64), fill=(150, 200, 160))
            d.rectangle((w * 0.14, h * 0.80, w * 0.72, h * 0.90), fill=(28, 28, 30))
            d.rectangle((w * 0.16, h * 0.81, w * 0.70, h * 0.84), fill=(70, 72, 76))
            center(
                d,
                (w * 0.08, h * 0.60, w * 0.64, h * 0.72),
                'つめたい',
                fit(d, 'つめたい', 'maru', w * 0.5, h * 0.06),
                (250, 250, 250) if c[1] < 100 else (30, 70, 140),
            )
        elif kind == 'pole':
            for yy in range(h):
                for xx in range(w):
                    t = ((yy + xx * 1.1) / h * 5) % 1
                    im.putpixel(
                        (xx, yy),
                        (196, 30, 34) if t < 0.25 else (236, 236, 232) if t < 0.5 else (30, 60, 140) if t < 0.75 else (236, 236, 232),
                    )
            r = 0.15
        elif kind == 'chochin':
            d.rectangle((0, 0, w, h), fill=(238, 226, 200))
            [center(d, (w * i / 2, 0, w * (i + 1) / 2, h), a[0], _font('midashi', int(h * 0.55)), (170, 28, 24)) for i in range(2)]
            [d.line([(0, h * j / 12), (w, h * j / 12)], fill=(206, 190, 160)) for j in range(13)]
            d.rectangle((0, 0, w, h * 0.07), fill=(30, 26, 24))
            d.rectangle((0, h * 0.93, w, h), fill=(30, 26, 24))
            r = 0.8
        elif kind == 'books':
            xx = 0
            while xx < w:
                t = int(g.integers(5, 14))
                c = [
                    (120, 40, 34),
                    (40, 60, 90),
                    (190, 170, 130),
                    (60, 80, 56),
                    (210, 200, 180),
                    (90, 66, 50),
                    (170, 120, 60),
                    (50, 48, 52),
                ][g.integers(8)]
                hh = h * g.uniform(0.03, 0.22)
                d.rectangle((0 + xx, 0, xx + t, h), fill=(26, 22, 20))
                d.rectangle((xx, hh, xx + t - 1, h), fill=c)
                d.rectangle((xx + 1, hh + h * 0.1, xx + t - 2, hh + h * 0.4), fill=tuple(min(255, q + 60) for q in c))
                xx += t
            r = 0.7
        elif kind == 'cans':
            d.rectangle((0, 0, w, h), fill=(30, 26, 24))
            for i in range(20):
                c = [(180, 50, 40), (206, 176, 90), (60, 96, 130), (220, 214, 200), (80, 110, 70), (120, 76, 50)][g.integers(6)]
                hh = h * g.uniform(0.2, 0.45)
                d.rectangle((w * i / 20 + 1, hh, w * (i + 1) / 20 - 2, h), fill=c)
                d.rectangle((w * i / 20 + 1, hh + h * 0.16, w * (i + 1) / 20 - 2, hh + h * 0.38), fill=(236, 230, 214))
            r = 0.45
        elif kind == 'clock':
            d.rectangle((0, 0, w, h), fill=(196, 192, 182))
            d.ellipse((w * 0.04, h * 0.04, w * 0.96, h * 0.96), fill=(240, 238, 230), outline=(40, 40, 42), width=4)
            [
                d.line(
                    [
                        (w / 2 + np.sin(t) * w * 0.36, h / 2 - np.cos(t) * h * 0.36),
                        (w / 2 + np.sin(t) * w * 0.42, h / 2 - np.cos(t) * h * 0.42),
                    ],
                    fill=(30, 30, 30),
                    width=3,
                )
                for t in np.linspace(0, 2 * np.pi, 12, endpoint=False)
            ]
            d.line([(w / 2, h / 2), (w * 0.36, h * 0.32)], fill=(20, 20, 20), width=5)
            d.line([(w / 2, h / 2), (w * 0.60, h * 0.16)], fill=(20, 20, 20), width=4)
        elif kind == 'sakana':
            top, low, stripe = a
            yy, xx = np.mgrid[0:h, 0:w]
            v, u = yy / h, xx / w
            t = np.clip((v - 0.18) / 0.42, 0, 1)[..., None]
            t = t * t * (3 - 2 * t)
            A = np.array(top) * (1 - t) + np.array(low) * t
            b = np.clip((v - 0.62) / 0.25, 0, 1)[..., None]
            A = A * (1 - b) + np.array((238, 236, 230)) * b
            sc = 0.5 + 0.5 * np.sin(u * w * 0.9) * np.sin(v * h * 0.9 + (np.floor(u * w * 0.143) % 2) * 3.1)
            A = A * (1 - 0.13 * sc[..., None] * (u > 0.24)[..., None])
            if stripe:
                A = A * (
                    1 - 0.42 * (np.clip(np.sin(u * 62 + np.sin(v * 21) * 1.3), 0, 1) * np.clip(1 - v / 0.46, 0, 1) * (u > 0.22))[..., None]
                )
            A = A * (1 - 0.35 * (np.abs(v - 0.47 + 0.06 * np.sin(u * 3)) < 0.012)[..., None] * (u > 0.25)[..., None])
            A = np.where((u > 0.84)[..., None], A * (0.62 + 0.2 * np.sin(v * 70))[..., None], A)
            im = Image.fromarray(np.clip(A, 0, 255).astype(np.uint8))
            d = ImageDraw.Draw(im)
            d.arc((w * 0.13, h * 0.06, w * 0.25, h * 0.94), -78, 78, fill=tuple(int(c * 0.55) for c in top), width=3)
            e = h * 0.115
            cx, cy = w * 0.085, h * 0.38
            d.ellipse((cx - e, cy - e, cx + e, cy + e), fill=(214, 206, 170))
            d.ellipse((cx - e * 0.62, cy - e * 0.62, cx + e * 0.62, cy + e * 0.62), fill=(14, 14, 16))
            d.ellipse((cx - e * 0.4, cy - e * 0.45, cx - e * 0.05, cy - e * 0.1), fill=(235, 240, 245))
            d.line([(0, h * 0.56), (w * 0.05, h * 0.60)], fill=(60, 44, 40), width=3)
            d.polygon([(w * 0.27, h * 0.5), (w * 0.38, h * 0.56), (w * 0.27, h * 0.64)], fill=tuple(int(c * 0.8) for c in low))
            r = 0.22
        elif kind == 'leaf':
            c0, c1 = a
            yy, xx = np.mgrid[0:h, 0:w]
            v, u = 1 - yy / h, xx / w * 2 - 1
            g0 = np.clip(1.15 - v * 1.1, 0, 1)[..., None]
            A = np.array(c0) * (1 - g0) + np.array(c1) * g0
            vein = np.exp(-((u / (0.055 * (1.15 - v) + 0.008)) ** 2))
            for k_ in range(9):
                b0 = 0.04 + k_ * 0.105
                L = np.abs(u)
                y0 = b0 + L * (0.75 - 0.035 * k_) - 0.16 * L * L
                vein = np.maximum(vein, 0.8 * np.exp(-(((v - y0) / (0.011 * (1.2 - L) + 0.004)) ** 2)) * (L < 1.02))
            tn = np.sin(xx * 0.31 + np.sin(yy * 0.23) * 2) * np.sin(yy * 0.37 + np.sin(xx * 0.19) * 2)
            A = A * (1 + 0.07 * tn)[..., None]
            A = A * (1 - 0.75 * vein[..., None]) + np.array((214, 224, 178)) * 0.75 * vein[..., None]
            im = Image.fromarray(np.clip(A, 0, 255).astype(np.uint8))
            r = 0.5
        q = np.asarray(im, np.float32) / 255  # 日焼け・雨だれ・細かいむら
        yy, xx = np.mgrid[0:h, 0:w]
        b = np.asarray(Image.fromarray(g.random((max(h // 24, 2), max(w // 24, 2))).astype(np.float32)).resize((w, h), Image.BICUBIC))
        st = np.asarray(Image.fromarray(g.random((2, max(w // 5, 2))).astype(np.float32)).resize((w, h), Image.BICUBIC))
        fade = 0.06 if kind in ('vend', 'chochin', 'pole', 'sakana', 'leaf') else 0.13
        q = q * (1 - fade + fade * 1.6 * (b[..., None] - 0.2)) + (q.mean() - q) * 0.04
        q *= 1 - 0.22 * np.clip(st - 0.62, 0, 1)[..., None] * (1 if kind in ('board', 'tate') else 0.3)
        q *= (
            1
            - (0 if kind in ('sakana', 'leaf') else 0.10)
            * np.exp(-np.minimum(np.minimum(xx, w - 1 - xx), np.minimum(yy, h - 1 - yy)) / 5.0)
        )[..., None]
        out.paste(Image.fromarray((np.clip(q, 0, 1) * 255 + 0.5).astype(np.uint8)), (x, y))
        rough[y : y + h, x : x + w] = r + 0.15 * (b - 0.5)
    return np.asarray(out, np.float32) / 255, np.clip(rough, 0.05, 1)


if __name__ == '__main__':
    from PIL import Image

    c, r = draw()
    Image.fromarray((c * 255).astype(np.uint8)).save(__import__('sys').argv[1])
