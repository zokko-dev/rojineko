"""ゲームが読む形に書き出す（Blender は使わない）。座標は three.js 向き (x, z, -y) に直す。
python3 export.py world   -> build/world/town.bin, world.json, build/occluders.bin と、組み立てた町の手本 build/world.glb, geo.bin
uv run --with numpy --with scipy --with 'pillow>=13' export.py light   -> public/world/lm.avif, light.json, build/world/probe.bin
python3 export.py sky   -> public/world/sky.webp
uv run --with numpy --with scipy --with 'pillow>=13' export.py tex   -> public/tex/*.avif と、小物の絵の原本 build/tex/p_*.png（配る形にするのは skins.py）
build/world/ の物は、parcel.mjs が荷造りして public/world/ に置く。"""

import json, os, struct, sys
from concurrent.futures import ProcessPoolExecutor
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from avif import rounded, write
from fetch_assets import MODELS
from kit import V
from materials import MATERIALS, groups
import probe
from record import BARE, EDGE, place, record, tiles
from sun import SKY_U, SUN_AZ, SUN_E, SUN_EL

R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
W = R + '/public/world/'
B = R + '/build/world/'
for d in (W, B, R + '/public/tex'):
    os.makedirs(d, exist_ok=True)
yup = lambda p: np.stack([p[..., 0], p[..., 2], -p[..., 1]], -1)
HERO = {'asphalt', 'yakisugi', 'concrete_dirty'}  # 目の前で見る材質だけ、凹凸を 2K で持つ
SMALL = {'food_apple_01', 'lemon', 'sweet_potato', 'yellow_onion'}  # 手のひらより小さい物は、画像も小さくてよい
AZ, EL = np.radians(SUN_AZ), np.radians(SUN_EL)


class Glb:
    def __init__(s):
        s.b = bytearray()
        s.j = dict(
            asset=dict(version='2.0'),
            buffers=[{}],
            bufferViews=[],
            accessors=[],
            meshes=[],
            nodes=[],
            materials=[],
            scenes=[dict(nodes=[])],
            scene=0,
        )

    def acc(s, a, typ, comp, norm=False, target=34962):
        a = np.ascontiguousarray(a)
        s.b += b'\0' * (-len(s.b) % 4)
        s.j['bufferViews'].append(dict(buffer=0, byteOffset=len(s.b), byteLength=a.nbytes, target=target))
        s.b += a.tobytes()
        d = dict(bufferView=len(s.j['bufferViews']) - 1, componentType=comp, count=len(a) if a.ndim > 1 else a.size, type=typ)
        if norm:
            d['normalized'] = True
        if typ == 'VEC3' and comp == 5126:
            d['min'], d['max'] = a.min(0).tolist(), a.max(0).tolist()
        s.j['accessors'].append(d)
        return len(s.j['accessors']) - 1

    def mesh(s, name, mat, pos, nor, uv, uv1, col, tri):
        uv = None if uv is None else uv * (1, -1)
        uv1 = None if uv1 is None else uv1 * (1, -1) + (0, 1)  # glTF の v は下向き
        at = dict(
            POSITION=s.acc(pos.astype(np.float32), 'VEC3', 5126),
            NORMAL=s.acc(nor.astype(np.float32), 'VEC3', 5126),
            COLOR_0=s.acc((np.clip(col, 0, 1) * 255 + 0.5).astype(np.uint8), 'VEC4', 5121, True),
        )
        if uv is not None:
            at['TEXCOORD_0'] = s.acc(uv.astype(np.float32), 'VEC2', 5126)
        if uv1 is not None:
            at['TEXCOORD_1'] = s.acc(uv1.astype(np.float32), 'VEC2', 5126)
        names = [m['name'] for m in s.j['materials']]
        if mat not in names:
            s.j['materials'].append(dict(name=mat))
            names.append(mat)
        s.j['meshes'].append(
            dict(
                name=name,
                primitives=[
                    dict(
                        attributes=at, indices=s.acc(tri.astype(np.uint32).ravel(), 'SCALAR', 5125, target=34963), material=names.index(mat)
                    )
                ],
            )
        )
        s.j['nodes'].append(dict(name=name, mesh=len(s.j['meshes']) - 1))
        s.j['scenes'][0]['nodes'].append(len(s.j['nodes']) - 1)

    def save(s, path):
        s.b += b'\0' * (-len(s.b) % 4)
        s.j['buffers'][0]['byteLength'] = len(s.b)
        j = json.dumps(s.j).encode()
        j += b' ' * (-len(j) % 4)
        with open(path, 'wb') as f:
            f.write(
                struct.pack('<4sII', b'glTF', 2, 28 + len(j) + len(s.b))
                + struct.pack('<I4s', len(j), b'JSON')
                + j
                + struct.pack('<I4s', len(s.b), b'BIN\0')
                + s.b
            )


def trunk_shape(name='tree', cell=0.035, top=3.4, thick=0.045, wide=0.26):
    """木の幹と太い枝の、当たり判定用の形。半径 thick(m) より細い枝と葉は、猫の体重を支えられないので含めない。wide は測れる一番太い半径。戻り値は (三角形, 3, 3)、z 上。"""
    from scipy.spatial import cKDTree

    b = open(R + '/build/props_tree.glb', 'rb').read()
    n = struct.unpack('<I', b[12:16])[0]
    j = json.loads(b[20 : 20 + n])
    raw = b[28 + n :]

    def acc(i):
        a = j['accessors'][i]
        v = j['bufferViews'][a['bufferView']]
        o = v.get('byteOffset', 0) + a.get('byteOffset', 0)
        dt, k = {5126: '<f4', 5125: '<u4', 5123: '<u2'}[a['componentType']], {'SCALAR': 1, 'VEC3': 3}[a['type']]
        return np.frombuffer(raw, dt, a['count'] * k, o).reshape(-1, k)

    mesh = j['meshes'][next(x['mesh'] for x in j['nodes'] if x['name'] == name)]
    Q = []
    for q in mesh['primitives']:
        if not j['materials'][q['material']]['name'].endswith(('trunk', 'branches', 'island_tree_01')):
            continue
        P = acc(q['attributes']['POSITION'])
        I = acc(q['indices']).reshape(-1, 3).astype(int)
        Q.append(np.stack([P[:, 0], -P[:, 2], P[:, 1]], 1)[I])
    Q = np.concatenate(Q)
    N = np.cross(Q[:, 1] - Q[:, 0], Q[:, 2] - Q[:, 0])
    A = np.linalg.norm(N, axis=1)
    ok = A > 1e-9
    Q, N, A = Q[ok], N[ok] / A[ok, None], A[ok]
    # 面にびっしり点を打ち、内側へ進んで向かいの面に出るまでの距離から、その場所の枝の半径を測る
    g = np.random.default_rng(3)
    k = g.choice(len(Q), 500000, p=A / A.sum())
    u = g.random((len(k), 2))
    f = u.sum(1) > 1
    u[f] = 1 - u[f]
    S = Q[k, 0] + (Q[k, 1] - Q[k, 0]) * u[:, :1] + (Q[k, 2] - Q[k, 0]) * u[:, 1:]
    tree = cKDTree(S)
    C = Q.mean(1)
    rad = np.zeros(len(Q))
    for r in np.geomspace(0.004, wide, 34 if wide < 0.3 else 44):
        d, i = tree.query(C - N * 2 * r, workers=-1)
        hit = (rad == 0) & (d < 0.22 * r + 0.004) & ((N[k[i]] * N).sum(1) < -0.35)
        rad[hit] = r
    keep = (rad >= thick) & (Q[:, :, 2].max(1) < top)
    Q = Q[keep]
    # 3.5 cm の升目でまとめて軽くし、根もととつながっている部分だけを残す
    P = Q.reshape(-1, 3)
    _, inv = np.unique(np.floor(P / cell).astype(int), axis=0, return_inverse=True)
    inv = inv.ravel()
    c = np.stack([np.bincount(inv, P[:, a]) / np.bincount(inv) for a in range(3)], 1)
    K = inv.reshape(-1, 3)
    K = K[(K[:, 0] != K[:, 1]) & (K[:, 1] != K[:, 2]) & (K[:, 0] != K[:, 2])]
    _, u = np.unique(np.sort(K, 1), axis=0, return_index=True)
    K = K[u]
    near = cKDTree(c).query_pairs(cell * 2.2, output_type='ndarray')
    lab = np.arange(len(c))
    E = np.concatenate([K[:, [0, 1]], K[:, [1, 2]], near])
    while True:
        m = np.minimum(lab[E[:, 0]], lab[E[:, 1]])
        old = lab.copy()
        np.minimum.at(lab, E[:, 0], m)
        np.minimum.at(lab, E[:, 1], m)
        lab = lab[lab]
        if (lab == old).all():
            break
    root = np.bincount(lab[c[:, 2] < 0.25]).argmax()
    return c[K[lab[K[:, 0]] == root]]


SPLIT = 2.7  # 区画の上下の分け目（m）
CELL = 16.0  # 区画の一辺（m）。視野の外の区画は描かない


def loosen(q):
    """動かせる物 1 つの置き場所。位置と向きは three.js の座標に直し、ほかの値はそのまま渡す。"""
    flat = lambda v: np.round(np.array(v, float), 4).tolist()
    return {
        a: v if isinstance(v, str) else flat(yup(v)) if a in ('p', 'd', 'up') else list(v) if a == 'col' else flat(v) for a, v in q.items()
    }


def spare(g, name, o, k, rec):
    """動かせる物の形を 1 つ、町とは別の部品として書き出す。最初に置いた 1 つ（o）の座標で、頂点の色に色 3 と粗さ、uv に金属かどうかと塗り替える所かを入れる。"""
    B = np.stack([o['d'], np.cross((0, 0, 1), o['d']), (0, 0, 1)])
    P = [q for q in k.merged() if q[2] == name]
    M_ = [MATERIALS[q[0]] for q in P]
    paint = [m['col'] == list(o['color']) for m in M_]
    n = [len(q[3]) for q in P]
    base = np.cumsum([0, *n[:-1]])
    look = [[*map(float, np.sqrt((1, 1, 1) if a else m['col'])), m['rough'][0], m['metal'], int(a)] for m, a in zip(M_, paint)]
    rec.head['spare'] = dict(p=[*map(float, o['p'])], d=[*map(float, o['d'])], mats={q[0]: v for q, v in zip(P, look)})
    col = np.concatenate([np.tile(v[:4], (c, 1)) for v, c in zip(look, n)])
    uv = np.concatenate([np.tile(v[4:], (c, 1)) for v, c in zip(look, n)])
    pos, nor = (np.concatenate([q[i] for q in P]) @ B.T for i in (3, 4))
    pos -= o['p'] @ B.T
    g.mesh('spare|' + name, 'spare', yup(pos), yup(nor), uv * (1, -1), None, col, np.concatenate([q[8] + b for q, b in zip(P, base)]))


# 猫が動かせる小物。どけた後の床を塗り直せるよう、真下の床の色も書き出す（src/play/relight.ts）
MOVES = 'claypot potplant_a potplant_b potplant_c broom stool chair bucket tub trashcan aboard can basket2 box crate_w'.split()


def floors(k, props):
    """置いてある小物ごとに、真下の床の平均の色と、同じ床が続いている向き（2 つまで。その向きの床を写し取って塗る）。"""
    _, AT, PAL = groups()
    T, M_, C = [], [], []
    for mat, lit, part, pos, _, _, _, col, tri in k.merged():
        if lit == 'L' and part == 'main':
            T.append(pos[tri])
            M_.append(np.full(len(tri), AT[mat][1]))
            C.append(col[tri[:, 0], 0])
    T, M_, C = np.concatenate(T), np.concatenate(M_), np.concatenate(C)
    lo, hi = T.min(1), T.max(1)
    P = np.array([q['p'] for q in props])
    out = []
    for p in P:
        near = np.flatnonzero(
            (lo[:, :2] <= p[:2] + 1.2).all(1) & (hi[:, :2] >= p[:2] - 1.2).all(1) & (lo[:, 2] < p[2] + 0.08) & (hi[:, 2] > p[2] - 0.3)
        )
        t = T[near]
        A, U, W = t[:, 0], t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]
        det = U[:, 0] * W[:, 1] - U[:, 1] * W[:, 0]
        flat = np.abs(det) > 1e-9
        near, A, U, W, det = near[flat], A[flat], U[flat], W[flat], det[flat]

        def at(x, y):
            """(x, y) の真下の面の、番号と高さ。"""
            dx, dy = x - A[:, 0], y - A[:, 1]
            u, v = (dx * W[:, 1] - dy * W[:, 0]) / det, (dy * U[:, 0] - dx * U[:, 1]) / det
            z = A[:, 2] + u * U[:, 2] + v * W[:, 2]
            ok = (u >= -1e-6) & (v >= -1e-6) & (u + v <= 1.000001) & (z < p[2] + 0.08) & (z > p[2] - 0.3)
            if not ok.any():
                return -1, 0.0
            i = np.flatnonzero(ok)[np.argmax(z[ok])]
            return near[i], z[i]

        i, z = at(*p[:2])
        if i < 0:
            out.append(((0.2, 0.2, 0.19), []))
            continue
        ways = []
        for q in np.arange(16) * np.pi / 8:
            e, s = V(np.cos(q), np.sin(q)), V(-np.sin(q), np.cos(q))
            hits = [at(*(p[:2] + e * a + s * b)) for a in (0.4, 0.6, 0.85) for b in (-0.18, 0, 0.18)]
            same = sum(j >= 0 and M_[j] == M_[i] and abs(h - z) < 0.01 for j, h in hits)
            d = P[:, :2] - p[:2] - e * 0.6
            crowd = ((np.hypot(*d.T) < 0.35) & (np.abs(P[:, 2] - p[2]) < 0.3)).sum()
            ways.append((same - 3 * crowd, e))
        ways.sort(key=lambda w: -w[0])
        good = [e for n, e in ways if n >= 7]
        # 2 つめは、なるべく反対の向き
        pair = good[:1] + sorted((e for e in good[1:]), key=lambda e: e @ good[0])[:1] if good else []
        row = PAL[M_[i]]
        out.append((np.array(row[9:12]) * (1 + (C[i] * 2 - 1) * row[3]), pair))
    return out


def world():
    import town
    from parts import box_tris

    k = town.build()
    k.pack()
    rec, game = record(k)  # 組み立ての手順と、ゲームが手順から組み立てる町（長さを丸めてある）
    tiles(rec, k)
    g = Glb()
    tri_n = 0
    GR, AT, PAL = groups()
    Q, C_ = {}, {}
    built = {q[:3]: q for q in game.merged()}
    drawn = [q for q in k.merged() if q[2] not in ('proxy', 'bike', 'none')]
    for mat, lit, part, exact, *_ in drawn:
        pos, nor, uv, uv1, col, tri = built[mat, lit, part][3:]
        name, i = AT[mat]
        col = col.copy()
        col[:, 3] = i / 255.0
        key = (name, lit, part)
        q = Q.setdefault(key, [])
        base = sum(len(x[0]) for x in q)
        q.append((pos, nor, uv, uv1, col, tri + base, exact[tri].mean(1)))  # 区画は、丸める前の位置で決める
    # 区画の番号。遊べる範囲は 16 m ごと × 上下 2 段（番号 = 升目 * 2 + 段）、その外は大きな升目で 1 段
    X0, Y0, NX, NY = -48.0, -48.0, 6, 7
    cell = lambda c: np.clip((c[:, 0] - X0) // CELL, 0, NX - 1).astype(int) + NX * np.clip((c[:, 1] - Y0) // CELL, 0, NY - 1).astype(int)
    base = NX * NY * 2
    outer = {}
    OT, OI = [], []

    def number(part, c, split, find=lambda q: outer.setdefault(q, base + len(outer))):
        if part.startswith('main') or part == 'proxy':
            return cell(c) * 2 + ((c[:, 2] >= SPLIT) if split else 0)
        w = 40.0 if part == 'mid' else 95.0
        k_ = np.floor((c[:, 0] + 1000) / w).astype(int) * 1000 + np.floor((c[:, 1] + 1000) / w).astype(int)
        return np.array([find((part, int(v))) for v in k_])

    for mat, lit, part, pos, nor, uv, uv1, col, tri in k.merged():  # 視線をさえぎる面（見える区画の計算に使う）
        if lit == 'L' or mat in ('room', 'curtain', 'shoji', 'mountain'):
            OT.append(yup(pos[tri]))
            OI.append(number(part.split('+')[0], pos[tri].mean(1), False))
    for (name, lit, part), q in Q.items():
        pos, nor, uv, col, tri = (np.concatenate([x[i] for x in q]) for i in (0, 1, 2, 4, 5))
        uv1 = np.concatenate([x[3] for x in q]) if lit == 'L' else None
        p, n = yup(pos), yup(nor)
        idx = number(part, np.concatenate([x[6] for x in q]), lit == 'V')
        for x in np.unique(idx):
            C_.setdefault((name, lit, part.split('+')[0], x), {})[part] = (p, n, uv, uv1, col, tri[idx == x])
    for (name, lit, part, x), L in C_.items():
        for a, b in ((part + '+2', part + '+1'), (part + '+1', part)):  # 細かい部品が少しだけなら、上の段にまとめて描画の回数を減らす
            if a in L and (len(L[a][5]) < 160 or b in L and len(L[b][5]) < 60):
                if b in L:
                    m = len(L[b][0])
                    L[b] = tuple(
                        np.concatenate([L[b][i], L[a][i] + (m if i == 5 else 0)]) if L[b][i] is not None else None for i in range(6)
                    )
                else:
                    L[b] = L[a]
                del L[a]
        for q, (p, n, uv, uv1, col, t) in L.items():
            u, first, inv = np.unique(t, return_index=True, return_inverse=True)
            order = np.argsort(first)  # 頂点は、三角形に初めて出てくる順に並べる
            u, inv = u[order], np.argsort(order)[inv.ravel()]
            g.mesh(
                f'{name}|{lit}|{q}|{x}',
                name,
                p[u],
                n[u],
                None if name in BARE else uv[u],
                None if uv1 is None else uv1[u],
                col[u],
                inv.reshape(-1, 3),
            )
            tri_n += len(t)
    # 丸めたために区画の境目を越える三角形は、元の区画を添える
    moved, first = [], 0
    for mat, lit, part, exact, *_, tri in drawn:
        was = number(part, exact[tri].mean(1), lit == 'V')
        now = number(part, built[mat, lit, part][3][tri].mean(1) + EDGE, lit == 'V', lambda q: outer.get(q, 0))
        moved += [[int(first + i), int(was[i])] for i in np.flatnonzero(was != now)]
        first += len(tri)
    spare(g, 'bike', k.loose['bike'][0], game, rec)
    OT, OI = np.concatenate(OT).astype(np.float32), np.concatenate(OI).astype(np.int32)
    with open(R + '/build/occluders.bin', 'wb') as f:
        f.write(np.array([len(OT)], np.int32).tobytes())
        f.write(OT.tobytes())
        f.write(OI.tobytes())
    g.save(R + '/build/world.glb')
    info = {}
    for f in ('props_tree', 'props_small'):
        info.update(json.load(open(f'{R}/build/{f}.json')))
    W_, H_ = k.atlas
    SL, IN = [], []
    for i, t in enumerate(k.tiles):
        c = t['chart']
        SL.append(
            dict(
                A=yup(t['A']).tolist(),
                eu=yup(t['eu']).tolist(),
                es=yup(t['es']).tolist(),
                n=yup(t['n']).tolist(),
                du=t['du'],
                c=AT[t['mat']][1],
                lm=[float(k.at[c][0]) / W_, float(k.at[c][1]) / H_, float(k.px[c][0]) / W_, float(k.px[c][1]) / H_],
            )
        )
        IN.append(np.column_stack([t['us'], np.full(len(t['us']), i)]))
    IN = np.concatenate(IN).astype(np.float32)
    tags = sorted({c[1] for c in k.col} | {'metal', 'soil', 'wood', 'concrete', 'plant', 'bark'})
    CT = [yup(c[0]) for c in game.col]
    CG = [np.full(len(c[0]), tags.index(c[1]), np.uint8) for c in k.col]
    climb = list(k.climb)
    solid = dict(
        ac1='metal',
        ac2='metal',
        planter1='wood',
        planter2='wood',
        crate_y='metal',
        crate_r='metal',
        crate_w='wood',
        bucket='wood',
        tub='wood',
        trashcan='metal',
        stool='wood',
        box='wood',
        claypot='concrete',
        potplant_a='concrete',
        potplant_b='concrete',
        bench='wood',
        chair='metal',
        aboard='wood',
    )
    P, trunk = (
        [],
        {
            n: trunk_shape(n, *a)
            for n, a in dict(tree=(0.035, 3.4, 0.045, 0.26), zelk=(0.055, 6.2, 0.055, 0.36), kusu=(0.09, 7.6, 0.075, 1.3)).items()
        },
    )
    MV = [p for p in k.props if p['n'] in MOVES]
    GROUND = {id(p): f for p, f in zip(MV, floors(k, MV))}
    shapes = {}
    print('幹の三角形', {n: len(t) for n, t in trunk.items()})
    for p in k.props:
        n = p['n']
        q = dict(n=n, p=yup(np.array(p['p'])).round(4).tolist(), r=round(p['r'], 4), s=round(p['s'], 4))
        P.append(q)
        if n in MOVES:
            c, ways = GROUND[id(p)]
            q['g'] = [round(float(v), 4) for v in c]
            q['w'] = [[round(float(e[0]), 3), round(-float(e[1]), 3)] for e in ways]
        if not p['solid'] or not (n in solid or n[:4] == 'rock' or n in trunk):
            continue
        lo, hi = np.array(info[n]['lo']), np.array(info[n]['hi'])
        tag = solid.get(n, 'concrete' if n[:4] == 'rock' else 'bark')
        if n in trunk:
            t = trunk[n]
        else:
            if n == 'potplant_a':
                lo, hi = lo * (0.7, 0.7, 1), hi * (0.7, 0.7, 0.39)
            if n == 'potplant_b':
                lo, hi = lo * (0.6, 0.6, 1), hi * (0.6, 0.6, 0.40)
            if n[:4] == 'rock':
                lo, hi = lo * (0.72, 0.72, 0), hi * (0.72, 0.72, 0.86)
            if n in ('bench', 'chair'):
                z = p['seat'] or (0.65 if n == 'bench' else 0.43)  # 座面の高さ
                t = np.concatenate([box_tris(lo, (hi[0], hi[1], z)), box_tris((lo[0], hi[1] - 0.10, z), hi)])
            elif n == 'aboard':
                a = [np.array([x, y, 0.0]) for x, y in ((lo[0], lo[1]), (hi[0], lo[1]), (hi[0], hi[1]), (lo[0], hi[1]))]
                u, v = np.array([lo[0], 0, hi[2]]), np.array([hi[0], 0, hi[2]])
                t = np.array([[a[0], a[1], v], [a[0], v, u], [a[2], a[3], u], [a[2], u, v], [a[0], u, a[3]], [a[1], a[2], v]])
            else:
                t = box_tris(lo, hi)
        t = place(rec, shapes, (n, p['seat']), t, tag, p['p'], p['r'], p['s'])
        q['c'] = [sum(map(len, CT)), len(t)]  # この小物の当たり判定。三角形の、はじめの番号と枚数
        CT.append(yup(t))
        CG.append(np.full(len(t), tags.index(tag), np.uint8))
    CT, CG = np.concatenate(CT).astype(np.float32), np.concatenate(CG)
    L = town.LIMIT
    cells = dict(x0=X0, y0=Y0, nx=NX, ny=NY, d=CELL, split=SPLIT)
    rec.head |= dict(tags=tags, cells=cells, outer=[*outer], moved=moved)
    rec.write(B + 'town.bin')
    with open(R + '/build/geo.bin', 'wb') as f:
        f.write(IN.tobytes())
        f.write(CT.tobytes())
        f.write(CG.tobytes())
    json.dump(
        dict(
            limit=dict(x0=L['x0'], x1=L['x1'], z0=-L['y1'], z1=-L['y0']),
            slopes=SL,
            tiles=len(IN),
            col=len(CT),
            tags=tags,
            props=P,
            propInfo={
                n: dict(
                    plant=v['plant'], h=v['hi'][2], r=float(np.hypot(*np.maximum(np.abs(v['lo'][:2]), v['hi'][:2]))), lod=n + '_l' in info
                )
                for n, v in info.items()
            },
            groups=GR,
            palette=PAL,
            kawara=[MATERIALS['kawara']['m'], MATERIALS['kawara']['nor']],
            climb=[yup(np.array(q)).round(3).tolist() for q in climb],
            roofs=[dict(name=q['name'], x0=q['x0'], x1=q['x1'], z0=-q['y1'], z1=-q['y0'], y=round(q['z'], 3)) for q in k.roofs],
            cells=dict(**cells, n=base + len(outer)),
            loose={n: [loosen(q) for q in L] for n, L in k.loose.items()},
            scatter=[dict(kind=s['kind'], x0=s['x0'], x1=s['x1'], z0=-s['y1'], z1=-s['y0'], y=s.get('z', 0.0)) for s in k.scatter],
            sun=dict(dir=yup(np.array([np.sin(AZ) * np.cos(EL), np.cos(AZ) * np.cos(EL), np.sin(EL)])).tolist(), E=list(SUN_E)),
        ),
        open(B + 'world.json', 'w'),
    )
    print(
        '三角形',
        tri_n,
        '描画単位',
        len(g.j['meshes']),
        '組',
        len(GR),
        '当たり',
        len(CT),
        '足がかり',
        len(climb),
        'glb MB',
        round(os.path.getsize(R + '/build/world.glb') / 1e6, 1),
        'ライトマップ 縮小',
        round(k.scale, 3),
        '充填',
        round(k.fill, 3),
    )


def texels(w, h):
    """焼いた光の絵のうち、町の面が読む画素。となりの画素と混ぜて読むので、1 画素ずつ広げておく。行は、焼いた物と同じ下から上の順。"""
    import town

    k = town.build()
    k.pack()
    im = Image.new('L', (w, h))
    d = ImageDraw.Draw(im)
    for _, lit, _, _, _, _, uv1, _, tri in k.merged():
        if lit == 'L':
            for t in (uv1[tri] * (w, h) - 0.5).reshape(-1, 6).tolist():
                d.polygon(t, 255, 255)
    return np.asarray(im.filter(ImageFilter.MaxFilter(3))) > 0


def spread(a, used):
    """used でない画素を、まわりの値からなだらかに埋める。半分に縮めながら平均し、広げながら戻す。"""

    def half(p):
        return p.reshape(p.shape[0] // 2, 2, p.shape[1] // 2, 2, -1).sum((1, 3))

    steps = [(a * used[..., None], used[..., None].astype(np.float32))]
    while not any(n % 2 for n in steps[-1][0].shape[:2]):
        value, weight = steps[-1]
        count = half(weight)
        steps.append((half(value * weight) / np.maximum(count, 1), np.minimum(count, 1)))
    value, weight = steps.pop()
    out = np.where(weight > 0, value, value.sum((0, 1)) / max(weight.sum(), 1))
    for value, weight in reversed(steps):
        h, w = value.shape[:2]
        wide = np.dstack([np.asarray(Image.fromarray(out[..., c]).resize((w, h), Image.BILINEAR)) for c in range(3)])
        out = np.where(weight > 0, value, wide)
    return out


def light():
    a = np.load(R + '/build/lm.npy').astype(np.float32)
    top = float(np.percentile(a[a > 0], 99.95))
    # 面のない所は黒く、そのままでは境目を描くのに容量を取るので、埋めておく
    q = spread(np.sqrt(np.clip(a / top, 0, 1)) * 255, texels(a.shape[1], a.shape[0]))[::-1]
    # 使う画素の圧縮の誤差は、255 段階の 1.2。画質 64 まで下げると、日かげの塗り壁の薄い色むらが目立ち始める
    Image.fromarray(rounded(q)).save(W + 'lm.avif', quality=70, speed=3, subsampling='4:4:4', advanced=dict(tune='psnr'))
    z = np.load(R + '/build/probe.npz')
    E = z['E'].astype(np.float32)
    n = z['n']
    o, d = z['o'], float(z['d'])
    ok = z['ok'][:, ::-1].transpose(1, 2, 0)
    # 6 方向 -> 平均 + 傾き。three の軸 (x, z, -y) の順に並べ替える
    c0 = E.mean(3)
    cx, cy, cz = (E[..., 0, :] - E[..., 1, :]) / 2, (E[..., 4, :] - E[..., 5, :]) / 2, -(E[..., 2, :] - E[..., 3, :]) / 2
    T = np.stack([c0, cx, cy, cz], -1)  # [x, y, z, rgb, 4]
    T = T[:, ::-1].transpose(3, 1, 2, 0, 4)  # rgb, three の z, y(高さ), x, 4
    data, back = probe.pack(T, ok)
    with open(B + 'probe.bin', 'wb') as f:
        f.write(data)
    off = np.abs(back - T)[:, ok].max((0, 2)) / (T[1, ok, 0] + probe.DARK)
    org = [float(o[0]), float(o[2]), -float(o[1] + d * (n[1] - 1))]
    high = E[:, :, -1, 4][z['ok'][:, :, -1]].mean(0)  # 空の明るさ。いちばん上の段の、上を向いた面の平均（建物の中の点は除く）
    json.dump(
        dict(lmScale=top, probe=dict(o=org, d=d, n=[int(n[0]), int(n[2]), int(n[1])]), sky=high.tolist()),
        open(W + 'light.json', 'w'),
    )
    print('lm 最大', top, 'avif MB', os.path.getsize(W + 'lm.avif') / 1e6)
    print(
        '光の格子 使う点',
        round(ok.mean(), 3),
        '明るさに対する誤差 平均',
        round(off.mean(), 4),
        '99%',
        round(float(np.percentile(off, 99)), 4),
    )


def prop_textures():
    """小物: _c = 色×陰 + 透過、_n = 凹凸 XY + 粗さ + 金属。"""
    out = []
    for m in sorted(MODELS):
        j = json.load(open(f'{R}/assets/models/{m}/{m}.gltf'))
        im = lambda t: f'{R}/assets/models/{m}/{j["images"][j["textures"][t["index"]]["source"]]["uri"]}'
        for q in j['materials']:
            out.append(
                (
                    q['name'],
                    q.get('alphaMode', 'OPAQUE'),
                    im(q['pbrMetallicRoughness']['baseColorTexture']) if 'baseColorTexture' in q['pbrMetallicRoughness'] else None,
                    im(q['pbrMetallicRoughness']['metallicRoughnessTexture'])
                    if 'metallicRoughnessTexture' in q['pbrMetallicRoughness']
                    else None,
                    im(q['normalTexture']) if 'normalTexture' in q else None,
                )
            )
    return out


def read_hdr(path):
    b = open(path, 'rb').read()
    i = b.index(b'\n\n') + 2
    e = b.index(b'\n', i)
    q = b[i:e].split()
    h, w = int(q[1]), int(q[3])
    d = np.frombuffer(b, np.uint8, offset=e + 1)
    o = np.empty((h, w, 4), np.uint8)
    p = 0
    for y in range(h):
        p += 4
        for c in range(4):
            x = 0
            while x < w:
                n = int(d[p])
                p += 1
                if n > 128:
                    o[y, x : x + n - 128, c] = d[p]
                    x += n - 128
                    p += 1
                else:
                    o[y, x : x + n, c] = d[p : p + n]
                    x += n
                    p += n
    return np.ldexp(o[..., :3].astype(np.float32), (o[..., 3].astype(int) - 136)[..., None])


def sky():
    """太陽を町の向きに合わせて回し、空（上半分）の絵を作る。映り込み用の空は、起動時にこの絵を縮めて作る（src/render/reflection.ts）。"""
    s = np.array([np.sin(AZ) * np.cos(EL), np.sin(EL), -np.cos(AZ) * np.cos(EL)])
    us = np.arctan2(s[2], s[0]) / (2 * np.pi) + 0.5
    a = read_hdr(R + '/assets/sky/sky_4k.hdr')
    a = a[: a.shape[0] // 2 + 16]
    k = (us - SKY_U) * a.shape[1]
    i = int(np.floor(k))
    f = k - i
    a = np.roll(a, i, 1) * (1 - f) + np.roll(a, i + 1, 1) * f
    top = 9.0  # src/render/reflection.ts の BRIGHTEST と同じ値
    g = np.random.default_rng(1)
    Image.fromarray(np.clip(np.sqrt(np.clip(a / top, 0, 1)) * 255 + g.uniform(0, 1, a.shape), 0, 255).astype(np.uint8)).save(
        W + 'sky.webp', quality=93, method=4
    )
    print('sky MB', os.path.getsize(W + 'sky.webp') / 1e6, a.shape)


def bleed(c, a):
    """透過の外側へ色を広げ、縁が白くならないようにする。"""
    from scipy.ndimage import uniform_filter

    w = (a > 0.5).astype(np.float32)
    o, z = c * w[..., None], w
    img = lambda x: uniform_filter(x.astype(np.float32), 7, mode='wrap')
    for _ in range(6):
        s = np.dstack([img(o[..., i]) for i in range(3)])
        q = img(z)
        new = (z == 0) & (q > 1e-4)
        o = o.copy()
        z = z.copy()
        o[new] = s[new] / q[new][:, None]
        z[new] = 1
    return np.where(z[..., None] > 0, o, c[w > 0].mean(0) if w.any() else c)


def prop_png(m, s):
    """小物の絵を、町の材質と同じ組に詰め替える。"""
    name, _, col, arm, nor = m
    n = (1024 if s == '_c' else 512) // (4 if name in SMALL else 1)
    op = lambda f, md: np.asarray(Image.open(f).convert(md).resize((n, n), Image.LANCZOS), np.float32) / 255
    if s == '_c':
        c = op(col, 'RGBA').copy() if col else np.full((n, n, 4), 0.5, np.float32)
        ao = op(arm, 'RGB')[..., :1] if arm else 1.0
        c[..., 3] = 1.0
        al = f'{R}/assets/alpha/{name}.png'
        if name.startswith('exterior_aircon') and name.endswith('_02'):
            c[..., :3] = 0.16
        c[..., :3] *= 0.45 + 0.55 * ao
        if os.path.exists(al):
            c[..., 3] = op(al, 'L')
            c[..., :3] = bleed(c[..., :3], c[..., 3])
        return c
    x = op(nor, 'RGB') if nor else np.full((n, n, 3), 0.5, np.float32)
    r = op(arm, 'RGB') if arm else np.full((n, n, 3), 0.7, np.float32)
    return np.dstack([x[..., 0], x[..., 1], r[..., 1], r[..., 2] if arm else x[..., 0] * 0])


def one_texture(job):
    """1 つの材質の絵を書き出す。 _c = 色、_a = 粗さか透過、_n = 凹凸の x と y（縦に積む）、_m = 陰。
    色と粗さ、凹凸の x と y は互いに似ていないので、別々の灰色の絵にした方が、軽くて正確になる。小物の絵は、原本だけを作る（書き出すのは skins.py）。"""
    m, s = job
    if not isinstance(m, str):
        Image.fromarray((np.clip(prop_png(m, s), 0, 1) * 255 + 0.5).astype(np.uint8)).save(f'{R}/build/tex/p_{m[0]}{s}.png')
        return ''
    out = f'{R}/public/tex/{m}'
    im = Image.open(f'{R}/build/tex/{m}{s}.png')
    if s == '_n' and m not in HERO and im.width > 1024:
        im = im.resize((1024, 1024), Image.LANCZOS)
    a = np.asarray(im)
    ch = [a[..., i] for i in range(a.shape[2])]
    if s == '_n':
        log = [write(ch[2], f'{out}_m.avif', 0.45, 1.0), write(np.vstack(ch[:2]), f'{out}_n.avif', 0.25, 0.8)]
    else:
        log = [write(ch[3], f'{out}_a.avif', 0.4, 0.8)] if ch[3].min() < 250 else []
        log.append(write(a[..., :3], f'{out}_c.avif', 0.32, 1.5))
    return '\n'.join(filter(None, log))


def tex():
    read = lambda name: set(json.load(open(f'{R}/src/render/{name}.json')))
    # 写真を丸ごと配らない材質。写真の一部から作る物（quilt.py）、計算だけで作る物（made.py）、色と凹凸だけを配る物（guess.py）
    built = read('quilts') | read('made') | read('guesses')
    walls = sorted({m['tex'] for m in MATERIALS.values() if m['tex']} - built | {'moss'})
    props = {q[0]: q for q in prop_textures() if q[0] != 'metal_trash_can_rust'}.values()
    jobs = [(m, s) for m in [*walls, *props] for s in ('_c', '_n') if (m, s) != ('moss', '_n')]
    with ProcessPoolExecutor() as ex:
        lines = []
        for line in ex.map(one_texture, jobs):
            if line:
                print(line, flush=True)
                lines += line.split('\n')
    print('tex', len(jobs), '合格の線に届かない絵:', ' '.join(t.split()[1] for t in lines if t[0] == '×') or 'なし')


if __name__ == '__main__':
    dict(world=world, light=light, sky=sky, tex=tex)[sys.argv[1]]()
