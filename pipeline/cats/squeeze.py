"""build/cats の絵と形を圧縮し、配る形（AVIF と gzip）にして public/ に置く。build.mjs が呼ぶ。引数は毛色の名前。"""

import hashlib
import io
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
import zopfli.gzip
from PIL import Image
from scipy.ndimage import binary_dilation, zoom

ROOT = Path(__file__).resolve().parents[2]
WORK, PUBLIC = ROOT / 'build/cats', ROOT / 'public'
sys.path.insert(0, str(ROOT / 'pipeline'))
from avif import COLOUR, GENTLE, rounded  # noqa: E402

# 画質。色の絵は模様がはっきりしているので低くてよく、毛筋は細かい濃淡そのものなので、消えない所まで上げる
QUALITY = dict(color=62, grain=48)
MARGIN = 6  # 使う所のまわりに残す幅（1024 画素の絵での画素）


def settle(a, use):
    """形が使わない所を、まわりの色からなだらかに埋める。縮小版で外の色がにじまず、容量も取らない。"""
    a = a.astype(np.float32)
    if a.ndim == 2:
        a = a[..., None]
    levels = [(a * use[..., None], use.astype(np.float32)[..., None])]
    while levels[-1][0].shape[0] > 1:
        levels.append(tuple(x.reshape(len(x) // 2, 2, len(x) // 2, 2, -1).sum((1, 3)) for x in levels[-1]))
    out = levels[-1][0] / np.maximum(levels[-1][1], 1e-6)
    for c, w in reversed(levels[:-1]):
        up = zoom(out, (2, 2, 1), order=1, mode='nearest', grid_mode=True)
        k = np.minimum(w, 1)
        out = up * (1 - k) + c / np.maximum(w, 1e-6) * k
    return np.clip(np.round(out), 0, 255).astype(np.uint8).squeeze()


def squeeze(name):
    grain = name == 'cat'
    source, dst = WORK / f'{name}.png', PUBLIC / f'tex/{name}_{"g" if grain else "c"}.avif'
    a = np.asarray(Image.open(source).convert('L' if grain else 'RGB'))
    use = np.asarray(Image.open(WORK / 'used.png').convert('L')) > 0
    use = binary_dilation(use, iterations=MARGIN)
    if grain:
        use = use.repeat(2, 0).repeat(2, 1)
    b = settle(a, use)
    f = io.BytesIO()
    q, style = (QUALITY['grain'], GENTLE) if grain else (QUALITY['color'], COLOUR)
    Image.fromarray(b if grain else rounded(b.astype(np.float32))).save(f, 'AVIF', quality=q, speed=3, subsampling='4:4:4', advanced=style)
    dst.write_bytes(f.getvalue())
    back = np.asarray(Image.open(f).convert('L' if grain else 'RGB'), np.float32)
    error = float(np.sqrt(np.mean((back - a)[use] ** 2)))
    return f'{dst.name} {len(f.getvalue()) / 1e3:.0f} kB 誤差 {error:.2f}'


if __name__ == '__main__':
    data = zopfli.gzip.compress((WORK / 'cat.bin').read_bytes(), numiterations=15, blocksplittingmax=0)
    (PUBLIC / 'play/cat.bin.gz').write_bytes(data)
    print(f'cat.bin.gz {len(data) / 1e3:.0f} kB', hashlib.sha256(data).hexdigest()[:8])
    with ProcessPoolExecutor() as pool:
        for note in pool.map(squeeze, ['cat', *(f'cat-{c}' for c in sys.argv[1:])]):
            print(note, flush=True)
