# 路地ねこ　町の猫

塀や屋根を伝って町を歩く 4 匹の猫の、素材と作り方。原型は [zokko-cat-3d](https://github.com/zokko-dev/zokko-cat-3d) のキジ白で、毛を絵に焼き込んだ低画質版を、さらに削って使っている。毛を 1 本ずつ描く版は、猫 1 匹で GPU の時間が約 8 ms 増え（Apple M5 Pro、1440×860・画素比 1.5）、町と合わせると 1 コマに収まらない。

| ファイル | 中身 | 大きさ |
| --- | --- | ---: |
| `public/play/cat.bin.gz` | 形・骨・動き・ひげ（どの猫も共用） | 82 KB |
| `public/tex/cat_g.avif` | 毛筋の濃淡（どの猫も共用、2048 画素） | 290 KB |
| `public/tex/cat-*_c.avif` | 毛色ごとの絵（1024 画素） | 30〜49 KB × 4 |

| 毛色 | | 大きさ（cat-3d の実寸を 1 とする） |
| --- | --- | ---: |
| `chatora` | 茶トラ | 0.94 |
| `kijishiro` | キジ白 | 0.97 |
| `sabashiro` | サバ白。cat-3d にはない毛色で、キジの色を灰色に直して作る | 0.94 |
| `mike` | 三毛 | 0.90 |

## 削った所

| | cat-3d | ここ |
| --- | ---: | ---: |
| 三角形 | 41,438 | 近く 13,406、遠く 3,500 |
| 骨 | 97 本 | 48 本。指は 1 本に代表させ、爪・舌・あごはまとめる |
| 動き | 79 本 | 8 本 |
| 補正用の変形 | 37 種 | なし |
| 毛 | 1 本ずつ | 色の絵と、毛筋の絵の 2 枚。体は毛並みの厚みだけふくらませておく |

## しくみ

- **形・骨・動きの読み書き**（`src/stray/model.ts`） … 三角形は、隣へ隣へと継ぎ足す順に並べ、新しい点は、隣の三角形を折り返した所からのずれだけを書く。遠く用は、近く用の点の一部を使う別の張り方。動きは、前の 2 コマから見込んだ値とのずれを書く。
- **頂点**（`src/stray/shape.ts`） … 向き（法線）、眼球、ひげの帯は、起動してから計算する。
- **材質**（`src/stray/skins.ts`） … 町と同じ光の計算を使う。目は式で描き、黒目を大きく丸くしてある。ひげは 2.6 m より近い時だけ描く。
- **動き**（`src/stray/moves.ts`、`src/play/strays.ts`） … 進む道・速さ・ふるまいは `src/play/neighbors.ts` が決め、それに合う動きを選んで混ぜる。走りは、速さで Run と Sprint を替える。

| 動き | cat-3d での名前 | 長さ | |
| --- | --- | ---: | --- |
| Idle | Idle | 1.2 秒 | 立ち止まる。始めの所だけ |
| Walk | Walk | 3.0 秒 | 歩く。足が滑らない速さは秒速 0.44 m |
| Run | Run | 0.67 秒 | 走る。秒速 3.0 m |
| Sprint | Sprint | 0.57 秒 | 全力で走る。秒速 4.7 m |
| SitDown → Sit | Sit_Down、Sit | 1.5 秒、9.0 秒 | 腰を下ろして、座って見回す |
| Rise | Sit_Up | 1.2 秒 | 座った所から立つ |
| Leap | Run_Jump の宙にいる間 | — | 踏み切りから着地までを、跳んでいる道のりに合わせて進める |

速さと長さは、実寸の猫（大きさ 1）での値。

## 作り直す

Node.js 22.18 以降と [uv](https://docs.astral.sh/uv/) が要る。cat-3d を隣のフォルダーに置き、次を実行する（20 秒ほど）。途中の絵と形は `build/cats/` に残る。

```sh
node pipeline/cats/build.mjs [cat-3d の web フォルダー]   # 省くと ../cat-3d/kijishiro/web
```

- 毛色を足す: `pipeline/cats/coats.mjs` の `coats` と、`src/stray/looks.ts` の `LOOKS`（目の色）に 1 行ずつ加え、`src/play/neighbors.ts` の `patrols` で使う。1 色につき 40 KB ほど増える。
- 動きを足す: `pipeline/cats/clips.mjs` の `CLIPS` に 1 行加え、`src/stray/moves.ts` の `Take` に名前を足す。

## 素材

原型の zokko-cat-3d は、このゲームと同じ作者の作品で、[MIT ライセンス](https://github.com/zokko-dev/zokko-cat-3d/blob/main/LICENSE)。
