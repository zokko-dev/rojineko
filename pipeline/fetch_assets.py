"""素材の取得。Poly Haven（CC0）のテクスチャ・モデル・空を assets/ に置く。
使い方: python3 pipeline/fetch_assets.py   （取得済みのファイルは飛ばす）"""

import concurrent.futures as cf, hashlib, json, os, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
UA = {'User-Agent': 'asset-fetch/1.0'}

# 役割 -> Poly Haven の ID
TEXTURES = dict(
    asphalt='asphalt_02',
    concrete='concrete_floor_worn_001',
    concrete_dirty='dirty_concrete',
    cblock='concrete_wall_008',
    yakisugi='japanese_wooden_wall',
    planks_dark='weathered_planks',
    planks_grey='wood_planks_grey',
    planks_brown='brown_planks_03',
    beam='dark_wooden_planks',
    deck='weathered_brown_planks',
    hinoki='hinoki_planks',
    mortar_white='white_plaster_02',
    mortar_beige='patterned_clay_plaster',
    mortar_grey='plastered_wall_04',
    mortar_yellow='yellow_plaster',
    metal_green='green_metal_rust',
    metal_rust='rusty_metal_02',
    soil='forest_ground_04',
    gravel='gravel_floor_02',
    moss='concrete_moss',
    stone='mossy_rock',
    grass='leafy_grass',
    ishigaki='japanese_stone_wall',
    paver='concrete_pavers',
    shutter='painted_metal_shutter',
    siding='box_profile_metal_sheet',
    ftile='rectangular_facade_tiles',
)
MODELS = """exterior_aircon_unit potted_plant_01 potted_plant_02 potted_plant_04 planter_pot_clay planter_box_01 planter_box_02
plastic_crate_02 plastic_crate_03 wooden_bucket_01 wooden_bucket_02 watering_can_metal_01 wooden_ladder metal_trash_can
shrub_01 shrub_03 shrub_04 fern_02 rock_moss_set_02 jacaranda_tree dandelion_01 periwinkle_plant weed_plant_02 nettle_plant
wooden_stool_01 garden_hose_wall_mounted_01 concrete_cat_statue plastic_broom cardboard_box_01 calathea_orbifolia_01
island_tree_01 tree_small_02 wicker_basket_01 wicker_basket_02 food_apple_01 lemon sweet_potato yellow_onion standing_chalkboard_01 painted_wooden_bench plastic_monobloc_chair_01 wooden_crate_01""".split()
# 材質名 -> (素材, 透過画像のキー)。glTF の JPG には透過が入らないので別に取る
ALPHA = dict(
    shrub_01=('shrub_01', 'Alpha'),
    shrub_03=('shrub_03', 'Alpha'),
    shrub_04=('shrub_04', 'Alpha'),
    fern_02=('fern_02', 'Alpha'),
    dandelion_01=('dandelion_01', 'Alpha'),
    jacaranda_tree_leaves=('jacaranda_tree', 'leaves_alpha'),
    island_tree_01_leaves=('island_tree_01', 'leaves_alpha'),
    tree_small_02_leaves=('tree_small_02', 'leaves_alpha'),
    periwinkle_plant=('periwinkle_plant', 'opacity'),
    calathea_orbifolia_01=('calathea_orbifolia_01', 'Alpha'),
    nettle_plant=('nettle_plant', 'Alpha'),
    weed_plant_02=('weed_plant_02', 'Alpha'),
    potted_plant_01_leaves=('potted_plant_01', 'leaves_alpha'),
    potted_plant_02_leaves=('potted_plant_02', 'leaves_alpha'),
    plastic_crate_02=('plastic_crate_02', 'Alpha'),
    plastic_broom_bristles=('plastic_broom', 'Alpha'),
    exterior_aircon_unit_02=('exterior_aircon_unit', '01_opacity'),
    exterior_aircon_unit_rusted_02=('exterior_aircon_unit', 'rusted_02_opacity'),
)
SKY = 'kloofendal_48d_partly_cloudy_puresky'
FONTS = 'shipporiminchob1/ShipporiMinchoB1-Bold zenkakugothicnew/ZenKakuGothicNew-Black zenmarugothic/ZenMaruGothic-Bold delagothicone/DelaGothicOne-Regular kleeone/KleeOne-SemiBold'.split()


def api(i):
    return json.load(urllib.request.urlopen(urllib.request.Request(f'https://api.polyhaven.com/files/{i}', headers=UA), timeout=60))


def get(url, path, md5=None):
    if os.path.exists(path):
        return
    os.makedirs(os.path.dirname(path), exist_ok=True)
    b = urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=300).read()
    if md5 and hashlib.md5(b).hexdigest() != md5:
        raise RuntimeError(f'md5 不一致: {url}')
    with open(path + '.part', 'wb') as f:
        f.write(b)
    os.replace(path + '.part', path)


def texture(role, i):
    d = api(i)
    n = 0
    for k, out in (('Diffuse', 'diff'), ('nor_gl', 'nor'), ('arm', 'arm')):
        f = d[k]['2k']['jpg']
        get(f['url'], f'{ROOT}/assets/tex/{role}_{out}.jpg', f['md5'])
        n += f['size']
    return f'tex {role} {n / 1e6:.1f} MB'


def model(i, res='1k'):
    f = api(i)['gltf'][res]['gltf']
    base = f'{ROOT}/assets/models/{i}'
    n = f['size']
    for rel, g in f['include'].items():
        p = os.path.normpath(os.path.join(base, rel))
        if not p.startswith(base + os.sep):
            raise RuntimeError(f'想定外のパス: {rel}')
        get(g['url'], p, g['md5'])
        n += g['size']
    get(f['url'], f'{base}/{i}.gltf', f['md5'])
    return f'model {i} {n / 1e6:.1f} MB'


def alpha(mat, i, key):
    f = api(i)[key]['1k']['png']
    get(f['url'], f'{ROOT}/assets/alpha/{mat}.png', f['md5'])
    return f'alpha {mat}'


def sky():
    f = api(SKY)['hdri']['4k']['hdr']
    get(f['url'], f'{ROOT}/assets/sky/sky_4k.hdr', f['md5'])
    return 'sky'


def font(path):
    """看板の書体（Google Fonts、OFL）。"""
    get(f'https://raw.githubusercontent.com/google/fonts/main/ofl/{path}.ttf', f'{ROOT}/assets/fonts/{os.path.basename(path)}.ttf')
    return f'font {path}'


if __name__ == '__main__':
    with cf.ThreadPoolExecutor(8) as ex:
        jobs = (
            [ex.submit(texture, r, i) for r, i in TEXTURES.items()]
            + [ex.submit(model, i) for i in MODELS]
            + [ex.submit(alpha, m, *v) for m, v in ALPHA.items()]
            + [ex.submit(font, f) for f in FONTS]
            + [ex.submit(sky)]
        )
        for j in cf.as_completed(jobs):
            print(j.result(), flush=True)
