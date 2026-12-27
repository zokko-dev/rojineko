"""材質表。tex=テクスチャの組, m=模様 1 枚の実寸(m), tint=色の掛け率, rough=(加算, 倍率), metal, nor=凹凸の強さ。"""


def M(tex=None, m=2.0, tint=(1, 1, 1), rough=(0, 1), metal=0.0, nor=1.0, col=None, var=0.12, **k):
    return dict(tex=tex, m=m, tint=list(tint), rough=list(rough), metal=metal, nor=nor, col=col, var=var, **k)


def F(col, rough, metal=0.0, var=0.08, **k):
    return M(None, 1.0, col=list(col), rough=(rough, 0), metal=metal, var=var, **k)


MATERIALS = dict(
    asphalt=M('asphalt', 2.6, (0.92, 0.93, 0.95), var=0.35, grime='ground'),
    concrete=M('concrete', 2.4, (0.80, 0.79, 0.76), var=0.18, grime='ground'),
    concrete_dirty=M('concrete_dirty', 1.9, (0.72, 0.71, 0.68), var=0.22, grime='ground'),
    cblock=M('cblock', 1.6, var=0.10, grime='wall'),
    stone=M('stone', 1.3, (0.80, 0.84, 0.90), var=0.2),
    gravel=M('gravel', 1.6, (0.80, 0.78, 0.74), var=0.15),
    soil=M('soil', 1.8, (0.78, 0.74, 0.66), var=0.2),
    grassground=M('grass', 2.2, (0.62, 0.70, 0.50), var=0.3),
    yakisugi=M('yakisugi', 2.6, (1.35, 1.2, 1.08), var=0.1, grime='wall'),
    planks_dark=M('planks_dark', 2.0, (0.80, 0.70, 0.60), var=0.25, grime='wall'),
    planks_grey=M('planks_grey', 2.0, (1.0, 0.95, 0.88), var=0.3, grime='wall'),
    planks_brown=M('planks_brown', 2.0, (0.80, 0.70, 0.58), var=0.2),
    beam=M('beam', 1.6, (0.62, 0.52, 0.44), var=0.25),
    deck=M('deck', 2.0, (1.0, 0.93, 0.84), var=0.25),
    hinoki=M('hinoki', 1.6, (1.0, 0.95, 0.85), var=0.15),
    hinoki_dark=M('hinoki', 1.6, (0.38, 0.26, 0.17), var=0.2),
    mortar_white=M('mortar_white', 3.0, (1.32, 1.30, 1.25), var=0.06, grime='wall'),
    mortar_beige=M('mortar_beige', 2.2, (1.22, 1.30, 1.25), var=0.06, nor=0.7, grime='wall'),
    mortar_grey=M('mortar_grey', 2.6, (0.98, 0.99, 1.0), var=0.06, grime='wall'),
    mortar_yellow=M('mortar_yellow', 3.0, (1.12, 1.02, 0.92), var=0.06, grime='wall'),
    tin=M('metal_rust', 2.4, (0.62, 0.66, 0.68), metal=0.0, rough=(0.05, 0.9), var=0.2),
    copper=F((0.23, 0.31, 0.28), 0.62, 0, 0.25),
    iron=F((0.075, 0.07, 0.066), 0.55, 0.6, 0.3),
    kawara=M('concrete', 1.3, (0.215, 0.225, 0.240), rough=(-0.02, 0.85), nor=0.8, var=0.30),
    kawara_far=M('kawara_far', 2.12, var=0.25),
    alu=F((0.20, 0.175, 0.155), 0.38, 0.75),
    steel=F((0.36, 0.37, 0.38), 0.42, 0.8, 0.15),
    steelgrey=F((0.42, 0.44, 0.44), 0.42, 0.1),
    gutter=F((0.17, 0.12, 0.095), 0.40, 0),
    plastic=F((0.66, 0.63, 0.56), 0.45, 0),
    brass=F((0.55, 0.40, 0.16), 0.35, 0.9),
    rubber=F((0.05, 0.05, 0.05), 0.6),
    wire=F((0.022, 0.022, 0.024), 0.6),
    black=F((0.012, 0.012, 0.012), 0.9),
    insul=F((0.72, 0.71, 0.67), 0.18),
    sign=F((0.70, 0.70, 0.66), 0.35),
    postbox=F((0.36, 0.055, 0.04), 0.38),
    concrete_pole=M('concrete', 2.0, (0.86, 0.85, 0.82), var=0.1),
    bamboo=F((0.40, 0.31, 0.15), 0.48, 0, 0.35),
    rope=F((0.36, 0.29, 0.18), 0.9),
    glass=F((0.02, 0.025, 0.025), 0.04, kind='glass'),
    glass_far=F((0.03, 0.04, 0.05), 0.08, kind='glass'),
    frost=F((0.52, 0.55, 0.54), 0.35),
    room=F((0.018, 0.016, 0.014), 0.9),
    curtain=F((0.62, 0.59, 0.52), 0.9, kind='curtain'),
    shoji=F((0.80, 0.76, 0.66), 0.9),
    cloth_white=F((0.80, 0.80, 0.78), 0.9, kind='cloth'),
    cloth_blue=F((0.22, 0.38, 0.55), 0.9, kind='cloth'),
    cloth_indigo=F((0.035, 0.055, 0.14), 0.9, kind='cloth'),
    water=F((0.01, 0.015, 0.012), 0.03, kind='glass'),
    # ---- 広げた町（神社・商店街・家並み）
    ishigaki=M('ishigaki', 2.6, (0.80, 0.80, 0.76), var=0.12, grime='wall'),
    paver=M('paver', 1.9, (1.42, 1.38, 1.34), var=0.12, grime='ground'),
    granite=M('concrete', 1.7, (1.75, 1.70, 1.60), var=0.16, grime='ground'),
    granite_dark=M('concrete', 1.7, (0.62, 0.63, 0.60), var=0.2, grime='ground'),
    gravel_white=M('gravel', 1.5, (1.02, 0.99, 0.92), var=0.1),
    leafsoil=M('soil', 1.8, (0.92, 0.78, 0.60), var=0.2),
    shutter=M('shutter', 1.8, (0.72, 0.72, 0.69), var=0.05, grime='wall'),
    shutter_green=M('shutter', 1.8, (0.34, 0.46, 0.40), var=0.05, grime='wall'),
    shutter_beige=M('shutter', 1.8, (0.80, 0.70, 0.52), var=0.05, grime='wall'),
    siding_blue=M('siding', 1.6, (0.34, 0.46, 0.56), var=0.05, grime='wall'),
    siding_brown=M('siding', 1.6, (0.42, 0.31, 0.24), var=0.05, grime='wall'),
    siding_cream=M('siding', 1.6, (0.86, 0.80, 0.66), var=0.05, grime='wall'),
    siding_grey=M('siding', 1.6, (0.52, 0.54, 0.54), var=0.06, grime='wall'),
    ftile_brown=M('ftile', 1.4, (0.62, 0.38, 0.26), rough=(-0.15, 0.9), var=0.06, grime='wall'),
    ftile_white=M('ftile', 1.4, (1.05, 1.02, 0.94), rough=(-0.15, 0.9), var=0.05, grime='wall'),
    ftile_green=M('ftile', 1.4, (0.34, 0.50, 0.42), rough=(-0.15, 0.9), var=0.06, grime='wall'),
    mortar_green=M('mortar_white', 3.0, (0.86, 1.02, 0.84), var=0.06, grime='wall'),
    mortar_pink=M('mortar_beige', 2.2, (1.50, 1.26, 1.10), var=0.06, nor=0.7, grime='wall'),
    mortar_blue=M('mortar_white', 3.0, (0.82, 0.96, 1.06), var=0.06, grime='wall'),
    mortar_brown=M('mortar_beige', 2.2, (0.78, 0.62, 0.48), var=0.06, nor=0.7, grime='wall'),
    shikkui=M('mortar_white', 3.0, (1.58, 1.56, 1.50), var=0.05, nor=0.6, grime='wall'),
    shikkui_black=M('mortar_grey', 2.6, (0.13, 0.13, 0.135), rough=(-0.25, 0.9), var=0.06, nor=0.6, grime='wall'),
    rc=M('concrete', 2.4, (0.96, 0.95, 0.92), var=0.08, grime='wall'),
    rc_dark=M('concrete', 2.4, (0.66, 0.66, 0.64), var=0.08, grime='wall'),
    planks_red=M('planks_grey', 2.0, (0.92, 0.48, 0.34), var=0.22, grime='wall'),
    planks_green=M('planks_grey', 2.0, (0.44, 0.62, 0.50), var=0.15, grime='wall'),
    planks_new=M('hinoki', 1.6, (0.80, 0.62, 0.42), var=0.2),
    hinoki_aged=M('hinoki', 1.6, (0.66, 0.57, 0.48), var=0.2),
    bamboo_old=F((0.25, 0.185, 0.095), 0.55, 0, 0.4),
    lamp=F((13.0, 11.6, 9.2), 0.5, kind='emit'),
    mountain=F((0.045, 0.070, 0.035), 0.95),
    fw_white=F((0.62, 0.60, 0.55), 0.85),
    fw_beige=F((0.44, 0.39, 0.31), 0.85),
    fw_grey=F((0.30, 0.31, 0.31), 0.85),
    fw_dark=F((0.075, 0.058, 0.045), 0.85),
    fw_yellow=F((0.42, 0.29, 0.13), 0.85),
    fw_glass=F((0.035, 0.045, 0.055), 0.25),
    fw_frame=F((0.16, 0.14, 0.125), 0.5),
    fw_wood=F((0.115, 0.080, 0.055), 0.85),
    fw_floor=F((0.33, 0.32, 0.30), 0.9),
    vermilion=M('mortar_grey', 2.6, (1.15, 0.21, 0.085), rough=(-0.22, 0.9), var=0.10, nor=0.5),
    torii_black=F((0.030, 0.030, 0.032), 0.45),
    gold=F((0.62, 0.44, 0.16), 0.34, 0.85),
    sacred=F((0.86, 0.85, 0.80), 0.85),
    straw=F((0.52, 0.42, 0.22), 0.9, var=0.2),
    dohan=M('dohan', 1.8, (0.66, 0.68, 0.64), var=0.10),
    kawara_brown=M('concrete', 1.3, (0.36, 0.155, 0.085), rough=(-0.12, 0.80), nor=0.8, var=0.30),
    kawara_silver=M('concrete', 1.3, (0.36, 0.37, 0.385), rough=(-0.10, 0.85), nor=0.8, var=0.26),
    kawara_far_b=M('kawara_far', 2.12, (1.9, 0.95, 0.55), var=0.25),
    tin_blue=M('mortar_grey', 2.6, (0.20, 0.36, 0.54), rough=(-0.36, 0.9), var=0.10, nor=0.4),
    tin_green=M('metal_green', 2.2, (0.80, 0.95, 0.80), rough=(0, 0.9), var=0.12),
    tin_brown=M('mortar_grey', 2.6, (0.36, 0.22, 0.16), rough=(-0.36, 0.9), var=0.10, nor=0.4),
    tin_grey=M('mortar_grey', 2.6, (0.52, 0.55, 0.56), rough=(-0.36, 0.9), var=0.10, nor=0.4),
    signs=M('signs', 1.0, var=0.04),
    noren=M('signs', 1.0, var=0.03, kind='cloth'),
    cloth_red=F((0.46, 0.075, 0.055), 0.9, kind='cloth'),
    cloth_green=F((0.10, 0.26, 0.14), 0.9, kind='cloth'),
    cloth_cream=F((0.74, 0.66, 0.50), 0.9, kind='cloth'),
    cloth_navy=F((0.05, 0.08, 0.17), 0.9, kind='cloth'),
    paint_red=F((0.44, 0.05, 0.035), 0.38),
    paint_blue=F((0.05, 0.14, 0.32), 0.38),
    paint_white=F((0.72, 0.72, 0.69), 0.42),
    paint_green=F((0.07, 0.19, 0.12), 0.42),
    paint_cream=F((0.68, 0.58, 0.40), 0.42),
    paint_yellow=F((0.72, 0.48, 0.06), 0.42),
    paint_black=F((0.022, 0.022, 0.024), 0.4),
    chrome=F((0.62, 0.62, 0.62), 0.18, 0.95),
    stainless=F((0.55, 0.56, 0.57), 0.32, 0.85),
    leaf=F((0.10, 0.20, 0.045), 0.7, var=0.3),
    cabbage=F((0.40, 0.54, 0.25), 0.6, var=0.2),
    cabbage_leaf=F((0.22, 0.36, 0.13), 0.62, var=0.25),
    fishskin=F((0.42, 0.46, 0.50), 0.28, 0.3, 0.25),
    ice=F((0.80, 0.84, 0.86), 0.35),
    meatred=F((0.42, 0.10, 0.08), 0.45),
    breadcol=F((0.55, 0.32, 0.12), 0.6, 0, 0.25),
    cedar_bark=M('beam', 1.6, (1.15, 0.82, 0.62), var=0.2),
    cloth_black=F((0.022, 0.022, 0.024), 0.6, kind='cloth'),  # 提灯の口輪。胴と一緒に揺れる
)


_mean = {}


def mean(d):
    """画像の平均の色（線形）に色の掛け率をかけたものと、平均の粗さ。"""
    if not d['tex']:
        return [*d['col'], d['rough'][0], 0.0, 0.0, 0.0]
    if d['tex'] not in _mean:
        import os, numpy as np
        from PIL import Image

        a = (
            np.asarray(
                Image.open(f'{os.path.dirname(os.path.dirname(os.path.abspath(__file__)))}/build/tex/{d["tex"]}_c.png')
                .convert('RGBA')
                .resize((256, 256)),
                np.float32,
            )
            / 255
        )
        c = np.where(a[..., :3] <= 0.04045, a[..., :3] / 12.92, ((a[..., :3] + 0.055) / 1.055) ** 2.4)
        _mean[d['tex']] = [*c.mean((0, 1)).tolist(), float(a[..., 3].mean())]
    m = _mean[d['tex']]
    return [m[i] * d['tint'][i] for i in range(3)] + [min(max(m[3] * d['rough'][1] + d['rough'][0], 0.08), 1.0), 0.0, 0.0, 0.0]


def groups():
    """描画の組。画像と計算のしかたが同じ材質をまとめ、色や粗さの違いは色見本（PALETTE の番号）で持つ。
    戻り値は (組の一覧, {材質: (組, 番号)}, 色見本)。色見本の 1 行 = 色 3, むら, 粗さ 2, 金属, 模様の実寸, 凹凸, 平均の色 3, 平均の粗さ, 予備 3（平均は、画像を貼らずに描く遠くの形で使う）。"""
    alone = {'asphalt', 'soil', 'grassground', 'shoji', 'glass', 'glass_far', 'water', 'curtain', 'lamp'}
    G, at, pal = {}, {}, []
    for n, d in MATERIALS.items():
        dark = n in ('room', 'wire', 'black')  # 影を落とさない暗い面
        key = (
            n
            if n in alone
            else 'cloth'
            if d.get('kind') == 'cloth' and not d['tex']
            else 'dark'
            if dark
            else 'flat'
            if not d['tex']
            else f'{d["tex"]}|{d.get("grime") or ""}|{d.get("kind", "")}'
        )
        q = next((g for g, v in G.items() if v['key'] == key), None)
        if q is None:
            q = n if key == n or d['tex'] else key
            G[q] = dict(key=key, tex=d['tex'], grime=d.get('grime'), kind=d.get('kind'))
        at[n] = (q, len(pal))
        c = d['tint'] if d['tex'] else d['col']
        pal.append([*c, d['var'], d['rough'][0], d['rough'][1], d['metal'], d['m'], d['nor'], *mean(d)])
    assert len(pal) < 256
    return {g: {k: x for k, x in v.items() if k != 'key'} for g, v in G.items()}, at, pal
