"""town.py の配置を Blender の場面にする（焼き込みと、見た目の基準画像に使う）。"""

import os, sys, math

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy, numpy as np
from mathutils import Matrix
from materials import MATERIALS
from sun import SKY_FACES_SUN, SKY_U, SUN_AZ, SUN_E, SUN_EL
from kit import Kit, grid_tris
import town

R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TO_SUN = np.array(
    [
        math.sin(math.radians(SUN_AZ)) * math.cos(math.radians(SUN_EL)),
        math.cos(math.radians(SUN_AZ)) * math.cos(math.radians(SUN_EL)),
        math.sin(math.radians(SUN_EL)),
    ]
)


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    p = bpy.context.preferences.addons['cycles'].preferences
    p.compute_device_type = 'METAL'
    p.get_devices()
    for d in p.devices:
        d.use = d.type == 'METAL'
    sc.cycles.device = 'GPU'
    sc.cycles.use_denoising = True
    sc.cycles.max_bounces = 6
    sc.cycles.diffuse_bounces = 5
    sc.cycles.caustics_reflective = sc.cycles.caustics_refractive = False
    return sc


def sky(sc):
    """空は太陽を切り取った画像、太陽は別の灯り。"""
    w = bpy.data.worlds.new('sky')
    sc.world = w
    w.use_nodes = True
    nt = w.node_tree
    bg = nt.nodes.get('Background') or nt.nodes.new('ShaderNodeBackground')
    im = bpy.data.images.load(R + '/assets/sky/sky_4k.hdr')
    W, H = im.size
    a = np.empty(W * H * 4, np.float32)
    im.pixels.foreach_get(a)
    a = a.reshape(H, W, 4)
    L = a[..., :3].max(-1)
    m = L > 12.0
    a[m, :3] *= (12.0 / L[m])[:, None]
    im.pixels.foreach_set(a.ravel())
    im.update()
    e = nt.nodes.new('ShaderNodeTexEnvironment')
    e.image = im
    mp = nt.nodes.new('ShaderNodeMapping')
    tc = nt.nodes.new('ShaderNodeTexCoord')
    az = 2 * math.pi * (0.5 - SKY_U)  # 絵の中の太陽の向き。Cycles は u = 0.5 - atan2(y, x)/2π で絵を読む
    want = math.atan2(TO_SUN[1], TO_SUN[0])
    mp.inputs['Rotation'].default_value = (0, 0, az - want + (0 if SKY_FACES_SUN else math.pi))
    nt.links.new(tc.outputs['Generated'], mp.inputs['Vector'])
    nt.links.new(mp.outputs['Vector'], e.inputs['Vector'])
    nt.links.new(e.outputs['Color'], bg.inputs['Color'])
    out = nt.nodes.get('World Output') or nt.nodes.new('ShaderNodeOutputWorld')
    nt.links.new(bg.outputs[0], out.inputs[0])
    l = bpy.data.lights.new('sun', 'SUN')
    k = max(SUN_E)
    l.energy = k
    l.color = [c / k for c in SUN_E]
    l.angle = math.radians(0.55)
    o = bpy.data.objects.new('sun', l)
    sc.collection.objects.link(o)
    from mathutils import Vector

    o.rotation_euler = Vector(TO_SUN).to_track_quat('Z', 'Y').to_euler()
    return o


_img = {}


def image(name, cs):
    k = (name, cs)
    if k not in _img:
        i = bpy.data.images.load(f'{R}/build/tex/{name}.png', check_existing=False)
        i.colorspace_settings.name = cs
        i.alpha_mode = 'CHANNEL_PACKED'
        _img[k] = i
    return _img[k]


FLAT = False  # 焼き込みのときは細かい凹凸を切る


def material(name):
    if name in bpy.data.materials:
        return bpy.data.materials[name]
    d = MATERIALS[name]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes['Principled BSDF']
    N, K = nt.nodes.new, nt.links.new
    tint = N('ShaderNodeVertexColor')
    tint.layer_name = 'Col'
    sep = N('ShaderNodeSeparateColor')
    K(tint.outputs[0], sep.inputs[0])
    v = N('ShaderNodeMapRange')
    v.inputs[3].default_value = 1 - d['var']
    v.inputs[4].default_value = 1 + d['var']
    K(sep.outputs[0], v.inputs[0])
    mix = N('ShaderNodeVectorMath')
    mix.operation = 'SCALE'
    K(v.outputs[0], mix.inputs['Scale'])
    b.inputs['Metallic'].default_value = d['metal']
    if d['tex']:
        uv = N('ShaderNodeUVMap')
        uv.uv_map = 'UVMap'
        sc = N('ShaderNodeVectorMath')
        sc.operation = 'SCALE'
        sc.inputs['Scale'].default_value = 1 / d['m']
        K(uv.outputs[0], sc.inputs[0])
        t = N('ShaderNodeTexImage')
        t.image = image(d['tex'] + '_c', 'sRGB')
        K(sc.outputs[0], t.inputs[0])
        mul = N('ShaderNodeVectorMath')
        mul.operation = 'MULTIPLY'
        mul.inputs[1].default_value = d['tint']
        K(t.outputs['Color'], mul.inputs[0])
        K(mul.outputs[0], mix.inputs[0])
        r = N('ShaderNodeMath')
        r.operation = 'MULTIPLY_ADD'
        r.inputs[1].default_value = d['rough'][1]
        r.inputs[2].default_value = d['rough'][0]
        K(t.outputs['Alpha'], r.inputs[0])
        K(r.outputs[0], b.inputs['Roughness'])
        n = N('ShaderNodeTexImage')
        n.image = image(d['tex'] + '_n', 'Non-Color')
        K(sc.outputs[0], n.inputs[0])
        s2 = N('ShaderNodeSeparateColor')
        K(n.outputs[0], s2.inputs[0])
        c2 = N('ShaderNodeCombineColor')
        K(s2.outputs[0], c2.inputs[0])
        K(s2.outputs[1], c2.inputs[1])
        c2.inputs[2].default_value = 1.0
        nm = N('ShaderNodeNormalMap')
        nm.uv_map = 'UVMap'
        nm.inputs['Strength'].default_value = d['nor']
        K(c2.outputs[0], nm.inputs['Color'])
        None if FLAT else K(nm.outputs[0], b.inputs['Normal'])
    else:
        mix.inputs[0].default_value = d['col']
        b.inputs['Roughness'].default_value = max(d['rough'][0], 0.02)
    K(mix.outputs[0], b.inputs['Base Color'])
    if d.get('kind') == 'glass' and name != 'glass_far' and name != 'water':  # 薄いガラス: 反射と素通し
        g, tr, mx, fr = N('ShaderNodeBsdfGlossy'), N('ShaderNodeBsdfTransparent'), N('ShaderNodeMixShader'), N('ShaderNodeFresnel')
        g.inputs['Roughness'].default_value = 0.02
        fr.inputs[0].default_value = 1.7
        K(fr.outputs[0], mx.inputs[0])
        K(tr.outputs[0], mx.inputs[1])
        K(g.outputs[0], mx.inputs[2])
        K(mx.outputs[0], nt.nodes['Material Output'].inputs[0])
    if d.get('kind') == 'emit':
        e = N('ShaderNodeEmission')
        e.inputs[0].default_value = (*[c / max(d['col']) for c in d['col']], 1)
        e.inputs[1].default_value = max(d['col'])
        K(e.outputs[0], nt.nodes['Material Output'].inputs[0])
    return m


def mesh(name, pos, nor, uv, uv1, col, tri, mat, coll):
    me = bpy.data.meshes.new(name)
    n = len(tri)
    me.vertices.add(len(pos))
    me.vertices.foreach_set('co', np.asarray(pos, np.float32).ravel())
    me.loops.add(n * 3)
    me.loops.foreach_set('vertex_index', np.asarray(tri, np.int32).ravel())
    me.polygons.add(n)
    me.polygons.foreach_set('loop_start', np.arange(n, dtype=np.int32) * 3)
    me.polygons.foreach_set('loop_total', np.full(n, 3, np.int32))
    li = np.asarray(tri).ravel()
    me.uv_layers.new(name='UVMap').data.foreach_set('uv', np.asarray(uv, np.float32)[li].ravel())
    if uv1 is not None:
        me.uv_layers.new(name='LM').data.foreach_set('uv', np.asarray(uv1, np.float32)[li].ravel())
    a = me.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
    a.data.foreach_set('color', np.asarray(col, np.float32).ravel())
    me.materials.append(material(mat))
    me.update(calc_edges=True)
    me.validate()
    me.normals_split_custom_set_from_vertices(np.asarray(nor, np.float32))
    o = bpy.data.objects.new(name, me)
    coll.objects.link(o)
    return o


def tile_shape(du=0.265):
    """桟瓦 1 枚。a 横, b 登り, h 高さ。戻り値 (点, 法線, 陰, 三角形)。web 側の src/render/tiles.ts と同じ形。"""
    m = 10
    t = np.linspace(0, 1.08, m + 1)
    f = lambda t: np.where(
        t < 0.72, -0.017 * np.sin(np.pi * np.clip(t, 0, 0.72) / 0.72), 0.029 * np.sin(np.pi * np.clip(t - 0.72, 0, 0.36) / 0.28)
    )
    g = (f(t + 1e-3) - f(t - 1e-3)) / (2e-3 * du)
    P, N, A = [], [], []
    for b, h, ny, nz, ao in (
        (0.0, 0.012, -1, 0.0, 0.35),
        (0.0, 0.030, -1.0, 0.25, 0.9),
        (0.005, 0.034, -0.35, 1.0, 1.0),
        (0.262, 0.010, 0, 1.0, 0.55),
    ):
        P.append(np.stack([t * du, np.full(m + 1, b), f(t) + h], 1))
        q = np.stack([-g * nz, np.full(m + 1, float(ny)), np.full(m + 1, nz)], 1)
        N.append(q / np.linalg.norm(q, axis=1, keepdims=True))
        A.append(np.full(m + 1, ao))
    return np.concatenate(P), np.concatenate(N), np.concatenate(A), grid_tris(3, m)


def tiles(k, coll):
    out = []
    g = np.random.default_rng(2)
    Q = {}
    for t in k.tiles:
        P, N, A, T = tile_shape(t['du'])
        n = len(t['us'])
        B = np.stack([t['eu'], t['es'], t['n']])
        r = g.normal(0, 1, (n, 4))
        L = P[None] + np.concatenate([t['us'], np.zeros((n, 1))], 1)[:, None]
        L[..., 2] += r[:, :1] * 0.0012 + (P[None, :, 1] - 0.12) * r[:, 1:2] * 0.008
        L[..., 1] += r[:, 2:3] * 0.0025
        W = t['A'] + L @ B
        col = np.ones((n, len(P), 4))
        col[..., 0] = g.random((n, 1))
        col[..., 1] = A
        q = Q.setdefault(t['mat'], [])
        base = sum(len(x[0]) for x in q)
        q.append(
            (
                W.reshape(-1, 3),
                np.tile(N @ B, (n, 1)),
                np.tile(P[:, :2], (n, 1)) + np.repeat(g.random((n, 2)) * 3, len(P), 0),
                col.reshape(-1, 4),
                (T[None] + np.arange(n)[:, None, None] * len(P)).reshape(-1, 3) + base,
            )
        )
    for m, q in Q.items():
        p, n, u, c, t = (np.concatenate([x[i] for x in q]) for i in range(5))
        out.append(mesh('tiles_' + m, p, n, u, None, c, t, m, coll))
    return out


def props(k, coll):
    """小物。props.py が作った build/props_tree.blend と build/props_small.blend から、形を借りて並べる。"""
    src, out = {}, []
    for f in (R + '/build/props_tree.blend', R + '/build/props_small.blend'):
        with bpy.data.libraries.load(f) as (a, b):
            b.objects = list(a.objects)
        src.update({o.name: o for o in b.objects})
    for m in {s.material for o in src.values() for s in o.material_slots}:  # 葉などの透過
        f = f'{R}/assets/alpha/{m.name.split(".")[0]}.png'
        if os.path.exists(f):
            nt = m.node_tree
            t = nt.nodes.new('ShaderNodeTexImage')
            t.image = bpy.data.images.load(f)
            t.image.colorspace_settings.name = 'Non-Color'
            nt.links.new(t.outputs[0], nt.nodes['Principled BSDF'].inputs['Alpha'])
    for p in k.props:
        s = src.get(p['n'])
        if s is None:
            print('小物なし', p['n'])
            continue
        o = bpy.data.objects.new('p_' + p['n'], s.data)
        o.matrix_world = Matrix.Translation(p['p']) @ Matrix.Rotation(p['r'], 4, 'Z') @ Matrix.Scale(p['s'], 4)
        coll.objects.link(o)
        out.append(o)
    return out


def hang(k, coll):
    """干してある洗濯物。猫が引っぱり落とせるので、町の形には入っていない（描くのは src/play/washing.ts）が、まわりの光には効く。しわの形は laundry.ts の rest と同じ。"""
    dyed = {tuple(d['col']): n for n, d in MATERIALS.items() if n.startswith('cloth_')}
    cols, rows = 16, 14
    u, v = np.meshgrid(np.linspace(0, 1, cols), np.linspace(0, 1, rows))
    for i, q in enumerate(k.loose['wash']):
        (w, h), (a, b, c) = q['size'], q['waves']
        s = 0.03 * v * (np.sin(u * 9 + a) + 0.6 * np.sin(u * 17 + b + v * 2)) + 0.012 * np.sin(u * 30 + c) * (1 - v * 0.4)
        P = q['p'] + (u * w)[..., None] * q['d'] - (v * h)[..., None] * (0, 0, 1) + s[..., None] * np.cross(q['d'], (0, 0, 1))
        N = np.cross(np.gradient(P, axis=1), np.gradient(P, axis=0))
        N /= np.linalg.norm(N, axis=-1, keepdims=True)
        flat = np.zeros((u.size, 2))
        tint = np.tile((0.5, 1.0, 0.0, 1.0), (u.size, 1))
        mesh(f'wash{i}', P.reshape(-1, 3), N.reshape(-1, 3), flat, None, tint, grid_tris(rows - 1, cols - 1), dyed[tuple(q['color'])], coll)


def crops(k, coll):
    """畑と店先の野菜。猫がつぶしたり倒したりするので、町の形には入っていない（描くのは src/play の greens.ts・rows.ts・stall.ts）が、
    根もとの陰は、地面や台のライトマップに焼いておく。形は、描く物と大きさを合わせた簡単な物。"""
    v = Kit()
    a, t = np.linspace(0, np.pi, 10), np.linspace(0, 1, 7)
    head = np.stack([np.sin(a), 0.9 - 0.88 * np.cos(a)], 1)
    skirt = np.array([(0.2, 0.02), (0.9, 0.385), (1.5, 0.7)])  # 株元から外へ開く葉
    for q in k.loose['cabbage']:
        v.lathe('cabbage', head * q['size'], q['p'], 18)
        v.lathe('cabbage_leaf', skirt * q['size'], q['p'], 18)
    for q in k.loose['negi']:
        for dx, dy, top in q['leaves']:
            out = 1.7 * t**2 + 0.4 * t + 0.35
            v.tube('leaf', q['p'] + np.stack([dx * out, dy * out, (top - q['p'][2]) * t], 1), 0.01, 6)
    for q in k.loose['daikon']:
        v.tube('paint_white', q['p'] + np.outer(t * q['size'], q['d']), 0.035 * np.sqrt(1.01 - t**3.4), 12)
        v.tube('leaf', q['p'] - np.outer(t * 0.21, q['d']), 0.012 + 0.03 * t, 8)
    for mat, _, _, *m in v.merged():
        mesh('crops|' + mat, *m, mat, coll)


def scene(with_tiles=True):
    sc = reset()
    k = town.build()
    k.pack()
    C = {}
    for n in ('main', 'proxy', 'tiles', 'props'):
        C[n] = bpy.data.collections.new(n)
        sc.collection.children.link(C[n])
    obs = {}
    for mat, lit, part, pos, nor, uv, uv1, col, tri in k.merged():
        obs[mat, lit, part] = mesh(f'{mat}|{lit}|{part}', pos, nor, uv, uv1, col, tri, mat, C['proxy'] if part == 'proxy' else C['main'])
    if with_tiles:
        tiles(k, C['tiles'])
    pr = props(k, C['props'])
    hang(k, C['main'])
    return sc, k, C, obs, pr
