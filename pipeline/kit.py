"""形を組み立てる部品。座標は Blender と同じ（x 東, y 北, z 上, メートル）。
面は 2 種類ある。
  L … ライトマップを持つ大きな面（壁・地面・屋根）。チャート（平らな長方形）を割り当てて焼く。
  V … 管や細い材。実行時に光のプローブ格子で照らす。"""

from contextlib import contextmanager
from functools import wraps
import inspect
import numpy as np

X, Y, Z = np.eye(3)


def V(*a):
    return np.array(a, float)


def unit(v):
    v = np.asarray(v, float)
    return v / (np.linalg.norm(v, axis=-1, keepdims=True) + 1e-12)


def grid_tris(rows, cols):
    """縦 rows × 横 cols の升目を三角形に分ける。点は 1 行に cols + 1 個ずつ、行の順に並んでいるとする。
    升目ごとに 2 枚を続けて並べる。頂点の計算の結果を GPU が使い回せるので、1 枚目をまとめて先に並べるより軽い。"""
    w = cols + 1
    i, j = np.meshgrid(np.arange(rows), np.arange(cols), indexing='ij')
    a = (i * w + j).ravel()  # 升目の角の点
    return np.stack([a, a + 1, a + w + 1, a, a + w + 1, a + w], 1).reshape(-1, 3)


def prism_tris(c, lo, up):
    """四角い柱の側面と上面の三角形。c は四隅（上から見て順に）、lo と up は底と上面までの持ち上げ。"""
    T = []
    for p, q in zip(c, [*c[1:], c[0]]):
        T += [p + lo, q + lo, q + up, p + lo, q + up, p + up]
    return T + [c[0] + up, c[1] + up, c[2] + up, c[0] + up, c[2] + up, c[3] + up]


# 箱の 12 枚の三角形。角の番号は、1 の位が 1 つめの軸、2 の位が 2 つめ、4 の位が 3 つめの、端（0 か 1）
BOX_FACES = np.array(
    [[0, 2, 1], [1, 2, 3], [4, 5, 6], [5, 7, 6], [0, 1, 4], [1, 5, 4], [2, 6, 3], [3, 6, 7], [0, 4, 2], [2, 4, 6], [1, 3, 5], [3, 7, 5]]
)


# 面取りした箱の接続（頂点 = 角 i(0..7) × 面の軸 k(0..2) の 24 個）
def _box_topology():
    q, t = [], []
    bit = lambda i, a: (i >> a) & 1
    for k in range(3):  # 6 面
        a, b = [x for x in range(3) if x != k]
        for s in (0, 1):
            c = [i for i in range(8) if bit(i, k) == s]
            o = {(bit(i, a), bit(i, b)): i for i in c}
            q.append([(o[0, 0], k), (o[1, 0], k), (o[1, 1], k), (o[0, 1], k)])
    for e in range(3):  # 12 辺
        a, b = [x for x in range(3) if x != e]
        for sa in (0, 1):
            for sb in (0, 1):
                i0 = (sa << a) | (sb << b)
                i1 = i0 | (1 << e)
                q.append([(i0, a), (i1, a), (i1, b), (i0, b)])
    for i in range(8):  # 8 角
        t.append([(i, 0), (i, 1), (i, 2)])
    P = np.array([[bit(i, a) * 2 - 1 for a in range(3)] for i in range(8)], float)
    vid = lambda iv: iv[0] * 3 + iv[1]
    pos = np.array([P[i] * np.where(np.arange(3) == k, 1, 0.8) for i in range(8) for k in range(3)])
    tri = []
    for f in q:
        a, b, c, d = map(vid, f)
        tri += [[a, b, c], [a, c, d]]
    tri += [[vid(v) for v in f] for f in t]
    out = []
    for a, b, c in tri:
        n = np.cross(pos[b] - pos[a], pos[c] - pos[a])
        out.append([a, b, c] if n @ (pos[a] + pos[b] + pos[c]) > 0 else [a, c, b])
    return np.array(out), P


BOX_TRI, BOX_SGN = _box_topology()
# ライトマップを持つ箱では、面取りの帯が 2 つの面をまたがないよう頂点を分け、帯ごとに 1 つの面の光を使う
BOX_OWN = [t[0] % 3 for t in BOX_TRI]  # 三角形 -> 光を借りる面の軸


def part(f):
    """部品の印。いちばん外側の呼び出しだけを、渡された値のまま k.log に書き留める。
    ゲームは、出来上がった頂点ではなくこの記録を受け取り、同じ部品（src/town/parts.ts）で町を組み立てる。
    印を付けた部品の計算を変えたら、parts.ts も同じに直す。値の書き方は record.py の PARTS にある。"""
    sig = inspect.signature(f)

    @wraps(f)
    def g(k, *a, **q):
        if k.inside:
            return f(k, *a, **q)
        b = sig.bind(k, *a, **q)
        b.apply_defaults()
        args = {n: np.array(v) if isinstance(v, np.ndarray) else v for n, v in list(b.arguments.items())[1:]}
        if k.hollow and 'tag' in args:
            args['tag'] = None
        k.log.append((g, args, k.part, k.dz, k.rng.bit_generator.state))
        k.inside = True
        try:
            return f(k, *a, **q)
        finally:
            k.inside = False

    return g


GRAIN_X = {'beam', 'deck', 'hinoki', 'hinoki_dark', 'hinoki_aged', 'planks_new', 'cedar_bark'}  # 木目が画像の横方向に走る材


class Kit:
    def __init__(s, seed=1):
        s.g = {}  # (材質, 'L'|'V', まとまり) -> 配列のリスト
        s.n = {}
        s.charts = []  # (幅 m, 高さ m, texel/m)
        s.col = []  # 当たり判定 (三角形 Nx3x3, 音の種類)
        s.props = []  # 置いた小物。n 名前、p 位置、r 向き、s 拡大、solid 当たり判定を付けるか
        s.tiles = []  # 瓦の斜面
        s.scatter = []  # 草などをまく範囲
        s.shop = False  # いま作っているのが店か
        s.loose = {}  # 猫がつぶしたり、くわえたりできる物。形は作らず、置き場所だけを書き出す（描くのは src/play）
        s.seed, s.rng = seed, np.random.default_rng(seed)
        s.part = 'main'
        s.dz = 0.0  # 高い地面（神社の境内など）に物を置くときの底上げ
        s.bare = 99.0  # この高さより上の窓は、面取りをしない軽い形にする
        s.label, s.roofs = '', []  # いま作っている建物の名前と、屋根の一覧（到達の試験で、すべて登れることを確かめる）
        s.climb = []  # 足がかり（到達の試験で必ず調べる場所）
        s.log, s.inside = [], False  # 部品の呼び出しの記録と、いま部品の中か
        s.hollow = False  # いま作っている物に、当たり判定を付けないか

    # ---- 土台
    @part
    def add(s, mat, lit, pos, nor, uv, lc, tri, tint=None, ao=1.0, wear=0.0, size=9.0):
        """size は見た目の太さ（m）。細い物は、遠くでは描かない組に分ける。
        wear はすり減り。布では揺れやすさで、(上の端の高さ, 下の端での値, 長さ) を渡すと、下ほど大きくなる。"""
        lod = '' if lit == 'L' or s.part != 'main' or size >= 0.062 else '+1' if size >= 0.022 else '+2'
        if isinstance(wear, tuple):
            top, most, length = wear
            wear = most * np.clip((top - np.asarray(pos, float)[:, 2]) / length, 0, 1)
        if s.dz:
            pos = np.asarray(pos, float) + (0, 0, s.dz)
        key = (mat, lit, s.part + lod)
        L = s.g.setdefault(key, [])
        base = s.n.get(key, 0)
        pos = np.asarray(pos, float)
        n = len(pos)
        c = np.empty((n, 4))
        c[:, 0] = s.rng.random() if tint is None else tint
        c[:, 1] = ao
        c[:, 2] = wear
        c[:, 3] = 1
        L.append(
            (
                pos,
                np.broadcast_to(np.asarray(nor, float), (n, 3)),
                np.asarray(uv, float),
                np.asarray(lc, float) if lc is not None else np.zeros((n, 3)),
                c,
                np.asarray(tri, int) + base,
            )
        )
        s.n[key] = base + n

    @part
    def chart(s, w, h, dens):
        s.charts.append((w, h, dens))
        return len(s.charts) - 1

    @part
    def collide(s, tri, tag):
        if tag and not s.hollow:
            s.col.append((np.asarray(tri, float).reshape(-1, 3, 3) + (0, 0, s.dz), tag))

    @contextmanager
    def ghost(s):
        """この中で作る物には、当たり判定を付けない。"""
        s.hollow = True
        yield
        s.hollow = False

    def roofed(s, x0, x1, y0, y1, z):
        if s.part == 'main':
            s.roofs.append(dict(name=s.label, x0=x0, x1=x1, y0=y0, y1=y1, z=z + s.dz))

    def foothold(s, *p):
        s.climb.append([float(p[0]), float(p[1]), float(p[2]) + s.dz])

    # ---- 平面
    @part
    def quad(s, mat, p, eu, ev, w, h, dens=44, holes=(), tag=None, uvo=None, tint=None, ao=1.0, wear=0.0, rot=False):
        """p を角とし eu, ev 方向に広がる長方形。holes = [(u0,u1,v0,v1)] は抜く。"""
        p, eu, ev = map(lambda v: np.asarray(v, float), (p, eu, ev))
        nr = np.cross(eu, ev)
        lit = 'L' if dens else 'V'
        c = s.chart(w, h, dens) if dens else 0
        us = sorted({0.0, w, *[np.clip(x, 0, w) for q in holes for x in q[:2]]})
        vs = sorted({0.0, h, *[np.clip(x, 0, h) for q in holes for x in q[2:4]]})
        ou, ov = (p @ eu, p @ ev) if uvo is None else uvo
        P, U, C, T = [], [], [], []
        for a, b in zip(us, us[1:]):
            for d, e in zip(vs, vs[1:]):
                m, k = (a + b) / 2, (d + e) / 2
                if b - a < 1e-6 or e - d < 1e-6 or any(q[0] < m < q[1] and q[2] < k < q[3] for q in holes):
                    continue
                i = len(P)
                for u, v in ((a, d), (b, d), (b, e), (a, e)):
                    P.append(p + eu * u + ev * v)
                    U.append((ov + v, ou + u) if rot else (ou + u, ov + v))
                    C.append((c, u, v))
                T += [(i, i + 1, i + 2), (i, i + 2, i + 3)]
        if not P:
            return
        s.add(mat, lit, P, nr, U, C, T, tint, ao, wear)
        s.collide(np.array(P)[np.array(T)], tag)

    def poly(s, mat, pts, eu, up=None, **k):
        """凸多角形（同一平面）。eu は模様の横方向。残りの値は face と同じ。"""
        pts = np.asarray(pts, float)
        n = unit(np.cross(pts[1] - pts[0], pts[2] - pts[0]))
        if up is not None and n @ up < 0:
            pts = pts[::-1]
            n = -n
        s.face(mat, pts, unit(np.asarray(eu, float) - n * (n @ np.asarray(eu, float))), n, **k)

    @part
    def face(s, mat, pts, eu, n, dens=44, tag=None, tint=None, wear=0.0, own=False):
        """向き n の凸多角形。eu は面の中の、模様の横方向。own なら、模様を最初の点から始める（ふだんは町の原点から）。"""
        u, v = pts @ eu, pts @ np.cross(n, eu)
        c = s.chart(np.ptp(u), np.ptp(v), dens) if dens else 0
        T = [(0, i, i + 1) for i in range(1, len(pts) - 1)]
        s.add(
            mat,
            'L' if dens else 'V',
            pts,
            n,
            np.stack([u - u[0], v - v[0]] if own else [u, v], 1),
            np.stack([np.full(len(pts), c), u - u.min(), v - v.min()], 1),
            T,
            tint,
            1.0,
            wear,
        )
        s.collide(pts[np.array(T)], tag)

    # ---- 箱
    @part
    def box(s, mat, p, su, sv, sn, eu=X, ev=Y, en=None, ch=0.004, dens=None, tag=None, tint=None, ao=1.0, wear=0.0, along=None):
        """p は最小の角。eu × ev = en。ch は面取り。along は木目の方向の軸番号（既定は一番長い軸）。"""
        eu, ev = np.asarray(eu, float), np.asarray(ev, float)
        en = np.cross(eu, ev) if en is None else np.asarray(en, float)
        B = np.stack([eu, ev, en])
        S = V(su, sv, sn)
        ch = min(ch, S.min() * 0.45)
        c0 = np.asarray(p, float) + (S / 2) @ B
        loc = np.repeat(BOX_SGN, 3, 0)
        k = np.tile(np.arange(3), 8)
        ins = np.where(np.arange(3)[None] == k[:, None], 0.0, ch)
        q = loc * (S / 2 - ins)
        pos = c0 + q @ B
        nor = (loc * (np.arange(3)[None] == k[:, None])) @ B
        g = int(np.argmax(S)) if along is None else along
        uv = np.zeros((24, 2))
        lc = np.zeros((24, 3))
        o = s.rng.random(2) * 3 if mat not in ('cblock', 'mortar_white', 'mortar_beige') else np.zeros(2)
        for a in range(3):
            m = k == a
            r = [x for x in range(3) if x != a]
            long = g if g in r else r[0]
            short = [x for x in r if x != long][0]
            uv[m, 1] = q[m, long] + o[1]
            uv[m, 0] = q[m, short] + a * 0.37 + o[0]
            if dens:
                for sg in (-1, 1):
                    f = m & (loc[:, a] == sg)
                    cid = s.chart(S[r[0]], S[r[1]], dens)
                    lc[f, 0] = cid
                    lc[f, 1] = q[f, r[0]] + S[r[0]] / 2
                    lc[f, 2] = q[f, r[1]] + S[r[1]] / 2
        if mat in GRAIN_X:
            uv = uv[:, ::-1]
        T = BOX_TRI if ch > 0 else BOX_TRI[:12]
        if dens and ch > 0:
            v = BOX_TRI[12:].ravel()
            f = np.repeat(BOX_OWN[12:], 3)
            own = v // 3 * 3 + f
            extra = lc[own]  # 同じ角の、借りる面の側の点
            pos, nor, uv, lc = (
                np.concatenate([pos, pos[v]]),
                np.concatenate([nor, nor[v]]),
                np.concatenate([uv, uv[v]]),
                np.concatenate([lc, extra]),
            )
            T = np.concatenate([BOX_TRI[:12], 24 + np.arange(len(v)).reshape(-1, 3)])
        if np.linalg.det(B) < 0:
            T = T[:, ::-1]  # 左手系の軸で渡されたら、面の向きをそろえる
        s.add(mat, 'L' if dens else 'V', pos, nor, uv, lc, T, tint, ao, wear, float(np.sort(S)[1]))
        corners = c0 + (BOX_SGN * S / 2) @ B
        s.collide(corners[BOX_FACES], tag)

    def cbox(s, mat, c, size, yaw=0.0, **k):
        """中心の底を c とする箱。"""
        e = V(np.cos(yaw), np.sin(yaw), 0)
        f = V(-np.sin(yaw), np.cos(yaw), 0)
        size = np.asarray(size, float)
        s.box(mat, np.asarray(c, float) - e * size[0] / 2 - f * size[1] / 2, *size, eu=e, ev=f, **k)

    def beam(s, mat, a, b, w, h, up=Z, **k):
        """a から b へ渡す角材。"""
        a, b = np.asarray(a, float), np.asarray(b, float)
        d = b - a
        L = np.linalg.norm(d)
        d = d / L
        side = unit(np.cross(up, d))
        u2 = np.cross(d, side)
        s.box(mat, a - side * w / 2 - u2 * h / 2, L, w, h, eu=d, ev=side, en=u2, along=0, **k)

    # ---- 回転体・管
    @part
    def tube(s, mat, pts, r, seg=10, caps=True, tint=None, ao=1.0, arc=None, wear=0.0, size=None):
        """折れ線に沿う管。r は数値か点ごとの配列。arc=(a0,a1) で断面を開く（雨樋）。"""
        pts = np.asarray(pts, float)
        n = len(pts)
        r = np.broadcast_to(np.asarray(r, float), (n,))
        t = np.zeros_like(pts)
        t[1:-1] = unit(unit(pts[2:] - pts[1:-1]) + unit(pts[1:-1] - pts[:-2]))
        t[0] = unit(pts[1] - pts[0])
        t[-1] = unit(pts[-1] - pts[-2])
        ref = Z if abs(t[0] @ Z) < 0.9 else X
        a = unit(np.cross(ref, t[0]))
        fr = []
        for i in range(n):
            a = unit(a - t[i] * (a @ t[i]))
            fr.append((a, np.cross(t[i], a)))
        th = np.linspace(*(arc or (0, 2 * np.pi)), seg + 1)
        L = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))])
        P, N, U = [], [], []
        for i in range(n):
            d = np.outer(np.cos(th), fr[i][0]) + np.outer(np.sin(th), fr[i][1])
            P.append(pts[i] + d * r[i])
            N.append(d)
            U.append(np.stack([th * max(r.max(), 0.02), np.full(seg + 1, L[i])], 1))
        T = grid_tris(n - 1, seg)
        z_ = 2 * float(r.max()) if size is None else size
        s.add(mat, 'V', np.concatenate(P), np.concatenate(N), np.concatenate(U), None, T, tint, ao, wear, z_)
        if arc:
            s.add(mat, 'V', np.concatenate(P), -np.concatenate(N), np.concatenate(U), None, T[:, ::-1], tint, ao * 0.7, wear, z_)
        elif caps:
            for i, sg in ((0, -1), (n - 1, 1)):
                if r[i] > 0.004:
                    ring = P[i][:-1]
                    s.add(
                        mat,
                        'V',
                        np.concatenate([[pts[i]], ring]),
                        t[i] * sg,
                        np.concatenate([[[0, 0]], (ring - pts[i]) @ np.stack(fr[i]).T]),
                        None,
                        [(0, 1 + (k if sg > 0 else (k + 1) % seg), 1 + ((k + 1) % seg if sg > 0 else k)) for k in range(seg)],
                        tint,
                        ao,
                        wear,
                        z_,
                    )

    @part
    def lathe(s, mat, prof, c, seg=20, tint=None, wear=0.0):
        """(r, z) の輪郭を c のまわりに回す。"""
        prof = np.asarray(prof, float)
        c = np.asarray(c, float)
        z_ = 2 * float(prof[:, 0].max())
        th = np.linspace(0, 2 * np.pi, seg + 1)
        cs = np.stack([np.cos(th), np.sin(th)], 1)
        L = 0.0
        for (r0, z0), (r1, z1) in zip(prof, prof[1:]):
            d = np.hypot(r1 - r0, z1 - z0)
            if d < 1e-6:
                continue
            nr, nz = (z1 - z0) / d, -(r1 - r0) / d
            P = (
                np.concatenate(
                    [np.concatenate([cs * r0, np.full((seg + 1, 1), z0)], 1), np.concatenate([cs * r1, np.full((seg + 1, 1), z1)], 1)]
                )
                + c
            )
            N = np.tile(np.concatenate([cs * nr, np.full((seg + 1, 1), nz)], 1), (2, 1))
            rm = max(r0, r1)
            U = np.concatenate([np.stack([th * rm, np.full(seg + 1, L)], 1), np.stack([th * rm, np.full(seg + 1, L + d)], 1)])
            s.add(mat, 'V', P, N, U, None, grid_tris(1, seg), tint, 1.0, wear, z_)
            L += d

    @part
    def wire(s, a, b, sag=0.3, r=0.006, mat='wire', n=14):
        a, b = np.asarray(a, float), np.asarray(b, float)
        t = np.linspace(0, 1, n)[:, None]
        p = a + (b - a) * t
        p[:, 2] -= (4 * sag * t * (1 - t))[:, 0]
        s.tube(mat, p, r, 5, caps=False, tint=0.5)

    def prop(s, name, x, y, z=0.0, yaw=0.0, k=1.0, solid=True, seat=None):
        """seat は、当たり判定の座面の高さ。足場になると困るベンチだけ、低くする。"""
        s.props.append(dict(seat=seat, n=name, p=[float(x), float(y), float(z) + s.dz], r=float(yaw), s=float(k), solid=bool(solid)))

    def put(s, name, p, **more):
        """動かせる物（s.loose）を 1 つ置く。more は、大きさなど物ごとの値。"""
        s.loose.setdefault(name, []).append(dict(p=np.asarray(p, float) + (0, 0, s.dz), **more))

    @contextmanager
    def aside(s):
        """この中で作る物は、乱数を使っても、ほかの物の並びや色を変えない。町ができた後から足す物に使う。"""
        was = s.rng.bit_generator.state
        yield
        s.rng.bit_generator.state = was

    def gadget(s, kind, p, d, w, h, deep=0.2):
        """猫がはたくと、音や仕掛けで応える物。p は正面の下のまん中、d は正面の向き、deep は奥行き。応え方は src/play/gadgets.ts。"""
        s.put('gadget', p, kind=kind, d=np.asarray(d, float), size=(w, h, deep))

    # ---- まとめ
    def pack(s, size=(8192, 5376), pad=2):
        """チャートを棚詰めする。入り切らなければ全体の密度を下げる。結果は at（左下の画素）と px（1 m あたりの画素）に入れる。"""
        W, H = size
        ch = np.array(s.charts)
        scale = 1.0
        while True:
            w = np.maximum(np.ceil(ch[:, 0] * ch[:, 2] * scale), 2).astype(int) + 2 * pad
            h = np.maximum(np.ceil(ch[:, 1] * ch[:, 2] * scale), 2).astype(int) + 2 * pad
            if w.max() <= W and h.max() <= H:
                order = np.lexsort((-w, -h))
                x = y = row = 0
                at = np.zeros((len(ch), 2), int)
                ok = True
                for i in order:
                    if x + w[i] > W:
                        x = 0
                        y += row
                        row = 0
                    if y + h[i] > H:
                        ok = False
                        break
                    at[i] = x, y
                    x += w[i]
                    row = max(row, h[i])
                if ok:
                    break
            scale *= 0.97
        s.atlas = np.array([W, H], float)
        s.at, s.size, s.pad = at + pad, np.stack([w, h], 1), pad
        s.px = np.stack([(w - 2 * pad) / np.maximum(ch[:, 0], 1e-6), (h - 2 * pad) / np.maximum(ch[:, 1], 1e-6)], 1)
        s.scale = scale
        s.fill = (y + row) / H
        return s

    def lmuv(s, lc):
        i = lc[:, 0].astype(int)
        return (s.at[i] + lc[:, 1:] * s.px[i]) / s.atlas

    def merged(s):
        for (mat, lit, part), L in s.g.items():
            pos, nor, uv, lc, col = (np.concatenate([q[i] for q in L]) for i in range(5))
            yield mat, lit, part, pos, nor, uv, s.lmuv(lc) if lit == 'L' else None, col, np.concatenate([q[5] for q in L])
