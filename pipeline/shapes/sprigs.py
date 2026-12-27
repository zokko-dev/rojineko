"""木の葉と小枝を、「かけらの型」と「置き方」に分ける。元の素材は、数十種類の小さな形を、向きと大きさを変えて何万回も置いて作ってある。
uv run --with numpy --with scipy --with pillow pipeline/shapes/sprigs.py
assets/models/ と build/props_tree.json -> build/shapes/sprigs.json と、葉の絵の見える所の表 build/shapes/*.alpha（読むのは cuts.mjs と build.mjs）

- 島: 三角形でつながったひとまとまり。同じ形の島を集めて、型にする。
- 小枝: ファイルの中で続けて並び、互いの置き方がいつも同じ島の並び。小枝ごとに 1 つの置き方を書けば、中の島の置き方も決まる。
- かけら: 頂点の番号でつながったひとまとまり。1 つの島が、いくつかのかけらに分かれていることがある。props.py は、葉を選ぶ・拡大するのを、かけらごとに行う。
"""

import collections, json, os
import numpy as np, scipy.sparse as sp
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree

R = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
KINDS = {5121: '<u1', 5123: '<u2', 5125: '<u4', 5126: '<f4'}


def primitives(name, paint='TEXCOORD_0'):
    """素材の、材質ごとの形。paint は、絵の座標の組。"""
    folder = f'{R}/assets/models/{name}/'
    j = json.load(open(f'{folder}{name}.gltf'))
    raw = open(folder + j['buffers'][0]['uri'], 'rb').read()

    def column(i):
        a = j['accessors'][i]
        v = j['bufferViews'][a['bufferView']]
        k = dict(SCALAR=1, VEC2=2, VEC3=3, VEC4=4)[a['type']]
        return np.frombuffer(raw, KINDS[a['componentType']], a['count'] * k, v.get('byteOffset', 0) + a.get('byteOffset', 0)).reshape(-1, k)

    for m in j['meshes']:
        for p in m['primitives']:
            a = {k: column(v) for k, v in p['attributes'].items()}
            yield (
                j['materials'][p['material']]['name'],
                a['POSITION'].astype(float),
                a['NORMAL'].astype(float),
                a[paint if paint in a else 'TEXCOORD_0'].astype(float),
                column(p['indices']).reshape(-1, 3).astype(int),
            )


def groups(n, tris):
    """番号でつながった組。組の番号は、いちばん小さい頂点の順。"""
    e = np.concatenate([tris[:, :2], tris[:, 1:]])
    c, lab = connected_components(sp.coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), (n, n)), directed=False)
    first = np.full(c, n)
    np.minimum.at(first, lab, np.arange(n))
    rank = np.empty(c, int)
    rank[np.argsort(first)] = np.arange(c)
    return c, rank[lab]


def fit(X):
    """X[0] を回して拡大して動かし、X のそれぞれに重ねる。戻り値は 拡大率・回転（行が軸）・位置・残ったずれ。"""
    mid = X.mean(1, keepdims=True)
    Y = X - mid
    U, S, V = np.linalg.svd(np.einsum('ka,mkb->mab', Y[0], Y))
    flip = np.sign(np.linalg.det(U @ V))
    U[:, :, 2] *= flip[:, None]
    S[:, 2] *= flip
    turn = U @ V
    s = S.sum(1) / (Y[0] ** 2).sum()
    off = Y - s[:, None, None] * np.einsum('ka,mab->mkb', Y[0], turn)
    return s, turn, mid[:, 0], np.linalg.norm(off, axis=2)


def islands(P, UV, tris):
    """島ごとの型と置き方を、ファイルの順に返す。"""
    place = np.unique(P.astype(np.float32), axis=0, return_inverse=True)[1].ravel()
    c, lab = groups(place.max() + 1, place[tris])
    lab = lab[place]
    order = np.argsort(lab, kind='stable')
    many = np.bincount(lab)
    start = np.r_[0, np.cumsum(many)]
    alike = collections.defaultdict(list)
    for i in range(c):
        v = order[start[i] : start[i + 1]]
        alike[many[i], np.round(UV[v], 4).tobytes()].append(i)
    kind, s, turn, at = np.empty(c, int), np.empty(c), np.empty((c, 3, 3)), np.empty((c, 3))
    types = []
    for _, L in sorted(alike.items(), key=lambda x: -len(x[1])):
        L = np.array(L)
        X = np.stack([P[order[start[i] : start[i + 1]]] for i in L])
        while len(L):
            a, b, d, off = fit(X)
            ok = off.max(1) < 1.5e-3 * np.linalg.norm(X - X.mean(1, keepdims=True), axis=2).max(1)
            kind[L[ok]], s[L[ok]], turn[L[ok]], at[L[ok]] = len(types), a[ok], b[ok], d[ok]
            types.append(order[start[L[0]] : start[L[0] + 1]])
            L, X = L[~ok], X[~ok]
    first = np.array([order[start[i]] for i in range(c)])
    o = np.argsort(first, kind='stable')
    return types, kind[o], s[o], turn[o], at[o], [order[start[i] : start[i + 1]] for i in o]


def chains(kind, s, turn, at, size, least=8):
    """続いた島のうち、前の島から見た置き方が何度もくり返される所をつなぐ。戻り値は、小枝のはじめの島の番号。"""
    i = np.arange(len(kind) - 1)
    ds = s[1:] / s[:-1]
    dr = np.einsum('nab,ncb->nac', turn[1:], turn[:-1])
    dt = np.einsum('nb,nab->na', at[1:] - at[:-1], turn[:-1]) / s[:-1, None]
    F = np.column_stack([dt / size * 8, np.log(ds) * 10, dr.reshape(-1, 9) * 3])
    link = np.zeros(len(i), bool)
    pairs = collections.defaultdict(list)
    for x in i:
        pairs[kind[x], kind[x + 1]].append(x)
    for L in pairs.values():
        if len(L) < least:
            continue
        L = np.array(L)
        link[L] = [len(z) >= least for z in cKDTree(F[L]).query_ball_point(F[L], 0.06)]
    return np.r_[0, np.flatnonzero(~link) + 1, len(kind)]


def quaternion(m):
    """回転（行が軸）→ 四元数 (w, x, y, z)。"""
    from scipy.spatial.transform import Rotation

    x, y, z, w = Rotation.from_matrix(np.swapaxes(m, 1, 2)).as_quat().T
    return np.stack([w, x, y, z], 1)


def sprigs(name, part, scale, choose):
    """choose は、かけらの大きさ（頂点の数）の列から、どの段まで使うか（0 は使わない、1 は近くだけ、2・3 は遠くでも）を決める関数。"""
    _, P, N, UV, tris = next(q for q in primitives(name) if part in q[0])
    types, kind, s, turn, at, members = islands(P, UV, tris)
    c, frag = groups(len(P), tris)
    level = choose(np.bincount(frag))
    size = np.median([np.linalg.norm(P[v] - P[v].mean(0), axis=1).max() for v in types])
    ends = chains(kind, s, turn, at, 2 * size)

    # 型をかけらに分ける。頂点の順は島によって入れ替わる（同じ所に重なる点がある）ので、面の位置の組でそろえる
    owner = np.full(len(P), -1)
    slot = np.full(len(P), -1)
    for i, v in enumerate(members):
        owner[v] = i
        spot = np.unique(np.round(P[types[kind[i]]], 7), axis=0, return_inverse=True)[1].ravel()
        slot[v] = spot
    of = owner[tris[:, 0]]
    order = np.argsort(of, kind='stable')
    start = np.r_[0, np.cumsum(np.bincount(of, minlength=len(members)))]
    keys = np.sort(slot[tris], 1) @ [1 << 40, 1 << 20, 1]
    pieces, parts, table = [], [], []
    for k, v in enumerate(types):
        i = owner[v[0]]
        f = order[start[i] : start[i + 1]]
        ids, own = np.unique(frag[tris[f, 0]], return_inverse=True)
        mid = P[v].mean(0)
        parts.append([])
        for q in range(len(ids)):
            u, idx = np.unique(tris[f[own == q]], return_inverse=True)
            whole = np.flatnonzero(frag == ids[q])  # かけらの中心は、頂点の平均
            parts[-1].append(len(pieces))
            pieces.append(
                dict(
                    pos=((P[u] - mid) * scale).round(7).ravel().tolist(),
                    nor=N[u].round(4).ravel().tolist(),
                    uv=UV[u].round(6).ravel().tolist(),
                    index=idx.ravel().tolist(),
                    mid=((P[whole].mean(0) - mid) * scale).round(7).tolist(),
                )
            )
        table.append(dict(zip(keys[f].tolist(), own.ravel().tolist())))

    def levels(i):
        """島の中の、かけらごとの段。"""
        got = [0] * len(parts[kind[i]])
        for f in order[start[i] : start[i + 1]]:
            q = table[kind[i]].get(int(keys[f]))
            if q is not None:
                got[q] = int(level[frag[tris[f, 0]]])
        return got

    Q = quaternion(turn)
    kinds, twigs, relative = {}, [], []
    for a, b in zip(ends[:-1], ends[1:]):
        use = [levels(i) for i in range(a, b)]
        if not any(map(any, use)):
            continue
        sign = tuple(kind[a:b].tolist())
        if sign not in kinds:
            kinds[sign] = len(kinds)
            j = np.arange(a, b)
            relative.append(
                dict(
                    type=list(sign),
                    s=(s[j] / s[a]).round(6).tolist(),
                    q=quaternion(np.einsum('nab,cb->nac', turn[j], turn[a])).round(7).tolist(),
                    t=((at[j] - at[a]) @ turn[a].T / s[a] * scale).round(7).tolist(),
                )
            )
        twigs.append([kinds[sign], *(at[a] * scale).round(6).tolist(), *Q[a].round(6).tolist(), round(float(s[a]), 6), sum(use, [])])
    print(
        name, part, '島', len(kind), '型', len(types), 'かけらの型', len(pieces), '小枝', len(twigs), '/', len(ends) - 1, '種類', len(kinds)
    )
    return dict(pieces=pieces, types=parts, kinds=relative, twigs=twigs)


def leafy(*n):
    """葉は、乱数で n 個を選ぶ。近く・遠く・もっと遠くの数。props.py と同じ乱数なので、選ぶ葉も同じになる。"""

    def choose(sizes):
        g = np.random.default_rng(1).random(len(sizes))
        return sum((g < k / len(sizes)).astype(int) for k in n)

    return choose


def biggest(*n):
    """枝は、大きい順に n 個を選ぶ。"""

    def choose(sizes):
        o = np.sort(sizes)[::-1]
        return sum((sizes >= o[min(len(o) - 1, k)]).astype(int) for k in n)

    return choose


def visible(name):
    """葉の絵の、見える所が 1 の表。"""
    from PIL import Image

    return (np.asarray(Image.open(f'{R}/assets/alpha/{name}.png').convert('L')) > 0.42 * 255).astype(np.uint8)


if __name__ == '__main__':
    os.makedirs(R + '/build/shapes', exist_ok=True)
    # 葉の数・拡大・枝の数は、props.py の P に書いてある物を使う
    info = json.load(open(R + '/build/props_tree.json'))
    out = {}
    for name, source, leaf in (
        ('tree', 'jacaranda_tree', 'jacaranda_tree_leaves'),
        ('kusu', 'island_tree_01', 'island_tree_01_leaves'),
        ('zelk', 'tree_small_02', 'tree_small_02_leaves'),
    ):
        steps = [info[n]['tree'] for n in (name, f'{name}_l', 'tree_far' if name == 'tree' else f'{name}_f')]
        out[name] = sprigs(source, 'leaves', steps[0]['k'], leafy(*(t['n'] for t in steps))) | dict(grow=[t['ls'] for t in steps])
        visible(leaf).tofile(f'{R}/build/shapes/{name}.alpha')
        if name == 'kusu':
            out['kusu_twigs'] = sprigs(source, 'branches', steps[0]['k'], biggest(*(t['br'] for t in steps)))
    json.dump(out, open(R + '/build/shapes/sprigs.json', 'w'))
