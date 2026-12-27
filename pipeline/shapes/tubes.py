"""枝を「中心の点の列と太さ」に直し、残す輪を選ぶ。
uv run --with numpy --with scipy pipeline/shapes/tubes.py   assets/models/ と build/props_tree.glb -> build/shapes/tubes.json（読むのは pipeline/shapes/build.mjs）

元の枝は、輪を並べて面を張った管でできている。頂点を送る代わりに、輪の中心と半径だけを送り、手元で管を張り直す。
幹に近い太い枝は、断面のゆがみが見えるので、管にしない（build/props_tree.glb の三角形のまま送る）。
"""

import json, sys
import numpy as np
from scipy.spatial import cKDTree
from sprigs import R, groups, primitives

# n 角形の頂点までの長さ。まわりの長さ（どこから見ても、見える幅の平均）が、半径 1 の円と同じになる値
REACH = {n: np.pi / n / np.sin(np.pi / n) for n in range(3, 13)}
# 円との、面どうしのずれの平均
OFF = {}
for n in REACH:
    a = np.linspace(-np.pi / n, np.pi / n, 201)
    OFF[n] = float(np.abs(REACH[n] * np.cos(np.pi / n) / np.cos(a) - 1).mean())


def rings(X, along, gap=1e-4, sides=3):
    """頂点を、管に沿う座標 along の近い（差が gap 以下の）ものどうしで輪に分ける。戻り値は (輪の中心, 半径, 座標)。半径は、同じ太さに見える円の半径。"""
    o = np.argsort(along, kind='stable')
    X, along = X[o], along[o]
    cuts = np.r_[0, np.flatnonzero(np.diff(along) > gap) + 1, len(along)]
    out = []
    for a, b in zip(cuts[:-1], cuts[1:]):
        P = np.unique(X[a:b].round(6), axis=0)
        if len(P) < sides:
            continue
        c = P.mean(0)
        out.append((*c, np.linalg.norm(P - c, axis=1).mean() / REACH[min(12, len(P))], along[a]))
    return np.array(out)


def chords(G):
    """輪 i から j まで真っすぐ張ったときの、間の輪のずれの合計（面積で重み付け）。"""
    C, r = G[:, :3], G[:, 3]
    M = len(G)
    seg = np.linalg.norm(np.diff(C, axis=0), axis=1)
    long = (np.r_[seg, 0] + np.r_[0, seg]) / 2
    E = np.zeros((M, M))
    for i in range(M):
        for j in range(i + 2, M):
            k = np.arange(i + 1, j)
            d = C[j] - C[i]
            t = np.clip((C[k] - C[i]) @ d / max(d @ d, 1e-12), 0, 1)
            off = np.linalg.norm(C[k] - C[i] - t[:, None] * d, axis=1) + np.abs(r[k] - r[i] - t * (r[j] - r[i]))
            E[i, j] = (off * r[k] * long[k]).sum() * 2 * np.pi
    return E, float((r * long).sum() * 2 * np.pi)


def choices(G, most=12):
    """残す輪の数 m ごとに、ずれのいちばん小さい選び方。"""
    E, area = chords(G)
    M = len(G)
    best = {2: (E[0], np.zeros(M, int))}
    out = {2: (E[0, M - 1], [0, M - 1])}
    trail = {2: np.zeros(M, int)}
    cost = E[0].copy()
    for m in range(3, min(most, M) + 1):
        table = cost[:, None] + np.where(np.arange(M)[:, None] < np.arange(M), E, np.inf)
        trail[m] = table.argmin(0)
        cost = table.min(0)
        path = [M - 1]
        for q in range(m, 2, -1):
            path.append(int(trail[q][path[-1]]))
        out[m] = (cost[M - 1], [0, *sorted(set(path) - {0})])
    return out, area


def share(options, budget):
    """三角形の合計を budget に収めて、ずれの合計がいちばん小さくなる組み合わせ。options は、管ごとの (三角形, ずれ, 中身) の一覧。"""
    lo, hi = 0.0, 1e3
    for _ in range(60):
        k = np.sqrt(max(lo, 1e-12) * hi)
        pick = [min(o, key=lambda q: q[1] + k * q[0]) for o in options]
        if sum(q[0] for q in pick) > budget:
            lo = k
        else:
            hi = k
    return [min(o, key=lambda q: q[1] + hi * q[0]) for o in options]


def ways(G, sides, most):
    """管 1 本の、角の数と輪の数の組み合わせごとの (三角形, ずれ, (角の数, 残す輪))。断面が角ばるのは、折れ曲がりより目につくので、重く数える。"""
    cut, area = choices(G, most)
    round_ = (G[:, 3] * np.linalg.norm(np.gradient(G[:, :3], axis=0), axis=1)).sum() * 2 * np.pi * G[:, 3].mean()
    return [(2 * n * (m - 1), e + 1.5 * OFF[n] * round_, (n, keep)) for m, (e, keep) in cut.items() for n in sides]


def whole(name, scale, paint, axis, least):
    """枝のかけら（大きい順に least 番めまで）の、輪の列と、元の頂点。"""
    _, P, _, UV, tris = next(q for q in primitives(name, paint) if 'branches' in q[0])
    P = P * scale
    c, lab = groups(len(P), tris)
    many = np.bincount(lab)
    o = np.argsort(lab, kind='stable')
    start = np.r_[0, np.cumsum(many)]
    least = np.sort(many)[::-1][min(c - 1, least)]
    out = []
    for i in np.flatnonzero(many >= least):
        v = o[start[i] : start[i + 1]]
        out.append((rings(P[v], axis * UV[v, 0 if paint == 'TEXCOORD_1' else 1]), P[v], many[i]))
    return out


def bulk(G):
    """管の表面の広さ。"""
    return float(np.linalg.norm(np.diff(G[:, :3], axis=0), axis=1) @ (G[1:, 3] + G[:-1, 3]))


def record(G, near, far):
    """送る形。sides は段（近く・遠く・もっと遠く）ごとの角の数（その段で使わなければ 0）、rings は [x, y, z, 半径, 沿う座標, その輪を使う段の数]。
    遠くの段の輪は、近くの段の輪から選ぶ。"""
    n, keep = near
    level = np.ones(len(G), int)
    for f in far:
        if f:
            level[f[1]] += 1
    return dict(sides=[n, *(f[0] if f else 0 for f in far)], rings=[[*G[k].round(6).tolist(), int(level[k])] for k in keep])


def thin(tubes, budget, far):
    """管ごとの角と輪を、三角形の数 budget に合わせて決める。far は、遠くの段の (使う管の数, 三角形の数)。"""
    picks = [p[2] for p in share([ways(G, (3, 4, 5, 6, 8), 12) for G in tubes], budget)]
    order = np.argsort([-bulk(G) for G in tubes])
    for_far = []
    kept = [np.array(keep) for _, keep in picks]
    for many, faces in far:
        use = order[:many]
        got = share([ways(tubes[i][kept[i]], (3, 4, 5), 6) for i in use], faces)
        step = [None] * len(tubes)
        for i, (_, _, (n, keep)) in zip(use, got):
            kept[i] = kept[i][keep]
            step[i] = (n, kept[i])
        for_far.append(step)
    return [record(G, p, [f[i] for f in for_far]) for i, (G, p) in enumerate(zip(tubes, picks))]


def report(name, out):
    faces = [sum(2 * t['sides'][k] * (sum(q[5] > k for q in t['rings']) - 1) for t in out if t['sides'][k]) for k in range(3)]
    print(name, '管', [sum(t['sides'][k] > 0 for t in out) for k in range(3)], '輪', sum(len(t['rings']) for t in out), '三角形', faces)


def main():
    info = json.load(open(R + '/build/props_tree.json'))
    out = {}

    # ジャカランダ: 太い 20 本は、間引いた三角形のまま送る
    least = 20
    made = whole('jacaranda_tree', 0.255, 'TEXCOORD_0', -1, 900)
    order = np.argsort([-G[:, 3].mean() for G, *_ in made])
    spots = np.concatenate([P for _, P, _ in made])
    owner = np.repeat(np.arange(len(made)), [len(P) for _, P, _ in made])
    P, F = near('tree', 'branches')
    x, y, z = info['tree']['off']
    c, lab = groups(len(P), F)
    hit = owner[cKDTree(spots).query(P + [x, z, -y])[1]]
    vote = np.array([np.bincount(hit[lab == i]).argmax() for i in range(c)])
    thick = set(order[:least].tolist())
    keep = np.isin(vote[lab[F[:, 0]]], list(thick))
    tubes = [made[i][0] for i in range(len(made)) if i not in thick]
    out['tree'] = dict(faces=np.flatnonzero(keep).tolist(), tubes=thin(tubes, 28000 - int(keep.sum()), ((200, 3900), (50, 900))))
    report('tree', out['tree']['tubes'])

    # けやき: 元から、輪を並べた管
    tubes = [G for G, *_ in whole('tree_small_02', 2.1, 'TEXCOORD_1', 1, 950)]
    out['zelk'] = dict(tubes=thin(tubes, 18000, ((300, 4500), (70, 900))))
    report('zelk', out['zelk']['tubes'])

    # くす: 9 つの型のくり返し。型ごとに、使う回数で重みを付けて決める
    s = json.load(open(R + '/build/shapes/sprigs.json'))['kusu_twigs']
    many = np.zeros((len(s['pieces']), 3), int)
    size = np.zeros(len(s['pieces']))
    for kind, *_, scale, level in s['twigs']:
        k = s['kinds'][kind]
        got = [p for t in k['type'] for p in s['types'][t]]
        for p, l in zip(got, level):
            many[p, :l] += 1
            size[p] += scale**2 * (l > 0)
    use = np.flatnonzero(many[:, 0])
    table = {}
    G = {i: rings(np.reshape(s['pieces'][i]['pos'], (-1, 3)), np.reshape(s['pieces'][i]['uv'], (-1, 2))[:, 1], 0.006) for i in use}
    levels = []
    for k, budget in enumerate((15000, 5000, 1700)):
        now = [i for i in use if many[i, k]]
        options = [
            [(f * many[i, k], e * size[i], w) for f, e, w in ways(G[i] if not k else G[i][levels[-1][i][1]], (3, 4, 5), 9)] for i in now
        ]
        step = {i: q[2] for i, q in zip(now, share(options, budget))}
        if k:
            step = {i: (n, np.array(levels[-1][i][1])[keep]) for i, (n, keep) in step.items()}
        levels.append(step)
    for i in use:
        u = np.reshape(s['pieces'][i]['uv'], (-1, 2))[:, 0]
        table[int(i)] = dict(record(G[i], levels[0][i], [f.get(i) for f in levels[1:]]), u=[u.min(), u.max()])
    out['kusu_twigs'] = table
    for k in range(3):
        print(
            'kusu',
            k,
            sum(2 * t['sides'][k] * (sum(q[5] > k for q in t['rings']) - 1) * many[i, k] for i, t in table.items()),
            '三角形',
            [(t['sides'][k], sum(q[5] > k for q in t['rings'])) for t in table.values()],
        )
    json.dump(out, open(R + '/build/shapes/tubes.json', 'w'))


def near(name, part):
    """Blender で間引いた形（build/props_tree.glb）の、位置と三角形。"""
    b = open(R + '/build/props_tree.glb', 'rb').read()
    n = int.from_bytes(b[12:16], 'little')
    j = json.loads(b[20 : 20 + n])
    raw = b[28 + n :]
    mesh = j['meshes'][next(x['mesh'] for x in j['nodes'] if x['name'] == name)]
    p = next(p for p in mesh['primitives'] if part in j['materials'][p['material']]['name'])

    def column(i, w):
        a = j['accessors'][i]
        v = j['bufferViews'][a['bufferView']]
        kind = {5123: '<u2', 5125: '<u4', 5126: '<f4'}[a['componentType']]
        return np.frombuffer(raw, kind, a['count'] * w, v.get('byteOffset', 0) + a.get('byteOffset', 0)).reshape(-1, w)

    return column(p['attributes']['POSITION'], 3).astype(float), column(p['indices'], 1).reshape(-1, 3).astype(int)


if __name__ == '__main__':
    main()
