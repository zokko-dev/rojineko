"""録音の音を、配る形（Ogg に入れた Opus）に書き出す。  python3 audio.py もとの音の置き場 [名前 …]   -> public/audio/*.opus
もとの音は Stable Audio 3 で作った WAV（44.1 kHz、24 ビット）。大きいので、リポジトリには入れていない。ffmpeg（libopus 入り）が要る。

Opus は、同じ聞こえなら AAC より小さい。decodeAudioData が Ogg に入れた Opus を読めるのは、Chrome・Edge・Firefox と、
Safari では macOS 15.4・iOS 18.4 から。どれも WebGPU が使える版より古いので、遊べるブラウザなら必ず読める。
曲と環境音の継ぎ目は、読む側（src/audio/sound.ts の loop）が重ねて隠す。"""

import os, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.dirname(HERE) + '/public/audio/'
MONO = 'aformat=channel_layouts=mono'


def cut(start, length, gain, rise, fall, more=''):
    """start 秒から length 秒を切り出し、gain 倍する。はじめの rise 秒で立ち上げ、終わりの fall 秒で消す。"""
    return (
        f'{MONO},atrim={start}:{start + length},asetpts=PTS-STARTPTS{more},volume={gain}:precision=float,'
        f'afade=d={rise},afade=t=out:st={length - fall}:d={fall}'
    )


SQUEEZE = ',acompressor=threshold=-30dB:ratio=1.5:attack=10:release=100'  # 戸の音は、小さな音を持ち上げる
STEP = 0.5  # 家の中の足音は、この秒数おきに 8 歩を並べる。取り出すのは src/play/noises.ts の tread
# 名前: ([(もとの音, 加工), …], 毎秒のキロビット)。短い音の量は、前に配っていた AAC（128〜144）と同じかそれ以上にもとの音に近い、いちばん小さい値。
# 比べたのは、耳が聞き取れなくなる境目（マスキング）に対する雑音の大きさ。曲は 96 にすると、境目を見込まない雑音が AAC よりはっきり増える
SOUNDS = {
    'bgm': ([('roji_bgm_v2', 'loudnorm=I=-18:TP=-2')], 128),
    'ambience': ([('roji_ambience_v2', 'loudnorm=I=-26:TP=-2')], 96),
    'meow1': ([('meow_v1', cut(0.15, 1.15, 1.049, 0.015, 0.25))], 96),
    'meow2': ([('meow_short_v2', cut(0, 1.25, 0.6, 0.015, 0.3))], 76),
    'meow3': ([('meow_short_v3', cut(0, 1.3, 0.506, 0.015, 0.35))], 76),
    'meow4': ([('meow_short_v4', cut(0, 1.3, 0.581, 0.015, 0.35))], 72),
    'meow5': ([('meow_long_v2', cut(0, 2.45, 0.405, 0.015, 0.45))], 88),
    'meow6': ([('meow_long_v4', cut(0, 2.4, 0.562, 0.015, 0.5))], 88),
    'meow7': ([('meow_mew_v1', cut(0, 1.45, 0.78, 0.015, 0.35))], 80),
    'meow8': ([('meow_mew_v4', cut(0, 1.45, 0.518, 0.015, 0.35))], 96),
    'trill': ([('meow_trill_v2', cut(0, 1.2, 0.895, 0.008, 0.25))], 76),
    'pot1': ([('pot_break_v1', cut(0, 1.25, 1.223, 0.003, 0.2))], 92),
    'pot2': ([('pot_break_v3', cut(0, 1.25, 1.309, 0.003, 0.2))], 88),
    'pot3': ([('pot_break_v4', cut(0, 1.25, 1.387, 0.003, 0.2))], 108),
    'door1': ([('door_open_v2', cut(0.04, 1.53, 2.1, 0.005, 0.3, SQUEEZE))], 56),
    'door2': ([('door_open_v4', cut(0.04, 2.02, 2.54, 0.005, 0.25, SQUEEZE))], 64),
    'door3': ([('door_open_v1', cut(0.02, 2.25, 2.24, 0.005, 0.25, SQUEEZE))], 56),
    'steps': (
        [
            (f'steps_inside_v{v}', cut(start, STEP, gain, 0.01, 0.05))
            for v, start, gain in (
                (3, 0.13, 1.745),
                (3, 1.105, 1.066),
                (3, 2.108, 1.047),
                (3, 3.123, 3.016),
                (4, 0.112, 1.248),
                (4, 1.052, 4.054),
                (4, 2.061, 0.912),
                (4, 3.021, 3.501),
            )
        ],
        60,
    ),
}


def write(name, source):
    pieces, rate = SOUNDS[name]
    graph = ''.join(f'[{i}]{how}[p{i}];' for i, (_, how) in enumerate(pieces))
    graph += ''.join(f'[p{i}]' for i in range(len(pieces))) + f'concat=n={len(pieces)}:v=0:a=1,aresample=48000'
    files = [a for wav, _ in pieces for a in ('-i', f'{source}/{wav}.wav')]
    to = OUT + name + '.opus'
    # bitexact は、いつ書き出しても同じファイルにするため
    how = '-c:a libopus -compression_level 10 -map_metadata -1 -fflags +bitexact -b:a'.split() + [f'{rate}k']
    subprocess.run(['ffmpeg', '-y', '-v', 'error', *files, '-filter_complex', graph, *how, to], check=True)
    print(f'{name}  {os.path.getsize(to) / 1e3:.0f} KB')


if __name__ == '__main__':
    source, *names = sys.argv[1:]
    for n in names or SOUNDS:
        write(n, source)
