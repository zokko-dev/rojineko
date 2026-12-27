"""猫選びの顔写真を、背景を抜いて public/ui/cats/<id>.webp に書き出す。 python3 pipeline/faces.py [写真の置き場]
写真はどれも輪郭がそろっているので、いちばん背景と差がある黒猫から切り抜きの型を作り、全部に使う。"""

import sys
import numpy as np
from PIL import Image
from scipy import ndimage as nd

S = sys.argv[1] if len(sys.argv) > 1 else 'assets/neko-sheet'
SRC = dict(
    kijishiro=f'{S}/face/face_front.png',
    **{
        i: f'{S}/coat/{d}/face_front.png'
        for i, d in dict(
            chatora='chatora',
            sabashiro='sabashiro',
            mike='mike',
            sabi='sabi',
            kuro='kuro',
            shiro='shiro',
            hachiware='hachiware',
            haiiro='hai',
            point='point',
        ).items()
    },
)
rd = lambda p: np.asarray(Image.open(p).convert('RGB').resize((1254, 1254), Image.LANCZOS), float) / 255


def matte(g, lo, hi):
    bg = np.median(g[:40])
    m = np.clip((np.abs(g - bg) - lo) / (hi - lo), 0, 1)
    lab, n = nd.label(m > 0.5)
    k = lab == 1 + np.argmax(nd.sum(m > 0.5, lab, range(1, n + 1)))
    core = nd.binary_fill_holes(nd.binary_closing(k, iterations=3))
    near = nd.binary_dilation(core, iterations=26)
    return np.where(nd.binary_erosion(core, iterations=3), 1, m * near)  # ひげと毛先は薄いまま残す


M = matte(rd(SRC['kuro']).mean(2), 0.05, 0.30)
H = np.arange(1254)[:, None]
fade = np.clip((990 - H) / 150, 0, 1)  # 首の下は、すっと消す


def save(i, a, m):
    bg = np.median(a[:40].reshape(-1, 3), 0)
    al = np.clip(m, 1e-3, 1)[..., None]
    c = np.clip((a - bg * (1 - al)) / al, 0, 1)
    c = np.where(al > 0.15, c, a)
    im = Image.fromarray((np.dstack([c, m * fade]) * 255).round().astype(np.uint8), 'RGBA')
    im.crop((150, 40, 1104, 994)).resize((192, 192), Image.LANCZOS).save(f'public/ui/cats/{i}.webp', quality=88)


for i, p in SRC.items():
    save(i, rd(p), M)
# 長毛は輪郭が違ううえ、明るさが背景と近い。背景は青み、毛は赤みを帯びるので、色味の差で抜く
a = rd(f'{S}/coat/choumou/face_front.png')
save('choumou', a, np.maximum(M, matte(a[..., 0] - a[..., 2], 0.025, 0.075)))
