"""build/cats の絵と形を圧縮し、配る形（AVIF と gzip）にして public/ に置く。build.mjs が呼ぶ。"""

import hashlib
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
import zopfli.gzip
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'pipeline'))
from avif import write  # noqa: E402


def squeeze(kind):
    work, public = ROOT / 'build/cats', ROOT / 'public'
    data = zopfli.gzip.compress((work / f'cat-{kind}.bin').read_bytes(), numiterations=15, blocksplittingmax=0)
    (public / f'play/cat-{kind}.bin.gz').write_bytes(data)
    note = f'cat-{kind} 形 {len(data) / 1e3:.0f} kB'
    # 絵の圧縮は 1 枚に数分かかるので、前と同じ絵なら飛ばす
    source, photo, last = work / f'cat-{kind}.png', public / f'tex/cat-{kind}_c.avif', work / f'cat-{kind}.sha'
    mark = hashlib.sha256(source.read_bytes()).hexdigest()
    if photo.exists() and last.exists() and last.read_text() == mark:
        return f'{note}、絵は前と同じ'
    photo.unlink(missing_ok=True)
    result = write(np.asarray(Image.open(source).convert('RGB')), photo, 0.32, 1.5)
    last.write_text(mark)
    return f'{note}\n{result}'


if __name__ == '__main__':
    with ProcessPoolExecutor() as pool:
        for note in pool.map(squeeze, sys.argv[1:]):
            print(note, flush=True)
