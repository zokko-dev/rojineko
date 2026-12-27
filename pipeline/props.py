"""小物のモデルを、まとめ・軽量化・原点そろえをして build/props_tree.* と build/props_small.*（.blend・.json・.glb）に出す。
.blend は光の焼き込みに、.glb は当たり判定と、配る形（shapes/build.mjs）を作るのに使う。配る木の葉と細い枝は、元の素材から別に作る（shapes/sprigs.py・tubes.py）。
blender -b -P props.py -- tree   木だけ（重いので分けて並列に走らせる）
blender -b -P props.py -- small  そのほか"""

import json, os, sys
import bpy, bmesh, numpy as np
from mathutils import Matrix, Vector

R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
A = R + '/assets/models/'
# 名前: (素材, 使う物の名前の先頭, 目標の三角形数, 追加)。追加の far は、遠くで使う軽い形の三角形の数
P = dict(
    ac1=('exterior_aircon_unit', ['exterior_aircon_unit'], 7000, dict(exact=True, cut=-0.01, far=1350)),
    ac2=('exterior_aircon_unit', ['exterior_aircon_unit_rusted'], 7000, dict(cut=-0.01)),
    potplant_a=('potted_plant_01', ['potted_plant_01'], 15000, dict(far=3900)),
    potplant_b=('potted_plant_02', ['potted_plant_02'], 11000, dict(far=2500)),
    potplant_c=('potted_plant_04', ['potted_plant_04'], 6000, {}),
    claypot=('planter_pot_clay', [''], 2400, {}),
    planter1=('planter_box_01', [''], 3000, dict(far=700)),
    planter2=('planter_box_02', [''], 3500, {}),
    crate_y=('plastic_crate_02', [''], 5800, dict(far=1300)),
    crate_r=('plastic_crate_03', [''], 9000, dict(far=2100)),
    bucket=('wooden_bucket_01', [''], 4000, dict(far=900)),
    tub=('wooden_bucket_02', [''], 5000, {}),
    can=('watering_can_metal_01', [''], 5000, dict(far=900)),
    ladder=('wooden_ladder', [''], 3500, {}),
    trashcan=(
        'metal_trash_can',
        ['metal_trash_can', 'metal_trash_can_handle_left', 'metal_trash_can_handle_right'],
        5000,
        dict(exact=True),
    ),
    stool=('wooden_stool_01', [''], 4000, dict(far=700)),
    hose=('garden_hose_wall_mounted_01', [''], 7000, dict(keepz=True, far=1360)),
    catstatue=('concrete_cat_statue', [''], 9000, dict(far=1400)),
    broom=('plastic_broom', [''], 6000, dict(keepy=True)),
    box=('cardboard_box_01', [''], 3500, {}),
    # 木: n 葉の数, ls 葉の拡大, lt 葉の三角形, br 枝の数, bt 枝の三角形, tk 幹の三角形, k 全体の拡大。 *_l は遠くで、*_f はもっと遠くで使う軽い形
    tree=('jacaranda_tree', [''], 0, dict(tree=dict(n=13000, ls=1.95, lt=110000, br=900, bt=24000, tk=9000, k=0.255))),
    tree_l=('jacaranda_tree', [''], 0, dict(tree=dict(n=3000, ls=3.4, lt=15000, br=220, bt=5000, tk=1500, k=0.255))),
    tree_far=('jacaranda_tree', [''], 0, dict(tree=dict(n=900, ls=4.6, lt=3600, br=60, bt=900, tk=500, k=0.255))),
    kusu=('island_tree_01', [''], 0, dict(tree=dict(n=17000, ls=1.8, lt=66000, br=1100, bt=15000, tk=7000, k=2.5, foot=0.16))),
    kusu_l=('island_tree_01', [''], 0, dict(tree=dict(n=4200, ls=3.2, lt=17000, br=260, bt=5000, tk=2200, k=2.5, foot=0.16))),
    zelk=('tree_small_02', [''], 0, dict(tree=dict(n=15000, ls=1.8, lt=60000, br=950, bt=14000, tk=5000, k=2.1))),
    zelk_l=('tree_small_02', [''], 0, dict(tree=dict(n=3800, ls=3.2, lt=15000, br=240, bt=4500, tk=1500, k=2.1))),
    zelk_f=('tree_small_02', [''], 0, dict(tree=dict(n=1300, ls=5.2, lt=4600, br=60, bt=900, tk=500, k=2.1))),
    kusu_f=('island_tree_01', [''], 0, dict(tree=dict(n=1500, ls=5.2, lt=5200, br=60, bt=900, tk=600, k=2.5, foot=0.16))),
    basket1=('wicker_basket_01', [''], 5000, {}),
    basket2=('wicker_basket_02', ['wicker_basket_02_base'], 4500, dict(far=1000)),
    apple=('food_apple_01', [''], 260, {}),
    yuzu=('lemon', [''], 220, {}),
    potato=('sweet_potato', [''], 200, {}),
    onion=('yellow_onion', [''], 260, {}),
    aboard=('standing_chalkboard_01', [''], 2400, {}),
    bench=('painted_wooden_bench', [''], 700, {}),
    chair=('plastic_monobloc_chair_01', [''], 3400, dict(far=720)),
    crate_w=('wooden_crate_01', ['wooden_crate_01'], 3600, dict(far=640)),
    rock_a=('rock_moss_set_02', ['rock_moss_set_02_rock07'], 4000, dict(keepz=True)),
    rock_b=('rock_moss_set_02', ['rock_moss_set_02_rock08'], 4000, dict(keepz=True)),
    rock_c=('rock_moss_set_02', ['rock_moss_set_02_rock09'], 4000, dict(keepz=True)),
    rock_d=('rock_moss_set_02', ['rock_moss_set_02_rock10'], 4000, dict(keepz=True)),
)
for a, b in zip('abcd', 'abcd'):
    P['fern_' + a] = ('fern_02', ['fern_02_' + b], 2400, dict(keepz=True, plant=True))
    P['shrub3_' + a] = ('shrub_03', ['shrub_03_' + b], 1500, dict(plant=True, far=480))
for a in 'abcd':
    P['dandelion_' + a] = ('dandelion_01', [f'dandelion_01_{a}_LOD0'], 1600, dict(plant=True, far=dict(a=450, b=600, c=450, d=350)[a]))
for a in 'abcde':
    P['weed_' + a] = ('weed_plant_02', [f'weed_plant_02_{a}_LOD0'], 700, dict(plant=True))
for i in range(1, 7):
    P[f'periwinkle_{i}'] = ('periwinkle_plant', [f'periwinkle_plant_0{i}_LOD0'], 2000, dict(plant=True))
P['periwinkle_1'][3]['far'], P['periwinkle_2'][3]['far'] = 880, 700  # 小さな葉が多く、少ないとすかすかになる
for a, b in zip('abc', ('tall_a', 'medium_a', 'small_a')):
    P['nettle_' + a] = ('nettle_plant', [f'nettle_plant_{b}_LOD0'], 1400, dict(plant=True, far=540))
P['calathea_b'] = ('calathea_orbifolia_01', ['calathea_orbifolia_01_b'], 2500, dict(plant=True))
for i, a in enumerate('abc'):
    P['shrub1_' + a] = ('shrub_01', [''], 5000, dict(plant=True, cluster=i))
P['shrub1_b'][3]['far'] = 1300
for i, a in enumerate('ab'):
    P['shrub4_' + a] = ('shrub_04', [''], 4000, dict(plant=True, cluster=i))
P['shrub4_b'][3]['far'] = 1050


def islands(me):
    """つながった部分ごとの番号（頂点ごと）。"""
    n = len(me.vertices)
    e = np.empty(len(me.edges) * 2, np.int32)
    me.edges.foreach_get('vertices', e)
    e = e.reshape(-1, 2)
    lab = np.arange(n)
    while True:
        m = np.minimum(lab[e[:, 0]], lab[e[:, 1]])
        old = lab.copy()
        np.minimum.at(lab, e[:, 0], m)
        np.minimum.at(lab, e[:, 1], m)
        lab = lab[lab]
        if (lab == old).all():
            return lab


def keep(o, vm):
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bm.verts.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[bm.verts[i] for i in np.nonzero(~vm)[0]], context='VERTS')
    bm.to_mesh(o.data)
    bm.free()


def coords(me):
    a = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get('co', a)
    return a.reshape(-1, 3)


def ntri(me):
    me.calc_loop_triangles()
    return len(me.loop_triangles)


def decimate(o, target):
    n = ntri(o.data)
    if n <= target:
        return
    m = o.modifiers.new('d', 'DECIMATE')
    m.ratio = target / n
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.modifier_apply(modifier='d')


def join(obs, name):
    bpy.ops.object.select_all(action='DESELECT')
    for o in obs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = obs[0]
    if len(obs) > 1:
        bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    o.name = o.data.name = name
    return o


def tree(o, t):
    """葉を間引いて大きくし、幹と枝を軽くする。当たり判定に使う幹の形は、export.py がここで作った形から取る。"""
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.select_all(action='DESELECT')
    o.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.separate(type='MATERIAL')
    bpy.ops.object.mode_set(mode='OBJECT')
    parts = [q for q in bpy.context.selected_objects]
    g = np.random.default_rng(1)
    out = []
    for q in parts:
        nm = q.data.materials[0].name
        lab = islands(q.data)
        ids, inv, cnt = np.unique(lab, return_inverse=True, return_counts=True)
        print('  木', nm, ntri(q.data), '島', len(ids), '平均頂点', cnt.mean())
        if 'leaves' in nm:
            f = min(1.0, t['n'] / len(ids))
            kp = g.random(len(ids)) < f
            c = coords(q.data)
            cen = np.stack([np.bincount(inv, c[:, k]) / cnt for k in range(3)], 1)
            q.data.vertices.foreach_set('co', (cen[inv] + (c - cen[inv]) * t['ls']).astype(np.float32).ravel())
            keep(q, kp[inv])
            decimate(q, t['lt'])
        elif 'branches' in nm:
            size = cnt[inv]
            order = np.sort(cnt)[::-1]
            th = order[min(len(order) - 1, t['br'])]
            keep(q, size >= th)
            decimate(q, t['bt'])
        else:
            if t.get('foot'):
                keep(q, coords(q.data)[:, 2] >= t['foot'])  # 根もとに付いている砂地を落とす
            c = coords(q.data)
            lo, h = c[:, 2].min(), np.ptp(c[:, 2])
            b = c[c[:, 2] < lo + 0.04 * h]
            t['root'] = ((b.min(0) + b.max(0)) / 2 * t['k']).tolist()
            decimate(q, t['tk'])
        out.append(q)
    return out


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    only = sys.argv[sys.argv.index('--') + 1 :] if '--' in sys.argv else []
    assets = sorted({v[0] for v in P.values()})
    wood = {v[0] for v in P.values() if v[3].get('tree')}
    assets = [a for a in assets if (a in wood) == (only == ['tree'])] if only else assets
    made, info = [], {}
    for asset in assets:
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=f'{A}{asset}/{asset}.gltf')
        src = [o for o in bpy.data.objects if o not in before and o.type == 'MESH']
        for name, (a, sel, target, x) in P.items():
            if a != asset:
                continue
            use = [o for o in src if any(o.name == s if x.get('exact') else o.name.startswith(s) for s in sel)]
            cp = []
            for o in use:
                c = o.copy()
                c.data = o.data.copy()
                c.parent = None
                c.matrix_world = o.matrix_world.copy()
                bpy.context.scene.collection.objects.link(c)
                cp.append(c)
            if x.get('tree'):
                t = x['tree']
                o = join(tree(join(cp, name), t), name)
                o.data.transform(Matrix.Scale(t['k'], 4))
            else:
                if name.startswith('potplant') and len(cp) > 2:
                    for c in cp:
                        if 'pebbles' in c.name or 'dirt' in c.name:
                            decimate(c, 1200)
                        elif 'pot' in c.name.split('_')[-1]:
                            decimate(c, 2400)
                        elif 'stem' in c.name:
                            decimate(c, 1500)
                        elif 'leaves' in c.name:
                            decimate(c, 11000)
                o = join(cp, name)
                if 'cluster' in x:
                    c = coords(o.data)
                    lab = islands(o.data)
                    ids, inv, cnt = np.unique(lab, return_inverse=True, return_counts=True)
                    cx = np.bincount(inv, c[:, 0]) / cnt
                    base = c[c[:, 2] < 0.02, 0]
                    h = np.sort(base)
                    gaps = np.nonzero(np.diff(h) > 0.08)[0]
                    cen = [s.mean() for s in np.split(h, gaps + 1)]
                    own = np.abs(cx[:, None] - np.array(cen)[None]).argmin(1)
                    print('  株', name, len(cen))
                    keep(o, (own == x['cluster'] % len(cen))[inv])
                if 'cut' in x:
                    keep(o, coords(o.data)[:, 2] >= x['cut'])
                decimate(o, target)
            c = coords(o.data)
            lo, hi = c.min(0), c.max(0)
            base = c[c[:, 2] < lo[2] + 0.05 * (hi[2] - lo[2])] if x.get('plant') else c
            mid = (base.min(0) + base.max(0)) / 2
            off = np.array([mid[0], 0 if x.get('keepy') else mid[1], 0 if x.get('keepz') else lo[2]])
            if name == 'hose':
                off[:] = 0
            if name[:4] in ('zelk', 'kusu'):
                off[:2] = x['tree']['root'][:2]  # 傾いた木は、幹の根もとを原点にする
            o.data.transform(Matrix.Translation(-Vector(off.tolist())))
            c = coords(o.data)
            o.matrix_world = Matrix()
            made.append(o)
            info[name] = dict(
                off=off.round(6).tolist(),
                lo=c.min(0).round(4).tolist(),
                hi=c.max(0).round(4).tolist(),
                tris=ntri(o.data),
                mats=[m.name for m in o.data.materials],
                plant=bool(x.get('plant') or x.get('tree')),
                **({'tree': x['tree']} if x.get('tree') else {}),
            )
            print('@', name, info[name]['tris'], info[name]['lo'], info[name]['hi'], flush=True)
        for o in src:
            bpy.data.objects.remove(o, do_unlink=True)
    # 遠くで使う軽い形（*_l）は、配る形を作るときに、近くの形の点を選んで作る（shapes/fars.mjs）。ここでは三角形の数だけ決める。少ないと形が崩れる物は、P の far に書いた数にする
    for n, i in list(info.items()):
        x = P[n][3]
        if i['tris'] >= 1200 and not x.get('tree'):
            info[n + '_l'] = dict(i, tris=x.get('far', int(i['tris'] * (0.22 if i['plant'] or n.startswith('potplant') else 0.15))))
    for o in list(bpy.data.objects):
        if o not in made:
            bpy.data.objects.remove(o, do_unlink=True)
    tag = '_' + only[0] if only else ''
    bpy.data.libraries.write(f'{R}/build/props{tag}.blend', set(made), fake_user=True)
    json.dump(info, open(f'{R}/build/props{tag}.json', 'w'))
    bpy.ops.export_scene.gltf(
        filepath=f'{R}/build/props{tag}.glb', export_format='GLB', export_image_format='NONE', export_yup=True, export_animations=False
    )
    print('合計', sum(i['tris'] for i in info.values()))


main()
