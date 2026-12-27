"""小物と木の絵を、小さくして書き出す。遠くの形の見た目を、近くの形と比べるのに使う（look.ts）。
assets/models/・assets/alpha/ と build/props_*.glb -> build/shapes/paints/（材質ごとに、色と透け）"""

import glob, json, os, struct
import numpy as np
from PIL import Image

R = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
N = 512

os.makedirs(R + '/build/shapes/paints', exist_ok=True)
names = set()
for path in glob.glob(R + '/build/props_*.glb'):
    b = open(path, 'rb').read()
    names |= {m['name'].split('.')[0] for m in json.loads(b[20 : 20 + struct.unpack('<I', b[12:16])[0]])['materials']}
found = {}
for path in sorted(glob.glob(R + '/assets/models/*/*.gltf')):
    j = json.load(open(path))
    for m in j.get('materials', []):
        t = m['pbrMetallicRoughness'].get('baseColorTexture')
        if t:
            found.setdefault(m['name'], os.path.dirname(path) + '/' + j['images'][j['textures'][t['index']]['source']]['uri'])
for name in sorted(names):
    o = np.full((N, N, 4), 255, np.uint8)
    o[..., :3] = np.asarray(Image.open(found[name]).convert('RGB').resize((N, N), Image.BOX)) if name in found else 128
    alpha = f'{R}/assets/alpha/{name}.png'
    if os.path.exists(alpha):
        o[..., 3] = np.asarray(Image.open(alpha).convert('L').resize((N, N), Image.BOX))
    o.tofile(f'{R}/build/shapes/paints/{name}')
print('絵', len(names), '絵のない材質', sorted(names - set(found)))
