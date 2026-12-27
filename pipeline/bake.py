"""光の焼き込み。直射日光は実行時に描くので、ここでは「空の光 + 照り返し」だけを焼く。
blender -b -P bake.py -- lm    [縮小] [サンプル]   大きな面のライトマップ -> build/lm.npy（縮小 1 で本番の大きさ、試作は 2 など）
blender -b -P bake.py -- probe [サンプル]          動く物や草木のための光の格子 -> build/probe.npz"""

import sys, os, time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import blender_scene as B
from blender_scene import *
from mathutils import Vector
from mathutils.bvhtree import BVHTree

B.FLAT = True
T0 = time.time()
say = lambda *a: print(f'@@ {time.time() - T0:.0f}s', *a, flush=True)


def setup(sc, C, spp):
    C['tiles'].hide_render = True
    sc.cycles.samples = spp
    sc.cycles.use_adaptive_sampling = False
    b = sc.render.bake
    b.use_pass_color = False
    b.margin = 2
    b.margin_type = 'EXTEND'
    b.use_clear = True
    return b


def two_pass(sc, sun, run):
    """照り返し（太陽あり）+ 空の直接光（太陽なし）。"""
    b = sc.render.bake
    b.use_pass_direct, b.use_pass_indirect = False, True
    sun.hide_render = False
    a = run()
    say('照り返し')
    b.use_pass_direct, b.use_pass_indirect = True, False
    sun.hide_render = True
    c = run()
    say('空の光')
    return a + c


def denoise(a):
    """焼いた光のざらつきを、コンポジターのノイズ除去（OpenImageDenoise）で取る。"""
    h, w = a.shape[:2]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    im = bpy.data.images.new('n', w, h, float_buffer=True, alpha=False)
    im.colorspace_settings.name = 'Non-Color'
    b = np.ones((h, w, 4), np.float32)
    b[..., :3] = a
    im.pixels.foreach_set(b.ravel())
    im.update()
    t = bpy.data.node_groups.new('denoise', 'CompositorNodeTree')
    sc.compositing_node_group = t
    t.interface.new_socket('Image', in_out='OUTPUT', socket_type='NodeSocketColor')
    i, d, o = (t.nodes.new(x) for x in ('CompositorNodeImage', 'CompositorNodeDenoise', 'NodeGroupOutput'))
    i.image = im
    t.links.new(i.outputs[0], d.inputs[0])
    t.links.new(d.outputs[0], o.inputs[0])
    c = bpy.data.objects.new('c', bpy.data.cameras.new('c'))
    sc.collection.objects.link(c)
    sc.camera = c
    r = sc.render
    r.engine = 'BLENDER_WORKBENCH'
    r.use_compositing = True
    r.resolution_x, r.resolution_y, r.resolution_percentage = w, h, 100
    r.image_settings.file_format = 'OPEN_EXR'
    r.image_settings.color_depth = '16'
    r.image_settings.color_mode = 'RGB'
    r.filepath = R + '/build/lm.exr'
    sc.view_settings.view_transform = 'Raw'
    bpy.ops.render.render(write_still=True)
    q = bpy.data.images.load(r.filepath)
    q.colorspace_settings.name = 'Non-Color'
    b = np.empty(w * h * 4, np.float32)
    q.pixels.foreach_get(b)
    os.remove(r.filepath)
    return b.reshape(h, w, 4)[..., :3]


def lm(div, spp):
    sc, k, C, obs, pr = scene(False)
    crops(k, C['main'])  # 光の格子には入れない。玉の中に入った点が、まわりまで黒くするため
    sun = sky(sc)
    setup(sc, C, spp)
    say('場面', len(obs))
    w, h = (int(v) // div for v in k.atlas)
    im = bpy.data.images.new('LM', w, h, float_buffer=True, alpha=False)
    im.colorspace_settings.name = 'Non-Color'
    o = [q for (m, l, p), q in obs.items() if l == 'L']
    bpy.ops.object.select_all(action='DESELECT')
    for q in o:
        q.select_set(True)
    bpy.context.view_layer.objects.active = o[0]
    bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    o.data.uv_layers.active = o.data.uv_layers['LM']
    for s in o.material_slots:
        nt = s.material.node_tree
        n = nt.nodes.new('ShaderNodeTexImage')
        n.image = im
        n.select = True
        nt.nodes.active = n

    def run():
        bpy.ops.object.bake(type='DIFFUSE')
        a = np.empty(w * h * 4, np.float32)
        im.pixels.foreach_get(a)
        return a.reshape(h, w, 4)[..., :3].copy()

    a = two_pass(sc, sun, run)
    say('平均', a.mean((0, 1)), '99.9%', np.percentile(a[::4, ::4], 99.9))
    b = denoise(a)
    say('ノイズ除去', '平均の差', float(np.abs(a - b).mean()))
    np.save(R + '/build/lm.npy', b.astype(np.float16))


GRID = dict(o=(-31.6, -40.2, 0.12), d=0.66, n=(107, 137, 15))  # GPU では 24 バイト × 点の数 = 5.3 MB


def probe(spp):
    sc, k, C, obs, pr = scene(False)
    sun = sky(sc)
    setup(sc, C, spp)
    o, d, n = np.array(GRID['o']), GRID['d'], GRID['n']
    I = np.stack(np.meshgrid(*[np.arange(x) for x in n], indexing='ij'), -1).reshape(-1, 3)
    P = o + I * d
    N = len(P)
    V_, F_ = [], []
    for (m, l, p), q in obs.items():
        if l == 'L' and p != 'far':
            me = q.data
            v = np.empty(len(me.vertices) * 3, np.float32)
            me.vertices.foreach_get('co', v)
            f = np.empty(len(me.loops), np.int32)
            me.loops.foreach_get('vertex_index', f)
            F_.append(f.reshape(-1, 3) + sum(map(len, V_)))
            V_.append(v.reshape(-1, 3))
    bvh = BVHTree.FromPolygons(np.concatenate(V_).tolist(), np.concatenate(F_).tolist())
    D = [Vector(x) for x in ((1, 0.02, 0.03), (-1, 0.03, 0.02), (0.02, 1, 0.03), (0.03, -1, 0.02), (0.02, 0.03, 1), (0.6, 0.5, 0.62))]
    ok = np.ones(N, bool)
    for i, p in enumerate(P.tolist()):
        b = 0
        for q in D:
            h = bvh.ray_cast(p, q, 60)
            if h[0] is not None and h[1].dot(q) > 0:
                b += 1
        ok[i] = b < 2
    say('格子', N, '有効', ok.mean())
    A = P[ok]
    dirs = np.array([[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]], float)
    r = 0.012
    vs = []
    for w in dirs:
        a = np.roll(w, 1)
        b = np.cross(w, a)
        vs.append(A[:, None] + np.stack([w * 0.004 + r * (a * np.cos(t) + b * np.sin(t)) for t in (0, 2.0944, 4.18879)])[None])
    v = np.stack(vs, 1).reshape(-1, 3)
    me = bpy.data.meshes.new('probe')
    m = len(v) // 3
    me.vertices.add(len(v))
    me.vertices.foreach_set('co', v.astype(np.float32).ravel())
    me.loops.add(len(v))
    me.loops.foreach_set('vertex_index', np.arange(len(v), dtype=np.int32))
    me.polygons.add(m)
    me.polygons.foreach_set('loop_start', np.arange(m, dtype=np.int32) * 3)
    me.polygons.foreach_set('loop_total', np.full(m, 3, np.int32))
    me.update(calc_edges=True)
    ob = bpy.data.objects.new('probe', me)
    sc.collection.objects.link(ob)
    mt = bpy.data.materials.new('w')
    mt.use_nodes = True
    mt.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.8, 0.8, 0.8, 1)
    mt.node_tree.nodes['Principled BSDF'].inputs['Specular IOR Level'].default_value = 0
    me.materials.append(mt)
    for q in ('camera', 'diffuse', 'glossy', 'transmission', 'volume_scatter', 'shadow'):
        setattr(ob, 'visible_' + q, False)
    at = me.color_attributes.new('B', 'FLOAT_COLOR', 'POINT')
    me.color_attributes.active_color = at
    bpy.ops.object.select_all(action='DESELECT')
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    sc.render.bake.target = 'VERTEX_COLORS'

    def run():
        bpy.ops.object.bake(type='DIFFUSE')
        a = np.empty(len(v) * 4, np.float32)
        me.color_attributes['B'].data.foreach_get('color', a)
        return a.reshape(-1, 6, 3, 4)[..., :3].mean(2)

    a = two_pass(sc, sun, run)
    E = np.zeros((N, 6, 3), np.float32)
    E[ok] = a
    E = E.reshape(*n, 6, 3)  # 壁の中の点は 0 のまま。使う側（src/render/probes.ts）が、まわりの点で埋める
    np.savez(R + '/build/probe.npz', E=E.astype(np.float16), o=o, d=d, n=n, ok=ok.reshape(n))
    say('平均', a.mean((0, 1)))


if __name__ == '__main__':
    a = sys.argv[sys.argv.index('--') + 1 :]
    lm(int(a[1]), int(a[2])) if a[0] == 'lm' else probe(int(a[1]))
