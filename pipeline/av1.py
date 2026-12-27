"""絵を 10 ビットの AV1 で書き、AVIF の入れ物に入れる。aom の aomenc・aomdec（3.13 で確かめた）を使う。
8 ビットの書き出し（avif.py）では、色を明るさと 2 つの色みに分けるときの丸めが誤差の下限になる。10 ビットではそれが小さく、同じ誤差で 1〜2 割軽い。
ブラウザは、ほどくときに 8 ビットの色へ直すので、受け取る側は変わらない。"""

import os, struct, subprocess, tempfile
import numpy as np

YUV = np.array([[0.299, 0.587, 0.114], [-0.168736, -0.331264, 0.5], [0.5, -0.418688, -0.081312]], np.float32)
RGB = np.linalg.inv(YUV).astype(np.float32)
TOP = 1023 / 255


def planes(a):
    """色なら明るさと 2 つの色み（まん中が 0）、灰色ならそのまま。"""
    return list((a @ YUV.T).transpose(2, 0, 1)) if a.ndim == 3 else [a]


def encode(a, q, speed, options=('--tune=psnr',)):
    """a は 0〜255 の実数の、色 (縦, 横, 3) か灰色 (縦, 横)。q は 0（細かい）〜63（粗い）。戻り値は AVIF の中身と、ブラウザで受け取る絵。"""
    parts = planes(np.asarray(a, np.float32))
    h, w = parts[0].shape
    color = len(parts) == 3
    whole = lambda p, middle: np.clip(np.round(p * TOP + middle), 0, 1023).astype('<u2').tobytes()
    with tempfile.TemporaryDirectory() as d:
        with open(f'{d}/a.y4m', 'wb') as f:
            kind = 'C444p10' if color else 'C420p10'
            f.write(f'YUV4MPEG2 W{w} H{h} F1:1 Ip A1:1 {kind} XCOLORRANGE=FULL\nFRAME\n'.encode())
            for i, p in enumerate(parts):
                f.write(whole(p, 512 if i else 0))
            if not color:
                f.write(whole(np.zeros(h * w // 2), 512))
        order = ['aomenc', '--allintra', '--passes=1', '--limit=1', '--obu', '--threads=1', f'--cpu-used={speed}']
        order += ['--end-usage=q', f'--cq-level={q}', '--bit-depth=10', '--input-bit-depth=10', f'--profile={int(color)}']
        order += [*([] if color else ['--monochrome']), *options, '-o', f'{d}/a.obu', f'{d}/a.y4m']
        subprocess.run(order, check=True, capture_output=True)
        subprocess.run(['aomdec', '--rawvideo', '--output-bit-depth=10', '-o', f'{d}/a.raw', f'{d}/a.obu'], check=True, capture_output=True)
        back = np.fromfile(f'{d}/a.raw', '<u2')[: h * w * len(parts)].reshape(len(parts), h, w).astype(np.float32)
        with open(f'{d}/a.obu', 'rb') as f:
            data = f.read()
    if color:
        back[1:] -= 512
        back = back.transpose(1, 2, 0) @ RGB.T
    else:
        back = back[0]
    return avif(data, w, h, color), np.clip(np.round(back / TOP), 0, 255)


def box(kind, *body, full=None):
    """入れ物の箱。full は、版と旗の 4 バイトを付ける箱での値。"""
    b = b''.join(body)
    head = b'' if full is None else struct.pack('>I', full)
    return struct.pack('>I', 8 + len(head) + len(b)) + kind + head + b


def avif(data, w, h, color):
    """AV1 の 1 コマを、AVIF の入れ物に入れる。"""
    first = data[1]  # 先頭は、時刻の区切り（中身なし）。静止画の入れ物には入れない
    data = data[2 + first :]
    level = (data[2] & 7) << 2 | data[3] >> 6  # 絵の設定の 5 桁目から 5 桁
    config = bytes([0x81, int(color) << 5 | level, 0x40 | (0 if color else 0x1C), 0])
    props = [
        box(b'ispe', struct.pack('>II', w, h), full=0),
        box(b'pixi', bytes([3, 10, 10, 10] if color else [1, 10]), full=0),
        box(b'av1C', config),
        box(b'colr', b'nclx', struct.pack('>HHHB', 1, 13, 6, 0x80)),
    ]
    links = struct.pack('>IHB', 1, 1, len(props)) + bytes([1, 2, 0x83, 4])

    def meta(at):
        return box(
            b'meta',
            box(b'hdlr', bytes(4), b'pict', bytes(13), full=0),
            box(b'pitm', struct.pack('>H', 1), full=0),
            box(b'iloc', struct.pack('>BBHHHHII', 0x44, 0, 1, 1, 0, 1, at, len(data)), full=0),
            box(b'iinf', struct.pack('>H', 1), box(b'infe', struct.pack('>HH', 1, 0), b'av01', b'\0', full=2 << 24), full=0),
            box(b'iprp', box(b'ipco', *props), box(b'ipma', links, full=0)),
            full=0,
        )

    top = box(b'ftyp', b'avif', bytes(4), b'avif', b'mif1', b'miaf', b'MA1A' if color else b'MA1B')
    return top + meta(len(top) + len(meta(0)) + 8) + box(b'mdat', data)
