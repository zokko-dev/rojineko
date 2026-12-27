"""床に落ちて丸まった布の形を、布の計算で作る。読む側は src/play/folds.ts。
blender -b -P folds.py -- [名前 …]   形を計算する（省くと全部）-> build/folds/名前.npy
blender -b -P folds.py -- pack       折り目の暗がりを付けて、1 つにまとめる -> build/world/folds.bin
node pipeline/parcel.mjs folds.bin    配る形に縮めて、public/world/ の物を置き換える
計算の結果は、Blender の版や機械が変わると少し変わる。配っている 7 種は選び抜いた物なので、build.sh では作り直さない。形を替えたら、重なりが突き抜けて面が破れて見えないかを確かめること。"""

import math
import os
import random
import sys

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = f'{ROOT}/build/folds'
# 点の間隔（m）
GAP = 0.011
# 名前: 幅、丈（m）、まわりから寄せる回数、乱数の種、曲げの硬さ。大きさの同じ物は、はたくたびに入れ替わる
SHAPES = {
    'sheet1': (1.5, 1.25, 1, 1, 4),
    'sheet2': (1.5, 1.25, 1, 6, 4),
    'sheet3': (1.5, 1.25, 1, 8, 4),
    'shirt1': (0.8, 0.9, 1, 2, 4),
    'shirt2': (0.8, 0.9, 1, 4, 5),
    'towel1': (0.34, 0.74, 0, 3, 5),
    'towel2': (0.34, 0.74, 1, 5, 6),
}
# 暗がりを調べる向きの数と、さえぎる物を探す遠さ（m）
RAYS, FAR = 48, 0.14


def grid(w, h):
    return round(w / GAP) + 1, round(h / GAP) + 1


def quads(nx, ny):
    return [(a, a + nx, a + nx + 1, a + 1) for j in range(ny - 1) for i in range(nx - 1) for a in [j * nx + i]]


def simulate(at, flat, faces, frames, bend, friction=5, slip=15, balls=(), heavy=1):
    """点の位置 at から frames コマ進める。flat は広げた形、balls は布を押す玉で (半径, [(コマ, 位置)])、heavy は重さの倍率。"""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.frame_end = frames
    scene.gravity[2] *= heavy
    mesh = bpy.data.meshes.new('cloth')
    mesh.from_pydata(at.tolist(), [], faces)
    o = bpy.data.objects.new('cloth', mesh)
    scene.collection.objects.link(o)
    o.shape_key_add(name='Basis')
    rest = o.shape_key_add(name='rest')
    rest.data.foreach_set('co', flat.ravel())
    rest.value = 0

    def solid(thick, rub):
        s = bpy.context.object
        s.modifiers.new('hit', 'COLLISION')
        s.collision.thickness_outer = thick
        s.collision.cloth_friction = rub
        return s

    bpy.ops.mesh.primitive_plane_add(size=6)
    solid(0.002, slip)
    for r, keys in balls:
        bpy.ops.mesh.primitive_uv_sphere_add(radius=r, segments=24, ring_count=16)
        ball = solid(0.004, 10)
        for f, p in keys:
            ball.location = p
            ball.keyframe_insert('location', frame=f)

    cloth = o.modifiers.new('cloth', 'CLOTH')
    s, c = cloth.settings, cloth.collision_settings
    s.rest_shape_key = o.data.shape_keys.key_blocks['rest']
    s.quality = 12
    s.mass = 0.18 * GAP * GAP * 1000
    s.air_damping = 0.6
    s.tension_stiffness = s.compression_stiffness = 15
    s.shear_stiffness = 2
    s.bending_stiffness = bend
    s.tension_damping = s.compression_damping = s.shear_damping = 5
    s.bending_damping = 0.5
    c.collision_quality = 5
    c.distance_min = 0.003
    c.friction = c.self_friction = friction
    c.use_self_collision = True
    c.self_distance_min = 0.0035
    cloth.point_cache.frame_end = frames
    for f in range(1, frames + 1):
        scene.frame_set(f)
    done = o.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
    out = np.empty(len(at) * 3)
    done.vertices.foreach_get('co', out)
    return out.reshape(-1, 3)


def fold(name):
    """片側から外れた布を落とし、まわりから前足でかき寄せるように押して、丸める。"""
    w, h, pushes, seed, bend = SHAPES[name]
    nx, ny = grid(w, h)
    rnd = random.Random(seed)
    faces = quads(nx, ny)
    flat = np.array([((i / (nx - 1) - 0.5) * w, (0.5 - j / (ny - 1)) * h, 0) for j in range(ny) for i in range(nx)])

    def hang(i, j):
        u, v = i / (nx - 1), j / (ny - 1)
        wave = 0.03 * v * (math.sin(u * 9 + seed) + 0.6 * math.sin(u * 17 + v * 2)) + 0.012 * math.sin(u * 30)
        return (
            (u - 0.5) * w * 0.82,
            wave + 0.16 * (1 - v) * math.sin(3 * u + seed) + 0.003 * rnd.random(),
            0.06 + h * (1 - v) * (0.75 + 0.22 * u),
        )

    at = simulate(np.array([hang(i, j) for j in range(ny) for i in range(nx)]), flat, faces, 60, bend)
    for _ in range(pushes):
        mid = at[:, :2].mean(0)
        turn = rnd.uniform(0, 6.28)
        balls = []
        for q in range(5):
            a = turn + q * 6.283 / 5 + rnd.uniform(-0.35, 0.35)
            d = np.array([math.cos(a), math.sin(a)])
            reach = ((at[:, :2] - mid) @ d).max() + 0.12
            end = rnd.uniform(0.14, 0.26)
            side = np.array([-d[1], d[0]]) * rnd.uniform(-0.12, 0.12)
            t = 1 + 5 * q
            path = [(1, reach, 0, 0.5), (t, reach, 0, 0.075), (t + 22, end, 1, 0.08), (t + 30, end + 0.1, 1, 0.5)]
            balls.append((0.085, [(f, (*(mid + d * r + side * k), z)) for f, r, k, z in path]))
        at = simulate(at, flat, faces, 52, bend, slip=4, balls=balls)
    # 折り目が宙に浮いたまま残らないよう、柔らかく重くして床に沈ませる
    at = simulate(at, flat, faces, 50, bend * 0.25, friction=8, heavy=2.5)
    at = simulate(at, flat, faces, 16, bend, friction=8)
    os.makedirs(OUT, exist_ok=True)
    np.save(f'{OUT}/{name}.npy', at.reshape(ny, nx, 3).astype(np.float32))
    print(f'@@ {name} 高さ {at[:, 2].max():.3f} m、広がり {np.ptp(at[:, 0]):.2f} x {np.ptp(at[:, 1]):.2f} m', flush=True)


def shade(p):
    """点ごとの、表と裏の暗がり（0 が開けた所、1 が折り目の奥）。"""
    ny, nx, _ = p.shape
    n = np.cross(np.gradient(p, axis=0), np.gradient(p, axis=1))
    n /= np.linalg.norm(n, axis=2, keepdims=True) + 1e-12
    points = [Vector(q) for q in p.reshape(-1, 3)]
    tree = BVHTree.FromPolygons(points, quads(nx, ny))
    # 半球の、まん中ほど多い向き
    rays = [
        (math.sqrt(u) * math.cos(a), math.sqrt(u) * math.sin(a), math.sqrt(1 - u))
        for i in range(RAYS)
        for u, a in [((i + 0.5) / RAYS, i * 2.399963)]
    ]
    dark = np.zeros((nx * ny, 2))
    for k, (q, up) in enumerate(zip(points, n.reshape(-1, 3))):
        for side, sign in ((0, 1), (1, -1)):
            m = Vector(up) * sign
            t = m.orthogonal().normalized()
            b = m.cross(t)
            start = q + m * 0.0015
            shut = 0
            for x, y, z in rays:
                d = t * x + b * y + m * z
                hit = tree.ray_cast(start, d, FAR)[3]
                if hit is not None:
                    shut += 1 - 0.55 * hit / FAR
                elif d.y < 0 and start.y / -d.y < FAR:
                    shut += 0.7
            dark[k, side] = shut / RAYS
    return dark


def smooth(p, times):
    """格子の細かさのでこぼこをならす。折り目の大きさは、ほとんど変わらない。"""
    for _ in range(times):
        for axis in (0, 1):
            q = np.moveaxis(p, axis, 0).copy()
            q[1:-1] = (q[:-2] + 2 * q[1:-1] + q[2:]) / 4
            p = np.moveaxis(q, 0, axis)
    return p


def pack():
    heads, rows = [], []
    for name, (w, h, *_) in SHAPES.items():
        z_up = smooth(np.load(f'{OUT}/{name}.npy').astype(np.float64), 1)
        x, y, z = z_up[..., 0], z_up[..., 1], z_up[..., 2]
        # まん中を原点に、y を高さにする
        p = np.stack([x - x.mean(), np.maximum(0, z - np.percentile(z, 1)), y.mean() - y], -1)
        table = np.zeros(p.shape[0] * p.shape[1], dtype=[('p', '<i2', 3), ('dark', 'u1', 2)])
        table['p'] = np.round(p.reshape(-1, 3) * 4000)
        table['dark'] = np.clip(shade(p) * 255, 0, 255)
        heads.append([p.shape[1], p.shape[0], w, h])
        rows.append(table.tobytes())
    head = np.array([[len(heads), 0, 0, 0], *heads], '<f4').tobytes()
    os.makedirs(f'{ROOT}/build/world', exist_ok=True)
    with open(f'{ROOT}/build/world/folds.bin', 'wb') as f:
        f.write(head + b''.join(rows))


if __name__ == '__main__':
    names = sys.argv[sys.argv.index('--') + 1 :] if '--' in sys.argv else []
    if names == ['pack']:
        pack()
    else:
        for name in names or SHAPES:
            fold(name)
