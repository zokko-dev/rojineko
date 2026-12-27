"""基準画像。 blender -b -P preview.py -- 出力先 [視点名 ...]   視点は猫の目の高さ。"""

import json, math, os, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from blender_scene import *

with open(R + '/tests/views.json') as f:
    VIEWS = json.load(f)  # {名前: {eye: 目の位置, at: 見る点}}。tests/shot.mjs と同じ視点
FOV = 95  # 横の画角（度）
if __name__ == '__main__':
    a = sys.argv[sys.argv.index('--') + 1 :]
    out, names = a[0], a[1:] or list(VIEWS)
    sc, k, C, obs, pr = scene()
    C['proxy'].hide_render = True
    sky(sc)
    cd = bpy.data.cameras.new('c')
    co = bpy.data.objects.new('c', cd)
    sc.collection.objects.link(co)
    sc.camera = co
    cd.clip_start = 0.01
    cd.clip_end = 1000
    r = sc.render
    r.resolution_x, r.resolution_y = 1280, 720
    sc.cycles.samples = 96
    v = sc.view_settings
    v.view_transform = 'AgX'
    v.look = 'AgX - Medium High Contrast'
    v.exposure = 0.1
    from mathutils import Vector

    for n in names:
        p, t = VIEWS[n]['eye'], VIEWS[n]['at']
        co.location = p
        co.rotation_euler = (Vector(t) - Vector(p)).to_track_quat('-Z', 'Y').to_euler()
        cd.angle = math.radians(FOV)
        r.filepath = f'{out}/{n}.png'
        r.image_settings.file_format = 'PNG'
        bpy.ops.render.render(write_still=True)
        print('@@', n, flush=True)
