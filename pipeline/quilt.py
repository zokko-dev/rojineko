"""写真の一部だけを配り、起動時に大きな 1 枚を作るための、配る所と写し方を決める。使う側は src/render/quilt.ts と quilt.wgsl。
  uv run --with numpy --with scipy --with 'pillow>=13' --with PyMaxflow pipeline/quilt.py [材質 ...]   （省くと PLANS の全部。1 つに 5〜12 分）
  -> public/tex/{材質}_{y,k,a,n,v,m,l}.avif、{材質}_w.gz と src/render/quilts.json。確かめ用に、作った 1 枚を build/quilt/ にも置く

作る物は 3 つ。
  粗い絵   … 元の写真を小さく縮めた物（_l）。大きなむら・しみ・色の移り変わりは、すべてここから出る
  細かい絵 … 写真から粗い絵を引いた残り。写真と同じ大きさのまま、使わない所を平らに埋めて軽くする
  地図     … 出来上がりの 2 画素四方ごとの、「細かい絵のどこを写すか」（_w。ずらす量の番号が並ぶ。表は quilts.json）
配るのは、手本の窓（どこにでもある粒の並び）と、目立つ物・石・似た所のない物・つなぎ目が目立つ所。配る所は、出来上がりでも
元と同じ場所に出る。残りは写して作る。写し方は 2 通りある。
  同じ所   … 元の写真そのものが、継ぎ足して広げた物なので、まったく同じ物が 2 度出ている所が、1〜4 割ある。片方だけを配れば、
             もう片方は、写しても元の写真と変わらない（twins）
  似た所   … どこにでもある粒の並びは、窓の中の似た所から写す。境目は、模様の切れ目に沿う（グラフカットで、段差の和をいちばん小さくする）。
             目を引く物は写さず、石は途中で切らず、同じ所はすぐ近くに 2 度使わない
粗さ・凹凸・陰は、先に届く絵からまわりの画素の重み付きの和で当て、当たらなかった残りだけを配る。"""

import gzip
import json
import os
import sys
from concurrent.futures import ProcessPoolExecutor
from typing import NamedTuple

import maxflow
import numpy as np
import scipy.fft as sf
from PIL import Image
from scipy.ndimage import binary_fill_holes, binary_opening, gaussian_filter, grey_opening, label, maximum_filter, spline_filter

from avif import GENTLE
from avif import write as write_avif
from export import HERO

R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
N = 1024  # 地図の一辺
CELL = 8  # 似た所を探す升の一辺（ここから下の長さは、どれも地図の画素で測る）

# limits.json に線のない新しい材質で許す誤差（avif.py の write の keep と least）
LEAST = dict(y=(0.32, 1.5), k=(0.32, 0.5), a=(0.4, 0.8), n=(0.25, 0.8), v=(0.25, 0.8), m=(0.45, 1.0), l=(0, 5.0))


# 材質ごとの指定
#   coarse  … 粗い絵の 1 画素が、色の絵の何画素ぶんか。0 なら平均の色だけにする。草のように、色の違う物が混じった模様では、
#             粗い絵の色を足し直すと、枯れ葉が赤紫になる。その代わり、色も似た所から写すので、色の移り変わりは残る
#   windows … 手本の窓の数。side はその一辺
#   keep    … 窓に似た所のない順に、元の写真のまま残す割合
#   share   … 配る所の広さの目安（窓を含む）。似方の悪い所とつなぎ目の目立つ所から、この広さになるまで元の写真に戻す
#   tint    … 色みの絵を、色の絵の何分の 1 の大きさで配るか
#   hues    … 粒ごとの色の違いを、何倍の強さで配るか。土と砂利では、GPU の形式（BC7）に変えるときに弱まる分を、先に足しておく
#   scale   … 似方を比べるときにならす幅と、境目の長さの重み。大きいほど、一つ一つの粒の並びでなくあたりの調子で選び、広いまとまりで写す
#   spacing … 同じ所を 2 度使うときに、離す距離
#   vivid   … 小さくても色や明るさの外れた物（白い小枝など）を、写す元から外す割合。0 なら大きな物だけを外す
#   stones  … まわりより、これだけ高い所を石とみなし、途中で切らない（凹凸から求めた高さ）。0 なら石を探さない
#   heaps   … 模様の強いまとまり（小枝や落ち葉のたまり）を、元の写真のまま残す割合
#   vines   … 細長く盛り上がった物（草の中の小枝やつる）を、途中で切らずに残す割合
#   cracks  … 途切れさせない線
#   spots   … 元の場所だけに置く物の、まん中と半径（写真の画素）。自動では見落とす、目を引く物
class Plan(NamedTuple):
    coarse: int
    windows: int
    side: int
    keep: float
    share: float
    scale: float = 6
    tint: int = 2
    hues: float = 1
    spacing: int = 80
    vivid: float = 0
    stones: float = 0
    heaps: float = 0
    vines: float = 0
    cracks: tuple = ()
    spots: tuple = ()


# アスファルトのひびの通り道（写真の画素）。曲がり角だけを書き、間は暗い所をたどって求める（trace）。最後の数は、残す幅。
# 自動で探すと、薄くなった所で途切れるため
CRACKS = [
    ([(249, 0), (284, 170), (254, 403), (238, 551), (244, 657), (217, 784), (217, 933), (238, 1060), (228, 1155), (223, 1272)], 24),
    ([(223, 1272), (254, 1367), (249, 1484), (254, 1654), (260, 1887), (307, 1972), (302, 2047)], 24),
    ([(258, 1890), (249, 2047)], 6),
    ([(1309, 164), (1295, 276), (1295, 392), (1279, 509), (1275, 636), (1295, 774), (1295, 933), (1283, 1039), (1258, 1177)], 4),
    ([(1258, 1177), (1261, 1304), (1277, 1367), (1352, 1452)], 4),
    ([(1495, 0), (1558, 85), (1548, 117), (1564, 212), (1564, 350), (1622, 419)], 6),
    ([(1463, 164), (1495, 254), (1532, 318), (1542, 413)], 4),
    ([(1489, 557), (1542, 652), (1544, 705)], 5),
    ([(1484, 1023), (1532, 1124), (1534, 1208), (1590, 1304), (1638, 1389), (1640, 1430)], 6),
    ([(1426, 1378), (1452, 1463), (1484, 1537), (1482, 1590), (1484, 1685), (1495, 1802), (1542, 1945)], 4),
    ([(1585, 1484), (1617, 1590), (1601, 1696), (1622, 1760), (1685, 1834)], 6),
    ([(1065, 1728), (1097, 1802), (1145, 1919), (1198, 2047)], 6),
    ([(1468, 1898), (1473, 1972), (1500, 2047)], 4),
    ([(991, 0), (1018, 64), (1025, 119)], 4),
]

# 土の、枝分かれした小枝。1 度見ると覚える形なので、よそへ写さない
TWIGS = ((597, 85, 40), (728, 178, 18))

# ここにない材質は、写真を丸ごと配る
PLANS = dict(
    soil=Plan(64, 5, 224, 0.1, 0.58, spacing=256, vivid=0.02, hues=1.2, stones=1.5, spots=TWIGS),
    grass=Plan(0, 3, 256, 0.05, 0.29, scale=14, spacing=190, vivid=0.02, vines=0.035, spots=((284, 1932, 28),)),
    gravel=Plan(64, 3, 256, 0.03, 0.26, scale=16, tint=1, spacing=140, vivid=0.02, hues=1.25),
    asphalt=Plan(32, 1, 256, 0.01, 0.15, scale=10, tint=1, cracks=CRACKS),
    concrete_dirty=Plan(32, 2, 192, 0.05, 0.29, tint=1, spacing=110, vivid=0.02, heaps=0.14),
    mortar_white=Plan(32, 2, 192, 0.05, 0.17, scale=8, tint=1),
)


# ------------------------------------------------------------ 粗い絵
def coarse(a, n):
    """n 画素四方に縮めた絵。なめらかな曲線（3 次の B スプライン）で伸ばすと、元の大きなむらに戻る値にしておく。"""
    h, w, c = a.shape
    m = a.reshape(n, h // n, n, w // n, c).mean((1, 3))
    return np.dstack([spline_filter(m[..., i], 3, mode='grid-wrap') for i in range(c)])


def backdrop(a, size, every):
    """材質の粗い絵。size は色の絵の一辺、every は Plan の coarse。"""
    return coarse(a, size // every) if every else np.tile(a.mean((0, 1)), (4, 4, 1))


def spread(m, size):
    """粗い絵を size 画素四方へ伸ばす。"""
    n = m.shape[0]
    t = (np.arange(size) + 0.5) * n / size - 0.5
    i = np.floor(t).astype(int)
    f = t - i
    W = np.stack([(1 - f) ** 3, 3 * f**3 - 6 * f**2 + 4, -3 * f**3 + 3 * f**2 + 3 * f + 1, f**3], 1) / 6
    K = np.stack([(i + k - 1) % n for k in range(4)], 1)
    a = np.einsum('ij,ijxc->ixc', W, m[K])
    return np.einsum('xj,yxjc->yxc', W, a[:, K])


# 色を、明るさ 1 つと色み 2 つに分ける式。別々の灰色の絵にすると、圧縮しても色みがずれない
SPLIT = np.array([[0.25, 0.5, 0.25], [1, 0, -1], [-0.5, 1, -0.5]])
tinted = lambda a: np.dstack([a[..., :3] @ SPLIT.T, a[..., 3:]]).astype(np.float32)


# ------------------------------------------------------------ 写真を読む
def load(name):
    """色と粗さ（4 成分）と、凹凸と陰（3 成分）。凹凸は、目の前で見る材質のほかは 1024 画素に縮める（export.py と同じ）。"""
    c = np.asarray(Image.open(f'{R}/build/tex/{name}_c.png'))
    n = Image.open(f'{R}/build/tex/{name}_n.png')
    if name not in HERO and n.width > 1024:
        n = n.resize((1024, 1024), Image.LANCZOS)
    c = c if c.shape[2] > 3 else np.dstack([c, np.full(c.shape[:2], 255, np.uint8)])
    return c.astype(np.float32), np.asarray(n, np.float32)[..., :3]


def streaks(a, length, width, dark=False):
    """細長い筋の目立ち方。向きを変えた細い線でならし、いちばん強く出た向きの値を、全体のばらつきで割る。dark なら暗い筋だけを見る。"""
    N, r = a.shape[0], int(length * 2)
    y, x = np.mgrid[-r : r + 1, -r : r + 1]
    best = np.zeros_like(a)
    fa = np.fft.rfft2(a)
    for k in range(12):
        t = np.pi * k / 12
        along, across = x * np.cos(t) + y * np.sin(t), y * np.cos(t) - x * np.sin(t)
        # 線の上の平均から、両わきの平均を引く
        near, wide = (np.exp(-((across / w) ** 2) - (along / length) ** 2) for w in (width, width * 3.4))
        kernel = np.zeros((N, N), np.float32)
        kernel[(y % N), (x % N)] = near / near.sum() - wide / wide.sum()
        got = np.fft.irfft2(fa * np.fft.rfft2(kernel), a.shape)
        best = np.maximum(best, (-got if dark else np.abs(got)) / got.std())
    return best.astype(np.float32)


def trace(a, corners, half):
    """線の通り道の画素。a は 1 画素ごとの暗さ。曲がり角の間を、1 行に 2 画素まで横へ動きながら、いちばん暗い所を通って結ぶ。half は残す幅の半分。"""
    out = np.zeros(a.shape, bool)
    for (x0, y0), (x1, y1) in zip(corners, corners[1:]):
        cost = np.full(a.shape[1], np.inf)
        cost[x0] = 0
        back = []
        for y in range(y0 + 1, y1 + 1):
            near = np.stack([np.roll(cost, d) for d in (-2, -1, 0, 1, 2)])
            back.append(near.argmin(0))
            cost = near.min(0) - a[y]
        x = x1
        for y in range(y1, y0, -1):
            out[y, max(0, x - half) : x + half + 1] = True
            x = x - (int(back[y - y0 - 1][x]) - 2)
    return out


# ------------------------------------------------------------ 並べ方を決める
norm = lambda v: np.sqrt(np.einsum('...i,...i->...', v, v))
enlarge = lambda a, k: a.repeat(k, 0).repeat(k, 1) if k > 1 else a


def blur(a, r):
    return gaussian_filter(a, (r, r, 0) if a.ndim == 3 else r, mode='wrap')


def shrink(a, k):
    n = a.shape[0] // k
    return a.reshape(n, k, n, k, *a.shape[2:]).mean((1, 3)) if k > 1 else a


def grow(mask, r):
    """印の付いた所を、まわりへ r 画素だけ広げる。端では反対側へ回る。"""
    return maximum_filter(mask, 2 * r + 1, mode='wrap')


def square(x, y, side):
    """左上が (x, y) の正方形の画素。端では反対側へ回る。"""
    return np.ix_((y + np.arange(side)) % N, (x + np.arange(side)) % N)


def lumps(mask, least):
    """つながったまとまりのうち、least 画素以上の物だけを残す。端では反対側へ回る。"""
    names, _ = label(np.pad(mask, 64, mode='wrap'))
    return (np.bincount(names.ravel()) >= least)[names[64:-64, 64:-64]] & mask


def disk(r):
    y, x = np.mgrid[-r : r + 1, -r : r + 1]
    return x * x + y * y <= r * r + r


def opened(mask, r):
    """半径 r の円が入らない細い所を除く。"""
    return binary_opening(np.pad(mask, 16, mode='wrap'), disk(r))[16:-16, 16:-16]


def raised(bumps, reach=60):
    """まわりの地面からの高さ。面の傾き（縦は上向きが正）をつなぎ合わせて高さに戻し、幅が reach の 2 倍より広い起伏を引く。石の形が、そのまま浮かび上がる。"""
    w = 2 * np.pi * np.fft.fftfreq(N)
    slope = np.fft.fft2(bumps[..., :2] - bumps[..., :2].mean((0, 1)), axes=(0, 1)) / 127
    far = w**2 + w[:, None] ** 2
    far[0, 0] = 1
    high = np.pad(np.fft.ifft2(1j * (w * slope[..., 0] - w[:, None] * slope[..., 1]) / far).real, 128, mode='wrap')
    ground = gaussian_filter(grey_opening(shrink(high, 2), footprint=disk(reach // 2)), reach / 12)
    return (high - enlarge(ground, 2))[128:-128, 128:-128].astype(np.float32)


def rocks(high, bumps, light):
    """石の中。地面から出ている所（high は、石とみなす高さを 1 とした高さ）と、低くても、なめらかで明るい所。"""
    slope = bumps[..., :2]
    rough = sum(blur(v / v.mean(), 1.6) for v in (np.hypot(*np.gradient(light)), norm(slope - blur(slope, 2))))
    flat = (rough < np.quantile(rough, 0.16)) & (blur(light, 3) > blur(light, 20))
    return lumps(opened(high > 1, 2) | opened(flat, 2), 100)


def twins(a):
    """写真の中で、まったく同じ物が 2 度出ている所。戻り値は、ずれ (x, y) と、「そこだけずらした所と同じ画素」の組。a は細かい模様（成分ごと）。"""
    a = a - blur(a, 8)
    half = shrink(a, 2)
    m, b = N // 2, 16
    waves, power = sf.rfft2(half.transpose(2, 0, 1)), sf.rfft2((half**2).sum(-1))
    size = lambda y, x: np.ix_(y + np.arange(b), x + np.arange(b))

    def alike(y, x):
        """b 画素四方の升と、ずらした写真の、正規化した相関。ずらす量ごと。"""
        part, box = np.zeros((a.shape[2], m, m), np.float32), np.zeros((m, m), np.float32)
        part[:, :b, :b], box[:b, :b] = half[size(y, x)].transpose(2, 0, 1), 1
        cross = sf.irfft2((np.conj(sf.rfft2(part)) * waves).sum(0), (m, m))
        return cross / np.sqrt(np.maximum(sf.irfft2(np.conj(sf.rfft2(box)) * power, (m, m)), 1e-3) * (part**2).sum())

    found = set()
    for y in range(0, m, b):
        for x in range(0, m, b):
            got = alike(y, x)
            got[np.ix_((y + np.arange(-20, 21)) % m, (x + np.arange(-20, 21)) % m)] = 0
            j, i = np.unravel_index(got.argmax(), got.shape)
            if got[j, i] < 0.55:
                continue
            # 半分の細かさで見つけたずれを、地図の 1 画素まで詰める
            here = a[size(2 * y, 2 * x)]
            near = [(2 * (i - x) + u, 2 * (j - y) + v) for u in (-1, 0, 1) for v in (-1, 0, 1)]
            there = lambda s: a[np.ix_((2 * y + s[1] + np.arange(b)) % N, (2 * x + s[0] + np.arange(b)) % N)]
            sx, sy = min(near, key=lambda s: ((here - there(s)) ** 2).sum())
            found |= {(sx % N, sy % N), (-sx % N, -sy % N)}
    strength, out = blur((a**2).sum(-1), 3), []
    for x, y in sorted(found):
        moved = lambda v: np.roll(v, (-y, -x), (0, 1))
        off = blur(((a - moved(a)) ** 2).sum(-1), 2.5) / ((strength + moved(strength)) / 2 + 0.15 * strength.mean())
        same = opened(off < 0.35, 5)
        if same.sum() >= 150:
            out.append(((x, y), same))
    return out


class Sewer:
    """出来上がりの画素 (x, y) に、写真の (sx, sy) を写す。はじめは写真のままにしておき、小さな範囲ごとに、
    ずらした写真を重ねてみて、似方・つなぎ目の段差・配る広さの和が小さくなるように、境目を引き直していく。"""

    LIKE, REPEAT, TWIN, LINK = 1.0, 0.12, 6.0, 1.0  # 似ていないこと、同じ所を何度も使うこと、すぐ近くに並ぶこと、まわりとの段差の重み
    STONE = 20.0  # 境目が石を切ることの重み

    def __init__(self, fine, relief, low, plan, seed=1):
        self.rng, self.share, self.edge, self.spacing = np.random.default_rng(seed), plan.share, plan.scale, plan.spacing
        color, bumps = shrink(fine, fine.shape[0] // N), shrink(relief, relief.shape[0] // N)
        a = np.dstack([tinted(color), bumps])
        scale = np.array([1.2, 0.8, 0.8, 0.4, 0.8, 0.8, 0.5], np.float32) / (a.std((0, 1)) + 1)
        a = a * scale
        # 段差を測る値。細かい粒のずれより、石の縁のような中くらいの形のずれを重く見る
        self.step = np.dstack([a * 0.7, blur(a, 2.5)[..., [0, 1, 4, 5]] * 1.4]).astype(np.float32)
        # 似方を測る値。ならした絵、細かい粒と中くらいの形（石や傷）の強さ、粗い絵の色（暗いしみの中の落ち葉は、暗い所から写すため）
        around = tinted(shrink(low, low.shape[0] // N))[..., :3] * scale[:3] * 1.2 if plan.coarse else blur(a[..., :3], 24) * 4
        soft, wide = blur(a, 1.5), blur(a, 5)
        grain = np.dstack([(a - soft)[..., [0, 4, 6]], (soft - wide)[..., [0, 4, 5, 6]]]) ** 2

        def look(r):
            mean, power = blur(a, r), np.sqrt(blur(grain, r))
            power = (power - power.mean((0, 1))) / power.std((0, 1))
            return np.dstack([mean / np.sqrt((mean**2).sum(-1).mean()), power * 0.5, around]).astype(np.float32)

        self.look = look(plan.scale)
        # 似た所を早く探すための、半分の細かさの絵と、そのフーリエ変換
        waves = lambda half: (sf.rfft2(half.transpose(2, 0, 1)), sf.rfft2((half**2).sum(-1)))
        self.look2 = shrink(self.look, 2)
        self.look_waves, self.step_waves = waves(self.look2), waves(shrink(self.step, 2))
        self.x, self.y = np.meshgrid(np.arange(N), np.arange(N))
        self.sx, self.sy = self.x.copy(), self.y.copy()

        near = look(3)
        self.spots, self.power = self.gather(near), shrink(near[..., a.shape[2] : -3], CELL).reshape(-1, grain.shape[2])
        self.windows, self.window = [], np.zeros((N, N), bool)
        self.choose(plan.windows, plan.side)
        odd = self.odd(plan.side)
        rare = odd > np.quantile(odd, 1 - plan.keep)
        names, _ = label(rare)
        rare &= np.bincount(names.ravel())[names] >= 3
        self.keep = grow(enlarge(binary_fill_holes(rare), CELL), 2)  # 元の写真のまま残し、よそへは写さない所
        for path in (*plan.cracks, *plan.spots):
            self.keep |= grow(path, 2)
        if plan.heaps:
            busy = np.sqrt(blur((blur(a[..., 0], 1) - blur(a[..., 0], 5)) ** 2, 6))
            self.keep |= grow(lumps(opened(busy > np.quantile(busy, 1 - plan.heaps), 3), 400), 2)
        if plan.vines:
            lines = streaks(raised(bumps, 8), 16, 1.4)
            self.keep |= grow(lumps(lines > np.quantile(lines, 1 - plan.vines), 110), 1)
        self.body = np.zeros((N, N), np.float32)  # 石の中ほど。ここを境目が通ると、石が切れて見える
        if plan.stones:
            high = raised(bumps) / plan.stones
            self.body = self.STONE * np.clip(high, 0, 1) ** 2
            self.keep |= grow(rocks(high, bumps, tinted(color)[..., 0]), 3)
        self.source = self.window & ~self.keep & ~grow(self.striking(a[..., :3], plan.vivid), 2)
        self.keep |= self.pair(twins(a[..., :5]))
        bad = ~(self.source[::2, ::2] & self.source[1::2, 1::2])
        self.bad_waves = sf.rfft2(bad.astype(np.float32))
        # 二度見ると気付く度合い
        self.fame = np.float32(0.35 + 1.3 * np.clip(odd / np.quantile(odd, 1 - max(plan.keep, 0.02)), 0, 1))
        self.price = 2.0  # 窓の外の 1 画素を配る重み。配る広さが share に近づくように、動かしながら直す

    # ------------------------------ 手本の窓と、残す物
    @staticmethod
    def striking(color, vivid):
        """まわりと色の違う、目を引く物（白い落ち葉や、黄色い草など）。よそへ写すと同じ物が並んで見えるので、元の場所だけに置く。"""

        def odd(r, share, least):
            soft = blur(color, r)
            soft = soft - soft.mean((0, 1))
            far = np.einsum('...i,ij,...j', soft, np.linalg.inv(np.cov(soft.reshape(-1, 3).T)), soft)
            names, _ = label(far > np.quantile(far, 1 - share))
            return (np.bincount(names.ravel()) >= least)[names] & (names > 0)

        return odd(3, 0.01, 30) | (odd(1.5, vivid, 14) if vivid else False)

    def pair(self, same):
        """同じ物が 2 度出ている所は、片方をもう片方から写す。配る所から写せるだけ写し、広さに余りがあれば、配る所を足してさらに写す。
        same は twins の戻り値。戻り値は、写した所と、写された所。"""
        need = self.window | self.keep
        free, lent = np.zeros((N, N), bool), np.zeros((N, N), bool)  # 配らずに済んだ所、写された所
        for more in (False, True):
            left = dict(same)
            while left and (not more or (need & ~free).mean() < 0.85 * self.share):

                def gain(shift):
                    """そのずれで写せる画素。鎖のように、写した所からは写さない。"""
                    there = np.roll(~free & (need | more), (-shift[1], -shift[0]), (0, 1))
                    return left[shift] & there & ~free & ~lent

                size = {shift: int(gain(shift).sum()) for shift in left}
                left = {shift: m for shift, m in left.items() if size[shift] >= 150}
                if not left:
                    break
                shift = max(left, key=size.get)
                given = lambda take: np.roll(take, (shift[1], shift[0]), (0, 1))
                take = opened(gain(shift), 3)
                take &= ~given(take)
                give = given(take)
                del left[shift]
                self.sx[take], self.sy[take] = (self.sx[take] + shift[0]) % N, (self.sy[take] + shift[1]) % N
                free, lent, need = free | take, lent | give, need | give
        self.window &= ~free
        self.source &= ~free
        return free | lent

    def gather(self, look):
        """升ごとの、まわり 32 画素四方の見た目。"""
        g, n, b = shrink(look, CELL), N // CELL, 4
        w = np.exp(-(((np.arange(b) - 1.5) / 1.4) ** 2) / 2)
        w = np.outer(w, w) / (w * w).sum()
        pad = np.pad(g, ((2, 2), (2, 2), (0, 0)), mode='wrap')
        return np.stack([pad[j : j + n, i : i + n] * w[j, i] for j in range(b) for i in range(b)], -2).reshape(n * n, -1).astype(np.float32)

    @staticmethod
    def apart(a, b):
        """升 a と b の離れ方。端では反対側へ回る。"""
        n = N // CELL
        far = lambda p, q: np.abs((p[:, None] - q[None] + n // 2) % n - n // 2)
        return np.maximum(far(a % n, b % n), far(a // n, b // n))

    def differ(self, a, b):
        """升 a と b の見た目の違い。すぐ近くの升どうしは比べない。"""
        P, Q = self.spots[a], self.spots[b]
        d = (P * P).sum(1)[:, None] + (Q * Q).sum(1) - 2 * P @ Q.T
        return np.where(self.apart(a, b) < 6, 1e3, d).astype(np.float32)

    @staticmethod
    def inner(x, y, side):
        """窓の縁を除いた升。"""
        n, k = N // CELL, 2 + np.arange(side // CELL - 3)
        return (((y // CELL + k) % n)[:, None] * n + (x // CELL + k) % n).ravel()

    def choose(self, count, side):
        """窓を、似た所の見つからない場所が最も減る順に選ぶ。もともと似た所のない 2 割は数えない（そのまま残すため）。
        模様の強さが、写真の全体の平均から外れた窓も避ける。似た所を選ぶだけでは、おとなしい所に偏り、出来上がりがのっぺりする。"""
        n, every = N // CELL, np.arange(0, N, 8 * CELL)
        ask = (np.arange(0, n, 2)[:, None] * n + np.arange(0, n, 2)).ravel()
        d = self.differ(ask, np.arange(n * n))
        at = [(int(x), int(y)) for y in every for x in every]
        best = np.stack([np.partition(d[:, self.inner(x, y, side)], 3, 1)[:, 3] for x, y in at])
        power = np.stack([self.power[self.inner(x, y, side)].mean(0) for x, y in at])
        got, picks, far = np.full(len(ask), 1e3), [], lambda p, q: min(abs(p - q), N - abs(p - q))
        for _ in range(count):
            free = [k for k, (x, y) in enumerate(at) if all(max(far(x, u), far(y, v)) >= side for u, v in self.windows)]
            lost = lambda k: np.sort(np.minimum(got, best[k]))[: int(len(ask) * 0.8)].mean()
            k = min(free, key=lambda k: lost(k) + 4 * (power[[*picks, k]].mean(0) ** 2).sum())
            got = np.minimum(got, best[k])
            picks.append(k)
            self.windows.append(at[k])
            self.window[square(*at[k], side)] = True

    def odd(self, side):
        """升ごとの、窓のどこにも似た所のない度合い。"""
        n = N // CELL
        at = np.unique(np.concatenate([self.inner(x, y, side) for x, y in self.windows]))
        rows = [np.partition(self.differ(np.arange(k, k + 1024), at), 3, 1)[:, 3] for k in range(0, n * n, 1024)]
        return np.concatenate(rows).reshape(n, n)

    # ------------------------------ 境目を引き直す
    def worn(self, cx, cy, half):
        """写す元の升ごとの、使いすぎの度合いと、近くで使っているか。(cx, cy) に近い所で使っているほど、また、目を引く所ほど使いすぎとみなす。引き直す範囲の中は数えない。"""
        x, y, m = self.x[::4, ::4], self.y[::4, ::4], N // CELL
        dx, dy = (x - cx + N // 2) % N - N // 2, (y - cy + N // 2) % N - N // 2
        beyond = (np.abs(dx) >= half) | (np.abs(dy) >= half)
        at = (self.sy[::4, ::4] // CELL * m + self.sx[::4, ::4] // CELL).ravel()
        count = lambda w: np.bincount(at, (w * beyond).ravel(), m * m).reshape(m, m) / 4
        used, close = count(0.25 + np.exp(-(dx * dx + dy * dy) / 260.0**2)), count(np.hypot(dx, dy) < self.spacing - half / 2)
        return blur(used * self.fame, 0.7).astype(np.float32), np.minimum(close, 1).astype(np.float32)

    def index(self):
        """写す元の 4 画素四方ごとに、いま写している先を引くための表。"""
        x, y = self.x[::4, ::4].ravel(), self.y[::4, ::4].ravel()
        key = (self.sy[::4, ::4] // 4 * N + self.sx[::4, ::4] // 4).ravel()
        order = np.argsort(key, kind='stable')
        return key[order], x[order], y[order]

    def twin(self, sx, sy, x, y, index):
        """(x, y) に写真の (sx, sy) を写すと、すぐ近くに同じ物が 2 つ並ぶ画素。"""
        keys, ax, ay = index
        key = sy[::4, ::4] // 4 * N + sx[::4, ::4] // 4
        first, out = np.searchsorted(keys, key), np.zeros(key.shape, bool)
        apart = lambda a, b: (a - b + N // 2) % N - N // 2
        for k in range(32):
            i = np.minimum(first + k, len(keys) - 1)
            far = np.hypot(apart(ax[i], x[::4]), apart(ay[i], y[::4, None]))
            out |= (keys[i] == key) & (far > 5) & (far < self.spacing)
        return enlarge(out, 4)

    def move(self, cx, cy, half):
        """(cx, cy) を中心とする一辺 2·half の範囲で、窓の似た所を 3 通りと、元の写真そのものを、順に重ねてみる。"""
        x, y, m, h = (cx + np.arange(-half, half)) % N, (cy + np.arange(-half, half)) % N, N // 2, half // 2
        ix, near = np.ix_(y, x), np.arange(-h, h)
        if self.keep[ix].all():
            return
        jx, held = np.ix_((cy // 2 + near) % m, (cx // 2 + near) % m), self.keep[ix][::2, ::2]
        worn, close = self.worn(cx, cy, half)

        def place(a):
            out = np.zeros((*a.shape[2:], m, m), np.float32)
            out[(..., *jx)] = np.moveaxis(a, (0, 1), (-2, -1))
            return np.conj(sf.rfft2(out))

        def differ(target, weight, waves):
            """範囲に、ずらした写真を当てたときの違い。ずらす量ごと。"""
            cross = (place(target * weight[..., None]) * waves[0]).sum(0)
            return sf.irfft2(place(weight) * waves[1] - 2 * cross, (m, m)) + (target**2 * weight[..., None]).sum()

        w = np.exp(-((near / (0.75 * h)) ** 2)).astype(np.float32)
        still = (self.window & (self.sx == self.x) & (self.sy == self.y))[ix][::2, ::2]  # 窓の中の、置き換えなくてよい所
        w = np.outer(w, w) * (~held * (1 - 0.8 * still) + np.float32(1e-3))
        cost = self.LIKE * differ(self.look2[jx], w, self.look_waves)
        again = sf.rfft2(enlarge(self.REPEAT * worn + self.TWIN * close, 4))
        cost += sf.irfft2(place(w) * (again + 40 * self.bad_waves), (m, m))
        cost /= w.sum()
        # 範囲の縁と、残す物のまわりでは、いま置いてある模様とつながること
        rim = np.maximum(np.abs(near + 0.5)[None], np.abs(near + 0.5)[:, None]) / h
        rim = (0.05 + np.maximum(np.clip((rim - 0.45) * 4, 0, 1), maximum_filter(held, 13))) * ~held
        cost += self.LINK * differ(shrink(self.step[self.sy[ix], self.sx[ix]], 2), rim.astype(np.float32), self.step_waves) / rim.sum()

        found = []
        for _ in range(9):
            j, i = np.unravel_index(cost.argmin(), cost.shape)
            found.append((2 * int(i) + int(self.rng.integers(2)), 2 * int(j) + int(self.rng.integers(2))))
            cost[np.ix_((j + np.arange(-6, 7)) % m, (i + np.arange(-6, 7)) % m)] = np.inf
        for k in (0, *self.rng.choice(np.arange(1, 9), 2, replace=False)):
            self.cut(ix, x, y, found[k], worn)
        self.cut(ix, x, y, (0, 0), worn)

    def cut(self, ix, x, y, shift, worn):
        """範囲 ix に、shift だけずらした写真を重ね、置き換える画素を、費用の和がいちばん小さくなるように選ぶ。"""
        step, ox, oy = self.step, self.sx[ix], self.sy[ix]
        nx, ny = (np.broadcast_to(v % N, ox.shape) for v in (x[None] + shift[0], y[:, None] + shift[1]))
        old, new, look, index = step[oy, ox], step[ny, nx], self.look[ix], self.index()
        edge_old, edge_new = self.edge / 2 + self.body[oy, ox], self.edge / 2 + self.body[ny, nx]

        def alone(sx, sy):
            unlike = np.minimum(((look - self.look[sy, sx]) ** 2).sum(-1), 6)
            again = self.REPEAT * worn[sy // CELL, sx // CELL] + self.TWIN * self.twin(sx, sy, x, y, index)
            return self.LIKE * unlike + again + self.price * ~self.window[sy, sx]

        gain = alone(nx, ny) - alone(ox, oy)
        gain[self.keep[ix] | (~self.source[ny, nx] if any(shift) else False)] = 1e6
        gain[0] = gain[-1] = gain[:, 0] = gain[:, -1] = 1e6
        if (gain > 1e3).all():
            return
        g = maxflow.Graph[float]()
        nodes = g.add_grid_nodes(ox.shape)
        for right, below in ((1, 0), (0, 1)):  # 右どなり、下どなり
            tall, wide = ox.shape
            p, q = (slice(0, tall - below), slice(0, wide - right)), (slice(below, tall), slice(right, wide))
            joined = lambda ax, ay, bx, by: ((bx - ax - right) % N == 0) & ((by - ay - below) % N == 0)
            beyond = lambda sx, sy, k: step[(sy + k * below) % N, (sx + k * right) % N]
            old_p, old_q = beyond(ox[p], oy[p], 1), beyond(ox[q], oy[q], -1)
            # 段差: 両方とも今のまま、右（下）だけ新しい、左（上）だけ新しい
            stay = edge_old[p] + edge_old[q] + norm(old[p] - old_q) + norm(old[q] - old_p)
            stay = np.where(joined(ox[p], oy[p], ox[q], oy[q]), 0, stay)
            after = (edge_old[p] + edge_new[q]) * ((ox[p] != nx[p]) | (oy[p] != ny[p])) + norm(old[p] - new[p]) + norm(old_p - new[q])
            before = (edge_new[p] + edge_old[q]) * ((ox[q] != nx[q]) | (oy[q] != ny[q])) + norm(new[p] - old_q) + norm(new[q] - old[q])
            gain[p] += before - stay
            gain[q] -= before
            weight, shape = np.zeros(ox.shape), np.zeros((3, 3))
            weight[p] = np.maximum(after + before - stay, 0)
            shape[1 + below, 1 + right] = 1
            g.add_grid_edges(nodes, weights=weight, structure=shape, symmetric=False)
        g.add_grid_tedges(nodes, np.maximum(gain, 0), np.maximum(-gain, 0))
        g.maxflow()
        take = g.get_grid_segments(nodes)
        self.sx[ix], self.sy[ix] = np.where(take, nx, ox), np.where(take, ny, oy)

    def used(self):
        """配る画素。"""
        out = np.zeros((N, N), bool)
        out[self.sy, self.sx] = True
        return out

    def trouble(self):
        """画素ごとの、つなぎ目の段差と、似ていない度合いと、まだ写していないために配る所。"""
        step, seam = self.step, np.zeros((N, N), np.float32)
        for axis, right, below in ((1, 1, 0), (0, 0, 1)):
            qx, qy = np.roll(self.sx, -1, axis), np.roll(self.sy, -1, axis)
            y, x = np.nonzero(((qx - self.sx - right) % N != 0) | ((qy - self.sy - below) % N != 0))
            px, py, qx, qy = self.sx[y, x], self.sy[y, x], qx[y, x], qy[y, x]
            seam[y, x] += norm(step[py, px] - step[(qy - below) % N, (qx - right) % N])
            seam[y, x] += norm(step[qy, qx] - step[(py + below) % N, (px + right) % N])
        waste = (self.sx == self.x) & (self.sy == self.y) & ~self.window & ~self.keep
        return seam, np.minimum(((self.look - self.look[self.sy, self.sx]) ** 2).sum(-1), 6), waste

    def run(self, moves=500):
        starts = [(x + 64, y + 64) for y in range(0, N, 128) for x in range(0, N, 128)]
        for i in self.rng.permutation(len(starts)):
            self.move(*starts[i], 128)
        for k in range(moves):
            if k % 10 == 0:
                self.price = float(np.clip(self.price * np.sqrt(self.used().mean() / self.share), 0.05, 8))
            if k % 25 == 0:  # 悪い所ほど、よく引き直す
                seam, unlike, waste = self.trouble()
                much = max(self.used().mean() / self.share - 1, 0)
                heat = np.cumsum(blur(seam + 0.3 * unlike + 0.05 + 4 * min(much, 0.5) * waste, 10).ravel())
            i = min(int(np.searchsorted(heat, self.rng.random() * heat[-1])), N * N - 1)
            self.move(i % N, i // N, int(self.rng.choice([48, 72, 104, 144])))


# ------------------------------------------------------------ 書き出す
EVEN = 128  # 細かい絵で、差のない所の値
whole = lambda a: np.clip(np.round(a), 0, 255).astype(np.uint8)


def fill(a, use):
    """使わない所を、まわりの値からなめらかに埋める。圧縮すると、ほとんど大きさを取らない。"""
    steps = [(a * use, use.astype(np.float32))]
    while steps[-1][0].shape[0] > 8:
        steps.append(tuple(shrink(v, 2) for v in steps[-1]))
    out = np.zeros_like(steps[-1][0])
    for total, weight in steps[::-1]:
        if total.shape != out.shape:
            out = gaussian_filter(enlarge(out, 2), 1, mode='wrap')
        out = (total + out * 1e-2 * (weight < 1)) / np.maximum(weight + 1e-2 * (weight < 1), 1e-9)
    return np.where(use, a, out).astype(np.float32)


def around(a, side):
    """まわり side×side 画素の、ずらした絵。左上から順に。"""
    half = side // 2
    return (np.roll(a, (half - k // side, half - k % side), (0, 1)) for k in range(side * side))


def fit(target, use, *sources):
    """target を、sources（絵と、まわりの一辺）の重み付きの和で当てる。戻り値は、当てた絵と重み（quilt.wgsl の guess の並び）。"""
    y, x = np.nonzero(use)
    pick = np.random.default_rng(0).choice(len(y), min(len(y), 200000), replace=False)
    at = y[pick], x[pick]
    X = np.stack([a[at] for s in sources for a in around(*s)], 1).astype(np.float64)
    scale = X.std(0) + 1e-6
    X /= scale
    w = np.linalg.solve(X.T @ X + 1e-5 * len(X) * np.eye(X.shape[1]), X.T @ target[at]) / scale
    w = np.round(w, 4)
    return sum(np.float32(k) * a for k, a in zip(w, (a for s in sources for a in around(*s)))), w


def planes(color, relief, every):
    """粗い絵の 7 枚（明るさ・色み 2 つ・粗さ・凹凸 2 つ・陰）を縦に積んだ灰色の絵と、元の値に戻すための始まりと幅。"""
    size = color.shape[0]
    m = np.dstack([tinted(backdrop(color, size, every)), backdrop(relief, size, every)])
    low = m.min((0, 1))
    span = np.maximum(np.ptp(m, (0, 1)), 8)
    return whole((m - low) / span * 255).transpose(2, 0, 1).reshape(-1, m.shape[1]), low, span


def put(name, kind, a, use=None, base=0, style=None):
    """1 枚を書き出し、ほどいた値と、記録の 1 行を返す。a は差のない所を 0 とした絵。base は、読む側が足す絵。style は avif.py の書き出し方。"""
    path = f'{R}/public/tex/{name}_{kind}.avif'
    if os.path.exists(path):
        os.remove(path)
    said = write_avif(a if kind == 'l' else np.clip(a + EVEN, 0, 255), path, *LEAST[kind], use, base, style)
    return np.asarray(Image.open(path).convert('L'), np.float32) - (0 if kind == 'l' else EVEN), said


def firm(a, use):
    """石の面のような静かな所の、細かい模様を強める。圧縮では、まわりの砂利より先にここがならされて、石がのっぺりするため。"""
    grain = a - blur(a, 3)
    strength = np.sqrt(np.maximum(blur(grain**2, 6), 0))
    quiet = np.quantile(strength[use], 0.05)
    return a + 0.6 * np.clip(2 - 2 * strength / quiet, 0, 1) * grain


def tints(name, fine, use, k, hues):
    """色みの 2 枚を、1/k に縮めて書き出す。hues は、粒ごとの色の違いを、元の何倍の強さにするか。戻り値は、緑を強めた倍率と、記録。
    緑は、もともと赤青の 1/3 ほどしかなく、そのまま圧縮すると消えるので、同じ強さまで強めて入れ、読む側で戻す。
    それでも圧縮では、小石 1 つずつの細かい色の違いが弱まる。ほどいて強さを測り、弱まる分だけ、先に強めておく。"""
    green = round(float(np.clip(fine[use, 0].std() / fine[use, 1].std(), 1, 3)), 2)
    half, planes = shrink(use.astype(np.float32), k) == 1, [fine[..., 0], fine[..., 1] * green]
    planes = [fill(halve(p, k), half) for p in planes]
    grain = lambda p: (p - blur(p, 3))[use].std()
    whole, gains = hues * np.array([grain(fine[..., i]) for i in (0, 1)]), np.zeros(2)
    for _ in range(4):
        got, said = put(name, 'k', np.vstack([p + g * (p - blur(p, 3 / k)) for p, g in zip(planes, gains)]), np.vstack([half, half]))
        left = np.array([grain(widen(p, k)) for p in np.split(got, 2)]) / whole / (1, green)
        if (abs(left - 1) < 0.03).all():
            break
        gains = np.maximum((1 + gains) / left - 1, 0)
    return green, f'{said} 色の粒の強さ {left.round(2)} 緑の倍率 {green}'


def places(ids):
    """地図を、読む側（quilt.ts の places）の形にする。はじめに、画素ごとの 2 ビットの印。0 と 1 は、上か左と同じ番号で、ありそうな方が 0。
    2 は右上と同じ、3 は新しい番号。続けて、新しい番号を 2 バイトずつ。"""
    flat = np.concatenate([np.zeros(N + 1, int), ids.ravel()])
    now, left, corner, above, right = flat[N + 1 :], flat[N:-1], flat[: -N - 1], flat[1:-N], flat[2 : 1 - N]
    turn = (above == corner) & (left != corner)  # 左から、となりのまとまりが続いている
    likely, other = np.where(turn, left, above), np.where(turn, above, left)
    marks = np.where(now == likely, 0, np.where(now == other, 1, np.where(now == right, 2, 3)))
    fresh = now[marks == 3].astype('<u2').tobytes()
    return (marks.reshape(-1, 4) << np.arange(0, 8, 2)).sum(1).astype(np.uint8).tobytes() + fresh


def guessed(name, kind, target, use, *sources):
    """当てた残りを書き出す。戻り値は、ほどいた残りの絵、重み、記録。"""
    base, w = fit(target, use, *sources)
    rest, said = put(name, kind, fill(target - base, use), use, base)
    return rest, w, said


def ship(name, plan, color, relief, sewer):
    """配る絵を書き出す。戻り値は、quilts.json に入れる表、地図、記録。"""
    size, small, says = color.shape[0], relief.shape[0], []

    def note(got):
        *values, said = got
        says.append(said)
        return values[0] if len(values) == 1 else values

    low, start, span = planes(color, relief, plan.coarse)
    low = unfold(note(put(name, 'l', low)), start, span)
    # 粗い絵の丸めの誤差も、細かい絵の側で埋める
    fine = tinted(color) - spread(low[..., :4], size).astype(np.float32)
    bumps = relief - spread(low[..., 4:], small).astype(np.float32)
    use = grow(sewer.used(), 1)  # つなぎ目では、となりの 1 画素と混ぜる
    big, mid = enlarge(use, size // N), enlarge(use, small // N)

    calm = plan.stones > 0  # 石の面を、平らな所に多めに割り当てる書き出し方で残す
    light = note(put(name, 'y', fill(firm(fine[..., 0], big) if calm else fine[..., 0], big), big, style=GENTLE if calm else None))
    green = note(tints(name, fine[..., 1:3], big, plan.tint, plan.hues))
    _, rough = note(guessed(name, 'a', fine[..., 3], big, (light, 5)))
    dim = shrink(light, size // small)
    x, across = note(guessed(name, 'n', bumps[..., 0], mid, (dim, 5)))
    y, down = note(guessed(name, 'v', bumps[..., 1], mid, (dim, 5), (x, 9)))
    _, shade = note(guessed(name, 'm', bumps[..., 2], mid, (dim, 5), (x, 5), (y, 5)))

    moves, ids = np.unique(((sewer.sx - sewer.x) % N) * N + (sewer.sy - sewer.y) % N, return_inverse=True)
    with open(f'{R}/public/tex/{name}_w.gz', 'wb') as f:
        f.write(gzip.compress(places(ids), 9, mtime=0))
    signed = (np.stack([moves // N, moves % N], 1) + N // 2) % N - N // 2
    says.append(f'{name} 配る所 {use.mean():.1%} ずらす量 {len(moves)} 通り')
    return (
        dict(
            size=size,
            relief=small,
            moves=signed.ravel().tolist(),
            green=green,
            guess=[w.tolist() for w in (rough, np.concatenate([across, down]), shade)],
            low=[round(float(v), 3) for v in start],
            span=[round(float(v), 3) for v in span],
        ),
        ids.reshape(N, N),
        says,
    )


# ------------------------------------------------------------ 読む側と同じ計算で、出来上がりを作る。quilt.wgsl・patchwork.ts と同じ式
def unfold(a, start, span):
    """縦に積んだ粗い絵を、元の値に戻す。"""
    n = a.shape[1]
    return (a.reshape(-1, n, n) / 255 * np.reshape(span, (-1, 1, 1)) + np.reshape(start, (-1, 1, 1))).transpose(1, 2, 0)


def assemble(name, table, places):
    """配る絵だけから作った 1 枚。色と粗さ、凹凸と陰。places は地図。"""
    size, small, rough, bumps, shade = table['size'], table['relief'], *(np.float32(w) for w in table['guess'])
    read = lambda kind: np.asarray(Image.open(f'{R}/public/tex/{name}_{kind}.avif').convert('L'), np.float32)
    y, k, a, n, v, m = (read(kind) - EVEN for kind in 'ykanvm')
    low, moves = unfold(read('l'), table['low'], table['span']), np.reshape(table['moves'], (-1, 2))[places]
    add = lambda rest, weights, *sources: rest + sum(w * p for w, p in zip(weights, (p for s in sources for p in around(*s))))
    dim = shrink(y, size // small)
    red, green = (widen(t, size // k.shape[1]) for t in np.split(k, 2))
    c = np.dstack([y, red, green / table['green'], add(a, rough, (y, 5))])
    b = np.dstack([add(n, bumps[:25], (dim, 5)), add(v, bumps[25:], (dim, 5), (n, 9)), add(m, shade, (dim, 5), (n, 5), (v, 5))])
    c = spread(low[..., :4], size) + sew(c, moves)
    c[..., :3] = c[..., :3] @ np.linalg.inv(SPLIT).T
    return whole(c), whole(spread(low[..., 4:], small) + sew(b, moves))


def halve(a, k):
    """1/k に縮める。widen で伸ばしたときに、元の絵にいちばん近くなるように直しておく。"""
    out = shrink(a, k)
    for _ in range(3 if k > 1 else 0):
        out = out + shrink(a - widen(out, k), k)
    return out


def widen(a, k):
    """k 倍に伸ばす。間は、近い 2 点ずつの値をつなぐ。"""
    if k == 1:
        return a
    t = (np.arange(a.shape[0] * k) + 0.5) / k - 0.5
    i, f = np.floor(t).astype(int), (t - np.floor(t)).astype(np.float32)
    n = a.shape[0]
    rows = a[i % n] * (1 - f)[:, None] + a[(i + 1) % n] * f[:, None]
    return rows[:, i % n] * (1 - f) + rows[:, (i + 1) % n] * f


def sew(a, moves):
    """細かい絵を、地図のとおりに写す。moves は地図の画素ごとの、ずらす量。まわりの 4 点の値を、近さに応じて混ぜる。"""
    n = a.shape[0]
    k = n // N
    y, x = np.mgrid[0:n, 0:n]
    u, v = (x + 0.5) / k - 0.5, (y + 0.5) / k - 0.5
    i, j = np.floor(u).astype(int), np.floor(v).astype(int)
    out = np.zeros_like(a)
    for right in (0, 1):
        for below in (0, 1):
            w = (u - i if right else 1 - u + i) * (v - j if below else 1 - v + j)
            to = moves[(j + below) % N, (i + right) % N] * k
            out += a[(y + to[..., 1]) % n, (x + to[..., 0]) % n] * w[..., None].astype(np.float32)
    return out


def make(name):
    plan = PLANS[name]
    color, relief = load(name)
    size, small = color.shape[0], relief.shape[0]
    low = spread(backdrop(color, size, plan.coarse), size).astype(np.float32)
    fine = color - low
    bumps = relief - spread(backdrop(relief, size, plan.coarse), small).astype(np.float32)
    paths = np.zeros((size, size), bool)
    if plan.cracks:
        dark = streaks(fine[..., :3] @ np.array([0.3, 0.59, 0.11], np.float32), 28, 2.2, dark=True)
        for corners, half in plan.cracks:
            paths |= trace(dark, corners, half)
    y, x = np.mgrid[:N, :N] * (size // N)
    spots = tuple(np.hypot(x - u, y - v) < r for u, v, r in plan.spots)
    sewer = Sewer(fine, bumps, low, plan._replace(cracks=(shrink(paths, size // N) > 0.2,), spots=spots))
    sewer.run()
    table, ids, says = ship(name, plan, color, relief, sewer)
    os.makedirs(f'{R}/build/quilt', exist_ok=True)
    for kind, picture in zip('cn', assemble(name, table, ids)):
        Image.fromarray(picture).save(f'{R}/build/quilt/{name}_{kind}.png')
    return name, table, '\n'.join(says)


if __name__ == '__main__':
    path = f'{R}/src/render/quilts.json'
    table = json.load(open(path)) if os.path.exists(path) else {}
    with ProcessPoolExecutor(3) as pool:
        for name, made, said in pool.map(make, sys.argv[1:] or PLANS):
            table[name] = made
            print(said, flush=True)
    with open(path, 'w') as f:
        json.dump({n: table[n] for n in PLANS if n in table}, f, separators=(',', ':'))
        f.write('\n')
