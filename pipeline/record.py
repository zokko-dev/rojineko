"""町の「組み立ての手順」を作る。Kit が書き留めた部品の呼び出し（k.log）を、整数の表に直す（export.py が build/world/town.bin に書く）。
ゲームは、出来上がった頂点の代わりにこの表を受け取り、同じ部品（src/town/parts.ts）で町を組み立てる。頂点を配るより、ずっと小さい。

形: 見出し（JSON）の長さ 4 バイト、見出し、列ごとの 4 バイトの整数。列の名前と長さは、見出しの cols にある。
3 つめの数（単位）がある列は、単位で数えた数の列と、残りの列に分けてある。"""

import json, struct, zlib
import numpy as np
from kit import Kit
from materials import groups
from parts import TILE_L, box_tris

Q = 2.5e-5  # 長さの刻み（m）。いま配っている頂点の刻み（近くの区画で約 0.25 mm）の誤差に、紛れる細かさ
FINE = 1e-5  # 管の太さと、看板の絵の座標の刻み
AXIS = 1e-6  # 向きの刻み
SOLID = 1e-4  # 小物の当たり判定の形の刻み（m）。幹は 3 cm 以上の升目でまとめた形なので、これで足りる
EDGE = 1e-6  # 境目に乗った物を、計算の誤差によらず同じ側に入れるための幅。src/town/sort.ts と同じ値

BARE = {'flat', 'dark', 'lamp', 'glass', 'glass_far'}  # 模様の座標を使わない描画の組

# 部品ごとの、値の書き方。「値の名前:書き方」を並べる。書き方の中身は Record の同じ名前の関数。書かない値（既定のまま使う物）は載せない。
# 載せ忘れると、書かなかった値の分だけ町が変わる。そのときは check が止める。
PARTS = {
    'box': 'mat:name tag:name eu,ev,en:axes p:metres su:metres sv:metres sn:metres ch:value dens:value tint:tint ao:value wear:value along:value',
    'quad': 'mat:name tag:name eu,ev:axes p:metres w:metres h:metres dens:value tint:tint ao:value wear:value rot:value uvo:pair holes:holes',
    'face': 'mat:name tag:name eu,n:axes pts:points dens:value tint:tint wear:value own:value',
    'tube': 'mat:name pts:points r:thick seg:value caps:value tint:tint ao:value arc:value wear:value size:value',
    'wire': 'mat:name a:metres b:metres sag:metres r:thick n:value',
    'lathe': 'mat:name prof:points c:metres seg:value tint:tint wear:value',
    'add': 'mat:name pos:points nor:normals uv:picture lc:lit tri:faces tint:tint ao:value wear:each size:value',
    'waves': 'mat:name tag:name A:metres eu,es:axes L:metres S:metres m:value pitch:value amp:value dens:value',
    'stone_edge': 'P:points C:metres',
    'sticker': 'mat:name p:metres eu,ev:axes w:metres h:metres r:value ao:value',
    'drapery': 'mat:name p:metres eu:axes w:metres h:metres nx:value ny:value amp:value a:value r:value sway:value',
    'paper': 'p:metres r:metres h:metres rc:value swing:value',
    'stripe': 'mat:name p:metres eu,n:axes w:metres depth:metres drop:metres',
    'collide': 'tag:name tri:solid',
    'chart': 'w:metres h:metres dens:value',
}


UNITS = (40, 200, 400)  # 長さの列を分ける単位（1・5・10 mm）
# 書き留めた値から組み立て直した町と、元の町との、許す差。丸めた分（位置で 0.03 mm ほど）より少しだけ広い
SLACK = {'位置（m）': 1e-4, '向き': 2e-3, '模様の座標（m）': 3e-4, '光の座標（画素）': 0.02, '色': 2e-3, '当たり判定（m）': 1e-4}


def rough(v):
    """列の、縮めた大きさの見当。前の値との差をとる・とらないの、小さい方。"""
    pack = lambda d: len(zlib.compress(((d << 1) ^ (d >> 31)).astype('<u4').view(np.uint8).reshape(-1, 4).T.tobytes(), 9))
    return min(pack(v), pack(np.diff(v, prepend=v[:1])))


class Draws:
    """乱数を、「はじめから何番目の数か」で表す。"""

    def __init__(s, rng):
        s.gen, s.first = rng.bit_generator.__class__(), rng.bit_generator.state
        s.gen.state = s.first
        s.at, s.of = {s.first['state']['state']: 0}, {}

    def index(s, state):
        while state['state']['state'] not in s.at:
            n = len(s.at)
            assert n < 10_000_000, '町の乱数ではない'
            s.of[np.random.Generator(s.gen).random()] = n - 1
            s.at[s.gen.state['state']['state']] = n
        return s.at[state['state']['state']]


class Record:
    """手順の表。値を書く関数は、どれも、丸めた後の値を返す。"""

    def __init__(s, draws):
        s.cols, s.tables, s.head = {}, {}, {}  # 列、種類の少ない値の表、見出しに書くほかの値
        s.draws, s.turn, s.charts = draws, 0, 0  # 乱数と、いま書いている部品の前までに引いた乱数とチャートの数
        s.last = {}  # 点の列ごとの、前のはじめの点

    def put(s, col, v):
        """整数か、整数の配列を、列の後ろに足す。"""
        s.cols.setdefault(col, []).extend(v.ravel().tolist() if isinstance(v, np.ndarray) else (int(v),))

    def look(s, table, v):
        """種類の少ない値は、表の番号で書く。"""
        t = s.tables.setdefault(table, {})
        return t.setdefault(v, len(t))

    def name(s, col, v):
        s.put(col, s.look('names', v))
        return v

    def value(s, col, v):
        flat = lambda x: int(x) if x == int(x) else round(float(x), 9)
        if v is not None:
            v = tuple(map(flat, v)) if np.ndim(v) else flat(v)
        s.put(col, s.look('values', v))
        return v

    def grid(s, col, v, q=Q):
        i = np.round(np.asarray(v, float) / q).astype(np.int64)
        for n, x in enumerate(i.ravel()) if i.ndim else (('', i),):
            s.put(f'{col}{n}', x)
        return i * q

    metres = grid

    def pair(s, col, v):
        return None if s.flag(col, v is None) else s.grid(col, v)

    def flag(s, col, v):
        s.put(col + '.no', v)
        return v

    def axes(s, col, *v):
        """向きの組。3 つめは、前の 2 つに直角なら省く。"""
        i = [np.round(np.asarray(x, float) / AXIS).astype(np.int64) for x in v if x is not None]
        if len(i) == 3 and np.abs(np.cross(v[0], v[1]) - v[2]).max() < AXIS:
            i.pop()
        s.put(col, s.look('axes', tuple(int(x) for a in i for x in a)))
        return [a * AXIS for a in i] + [None] * (len(v) - len(i))

    def points(s, col, v, q=Q):
        """点の列。はじめの点は前の列のはじめの点との差、続きは 1 つ前の点との差で書く。"""
        i = np.round(np.asarray(v, float) / q).astype(np.int64)
        s.put(col + '.n', len(i))
        was, s.last[col] = s.last.get(col, 0), i[0]
        for a in range(i.shape[1]):
            s.put(f'{col}.first{a}', (i[0] - was)[a])
            s.put(f'{col}.step{a}', np.diff(i[:, a]))
        return i * q

    def picture(s, col, v):
        return s.points(col, v, FINE)

    def normals(s, col, v):
        return s.points(col, np.reshape(v, (-1, 3)), 1e-3)

    def thick(s, col, v):
        """管の太さ。全体で 1 つか、点ごと。"""
        i = np.round(np.asarray(v, float) / FINE).astype(np.int64)
        s.put(col + '.n', i.size)
        s.put(col, i)
        return i * FINE

    def tint(s, col, v):
        """色むら。0 はその場で乱数を引く、1 は直前に引いた乱数、ほかは表の値。"""
        if v is None or s.draws.of.get(v) == s.turn - 1:
            s.put(col, 0 if v is None else 1)
            return v
        s.put(col, 2 + s.look('values', round(float(v), 9)))
        return round(float(v), 9)

    def holes(s, col, v):
        i = np.round(np.array([tuple(q) for q in v], float).reshape(-1, 4) / Q).astype(np.int64)
        s.put(col + '.n', len(i))
        s.put(col, i)
        return [tuple(q) for q in i * Q]

    def lit(s, col, v):
        """焼いた光の、チャートの番号と、その中の位置。番号は、いちばん新しい物から数える。"""
        if s.flag(col, v is None):
            return None
        v = np.asarray(v, float)
        s.put(col + '.back', s.charts - int(v[0, 0]))
        assert np.ptp(v[:, 0]) == 0
        return np.column_stack([v[:, 0], s.points(col, v[:, 1:])])

    def faces(s, col, v):
        v = np.asarray(v, int)
        s.put(col + '.n', len(v))
        s.put(col, v)
        return v

    def each(s, col, v):
        """1 つの値か、点ごとの値（1/255 刻み）。"""
        one = isinstance(v, tuple) or not np.ndim(v)
        s.put(col + '.n', 0 if one else len(v))
        if one:
            return s.value(col, v)
        i = np.round(np.clip(v, 0, 1) * 255).astype(np.int64)
        s.put(col + '.of', i)
        return i / 255

    def solid(s, col, v, q=Q):
        """当たり判定の三角形。箱は 2 つの角だけ、ほかは、点の一覧と、三角形ごとの点の番号で書く。
        点は初めて使う順に並べ、番号は、次に初めて使う番号からいくつ戻るかで表す（初めての点は 0）。"""
        t = np.asarray(v, float).reshape(-1, 3)
        if len(t) == 36 and np.abs(np.reshape(box_tris(t[0], t[23]), (-1, 3)) - t).max() < 1e-9:
            s.put(col + '.faces', 0)
            return box_tris(*s.points(col, t[[0, 23]], q))
        i = np.round(t / q).astype(np.int64)
        _, first, of = np.unique(i, axis=0, return_index=True, return_inverse=True)
        order = np.argsort(first)
        of = np.argsort(order)[of.ravel()]
        s.put(col + '.faces', len(t) // 3)
        s.put(col + '.back', np.maximum.accumulate(np.concatenate([[-1], of[:-1]])) + 1 - of)
        return s.points(col, t[first[order]], q)[of]

    def write(s, path):
        _, at, _ = groups()
        cols, body = [], []
        for name, v in s.cols.items():
            # 5 mm などの切りのよい長さが多い列は、その単位で数えた数と残りに分けると、よく縮む
            v = np.array(v, '<i4')
            split = {u: (np.round(v / u).astype('<i4'), v - (np.round(v / u) * u).astype('<i4')) for u in UNITS} | {1: (v,)}
            unit = min(split, key=lambda u: sum(map(rough, split[u])) * (1 if u == 1 else 1.02))
            cols.append([name, len(v)] + [unit] * (unit > 1))
            body += split[unit]
        s.head['mats'] = {n: [*at[n], int(at[n][0] not in BARE)] for n in s.tables['names'] if n in at}
        j = json.dumps(
            dict(cols=cols, q=Q, fine=FINE, axis=AXIS, solid=SOLID, **{n: list(t) for n, t in s.tables.items()}, **s.head),
            ensure_ascii=False,
            separators=(',', ':'),
        ).encode()
        j += b' ' * (-len(j) % 4)
        with open(path, 'wb') as f:
            f.write(struct.pack('<I', len(j)) + j + b''.join(v.tobytes() for v in body))


def check(k, again):
    """書き留めた値だけで組み立て直した町が、元の町と同じかを確かめる。手本も TypeScript の部品も、書き留めた値しか知らない。
    だから、PARTS に載せ忘れた値は、ここで元の町と比べないと見つからない。"""
    odd, built = [], {q[:3]: q[3:] for q in again.merged()}

    def compare(where, what, a, b, at):
        d = np.abs(a - b).reshape(len(a), -1).max(1) if a.shape == b.shape else np.array([np.inf])
        if not (d <= SLACK[what]).all():
            odd.append(f'{where} の{what}: ずれ {d.max():.3g}（許す幅 {SLACK[what]}）、場所 {np.round(at[d.argmax()], 2).tolist()}')

    for *key, pos, nor, uv, uv1, col, tri in k.merged():
        if key[2] == 'none':
            continue
        p, n, u, u1, c, t = built[tuple(key)]
        name = ' '.join(key)
        assert np.array_equal(t, tri), f'{name}: 面の並びが違う'
        for what, a, b in (('位置（m）', pos, p), ('向き', nor, n), ('模様の座標（m）', uv, u), ('色', col, c)):
            compare(name, what, a, b, pos)
        if uv1 is not None:
            compare(name, '光の座標（画素）', uv1 * k.atlas, u1 * k.atlas, pos)
    assert [c[1] for c in k.col] == [c[1] for c in again.col], '当たり判定の数か、面の種類が違う'
    for (a, tag), (b, _) in zip(k.col, again.col):
        compare(tag, '当たり判定（m）', a, b, a[:, 0])
    assert not odd, '書き留めた値から組み立て直した町が、元の町と違う。PARTS に載せ忘れた値はないか\n' + '\n'.join(odd[:12])


def record(k):
    """手順の表と、丸めた値のまま Python の部品で組み立て直した町（ゲームが組み立てる物の手本）を返す。"""
    again = Kit(k.seed)
    draws = Draws(again.rng)
    r = Record(draws)
    spec = {f: [w.split(':') for w in p.split()] for f, p in PARTS.items()}
    kinds = list(PARTS)
    for f, args, part, dz, state in k.log:
        kind = f.__name__
        if part == 'none' and kind != 'collide':
            continue  # 2 台目からの自転車。1 台目の形を使い回すので、町には要らない
        r.put('order', kinds.index(kind))
        r.turn = draws.index(state)
        r.put(f'{kind}.skip', r.turn - draws.index(again.rng.bit_generator.state))
        again.rng.bit_generator.state = state
        again.part, again.dz, r.charts = r.name(f'{kind}.part', part), r.value(f'{kind}.dz', dz), len(again.charts)
        q = {}
        for names, how in spec[kind]:
            names = names.split(',')
            v = getattr(r, how)(f'{kind}.{names[0]}', *(args[n] for n in names))
            q.update(zip(names, v) if how == 'axes' else [(names[0], v)])
        if kind == 'add':
            q['lit'] = args['lit']
        f(again, **q)
    odd = [q for q, n in k.n.items() if q[2] != 'none' and again.n.get(q) != n]
    assert not odd, f'長さを丸めると、点の数が変わる: {odd}'
    # チャートの大きさ（画素）は切り上げて決めるので、丸めたために変わる所がある。元の大きさとの差を添える
    size = np.array(again.charts, float)
    guess = np.maximum(np.ceil(size[:, :2] * size[:, 2:] - EDGE), 2).astype(int) + 2 * k.pad
    odd = np.flatnonzero((guess != k.size).any(1))
    again.at, again.atlas, again.px = k.at, k.atlas, (k.size - 2 * k.pad) / np.maximum(size[:, :2], 1e-6)
    r.head |= dict(
        kinds=kinds,
        rng=[str(draws.first['state'][n]) for n in ('state', 'inc')],
        drawn=len(draws.at),
        atlas=[*map(int, k.atlas), k.pad],
        resized=[[int(i), *map(int, k.size[i] - guess[i])] for i in odd],
    )
    check(k, again)
    return r, again


def tiles(r, k):
    """瓦の並び。面ごとに、横の列ごとの、はじめの段と枚数を書く。"""
    for t in k.tiles:
        i, j = (np.round(t['us'][:, a] / d).astype(int) for a, d in ((0, t['du']), (1, TILE_L)))
        r.put('tile.columns', i.max() + 1)
        for c in range(i.max() + 1):
            q = j[i == c]
            assert len(q) == 0 or np.ptp(q) == len(q) - 1
            r.put('tile.from', q.min() if len(q) else 0)
            r.put('tile.count', len(q))
    r.head['tiles'] = dict(du=[t['du'] for t in k.tiles], dv=TILE_L)


def place(r, shapes, key, tri, tag, p, turn, scale):
    """小物の当たり判定。形（tri）は key ごとに 1 回だけ書き、置き場所・向き・拡大を続ける。戻り値は、丸めた値で置いた三角形。"""
    if key not in shapes:
        r.put('shape.tag', r.look('names', tag))
        shapes[key] = len(shapes), r.solid('shape.tri', tri, SOLID).reshape(-1, 3, 3)
    n, tri = shapes[key]
    r.put('prop.shape', n)
    p, turn, scale = r.metres('prop.p', p), r.grid('prop.r', turn, FINE), r.grid('prop.s', scale, FINE)
    c, s = np.cos(turn), np.sin(turn)
    return tri @ (np.array([[c, s, 0], [-s, c, 0], [0, 0, 1]]) * scale) + p
