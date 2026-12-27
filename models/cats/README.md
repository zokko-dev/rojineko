# 路地ねこ　町の猫

町に暮らす 10 匹の猫（3 体型、9 種類の毛色）の素材と、作り方。配るのは、短毛と長毛の形と絵が 1 組ずつ、合わせて 4 つのファイルだけ。子猫の体つき、毛色の塗り替え、骨格と動きは、起動してから計算する。

| ファイル | 中身 | 大きさ |
| --- | --- | ---: |
| `public/play/cat-short.bin.gz` | 短毛の形（成猫と子猫で共用） | 46 KB |
| `public/tex/cat-short_c.avif` | キジ白の絵 | 429 KB |
| `public/play/cat-long.bin.gz` | 長毛の形 | 90 KB |
| `public/tex/cat-long_c.avif` | ブラウンの絵 | 441 KB |

| 体型 | 形 | 近く用の三角形 | 遠く用の三角形 | 毛色 |
| --- | --- | ---: | ---: | --- |
| 短毛の成猫 `adult` | short | 20,570 | 5,990 | Tabby キジ白、Ginger 茶白、Mackerel サバ白 |
| メインクーン `long` | long | 33,340 | 9,364 | Brown ブラウン、Smoke スモーク、Silver シルバー |
| 子猫 `kitten` | short | 20,570 | 5,990 | Blue ブルーグレー、Cream クリーム、Calico 三毛 |

## しくみ

- **絵** … 猫を 8〜10 の向きから写した写真を、使う所だけ切り抜いて 1 枚に並べた物。顔は正面から大きく写す。三角形ごとに、いちばんよく写っている写真を貼る。模様の座標は、頂点の位置と写真の向きから計算するので配らない。長い毛の 1 本ずつを別の島に切り分けていた前の方法のような、毛先の縞や割れが出ない。長毛の元の絵は、瞳が小さく縦長なので、写すときに大きな丸い黒目を描き足す（`pipeline/cats/body.mjs` の `pupils`）。
- **形**（`src/stray/mesh.ts`） … 三角形を隣へ隣へと継ぎ足す順に並べ、新しい点は、隣の三角形を折り返した所からのずれだけを書く。遠く用は、近く用の点の一部を使う別の張り方で、頂点も絵も近く用と同じ物を使う。
- **体つきと骨**（`src/stray/rig.ts`） … 短毛の形を変えて、額と目が大きく、マズルとしっぽの短い子猫を作る。29 本の骨と、骨に付いて動く割合も計算で決める。
- **動き**（`src/stray/moves.ts`） … 足先の通り道から、足の関節の曲がりを逆算する。どの体型も同じ動きを使う。
- **毛色**（`src/stray/coat.ts`） … 描くときに、毛の明るさをもとに色だけを塗り替える。目・鼻・白い毛は元の色のまま。灰色の毛色では、塗り残すいちばん暗い縞からも、元の茶色を抜く。毛色を足すときは、`COATS` に 1 行加え、`src/play/neighbors.ts` の `homes` で使う。

| 動き | 1 周 | |
| --- | ---: | --- |
| Idle | 3.60 秒 | 立って周りを見る |
| Walk | 0.83 秒 | 歩く |
| Run | 0.32 秒 | 走る |
| Sit | 4.20 秒 | 座って見回す |
| Rest | 3.90 秒 | 前足を伸ばして伏せる |

Walk と Run はその場で繰り返し、進む距離と向きは `src/play/strays.ts` が決める。足が滑らない速さの目安は、短毛の成猫で、歩きが秒速 0.24 m、走りが秒速 3.16 m。

## 作り直す

Node.js 22.18 以降と uv が要る。`cat.glb` と `maine-rigged.glb` を `build/cat-review/grab3d/` に置き（中身は SHA-256 で確かめる）、次を実行する。

```sh
node pipeline/cats/build.mjs            # 置き場を変えるときは、後ろに書く
```

三角形の数、写す向きの数、絵の細かさは `pipeline/cats/body.mjs` の `KINDS`、絵の画質の合格の線は `pipeline/limits.json` にある。途中の絵と形は `build/cats/` に残る。絵の圧縮には 1 枚で数分かかるので、前と同じ絵なら飛ばす。

## 素材

- 短毛と子猫の原型は Grab3D [Cat](https://grab3d.com/models/animals/cat/)（`cat.glb`）。
- 長毛の原型は Grab3D [Maine Coon Cat](https://grab3d.com/models/animals/maine-coon-cat/) のリグ版（`maine-rigged.glb`）。リグと動作は使っていない。
- 子猫の比率は Grab3D [Kitten](https://grab3d.com/models/animals/kitten/) を参考にした。
- 原本の同梱表示は [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)。Grab3D による Meshy を使用した AI 支援素材の記載を [Grab3D-CC0.txt](Grab3D-CC0.txt) に保存した。変更分はプロジェクトの MIT ライセンスに従う。
