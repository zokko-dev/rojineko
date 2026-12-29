# 路地ねこ

朝の日本の路地裏を、猫の目で自由に走り回るブラウザゲーム。写実的な町を WebGPU で描く。

**すぐに遊ぶ: [rojineko.zokko.dev](https://rojineko.zokko.dev)** ・ チップで応援: [ko-fi.com/zokko](https://ko-fi.com/zokko)

[English](README.md)

![猫の目の高さから見た路地。路面に雀がいる](docs/images/alley.jpg)

点数も目的もない。塀を登り、いたずらをして、日だまりで昼寝する。見えている屋根には、たいてい行ける。

| | |
|---|---|
| ![商店街](docs/images/shops.jpg) | ![神社](docs/images/shrine.jpg) |

## 特徴

- 路地、商店街、石段の上の神社、庭のある町。どの家も屋根まで登れる。
- 身を縮め、踏み切り、縁に爪をかけて体を引き上げる、本物の猫に寄せた動き。
- 猫らしい悪さ。花瓶を棚からそっと押して落とす、八百屋のりんごを転がす、障子を破る、段ボールで爪をとぐ、干した洗濯物を引きずり落とす。
- 背丈を超えるねこじゃらしの茂み。中を忍び足で進めば、雀に気づかれにくい。
- 残る足あと。生乾きのコンクリートを歩いた跡は、次に開いたときも残っている。
- 塀や屋根を伝って町を歩く 4 匹の猫。前足で触ると、追いかけっこが始まる。
- 猫の目、猫の後ろ、首輪のカメラの 3 つの視点。
- 8 種の毛色と 15 の言語。

## 操作

マウスとキーボード、WebGPU に対応したブラウザ（Chrome、Edge、Safari 26 以降）が要る。確かめたのは Apple M5 Pro の Chromium だけなので、ほかの環境での報告を歓迎する。

| 操作 | |
|---|---|
| W A S D / マウス | 歩く / 見る |
| Shift | 走る |
| クリック | 見ている場所へ跳ぶ |
| スペース | はたく、小さな物をくわえる。長押しで押す、掘る、爪をとぐ |
| C | 身を低くする。日なたでじっとすると、うとうとする |
| E | 鳴く |
| V | 視点を切り替える（猫の目・後ろから・首輪のカメラ） |
| Tab / Esc | 地図 / メニュー |

木の幹へ歩いていくと、爪をかけて登る。ゲームパッドでは、スティックで歩く・見る、R2 で走る、A で跳ぶ、X ではたく。

## 手元で動かす

Node.js 22.12 以降が要る。出来上がった素材はリポジトリに入っている。

```sh
git clone https://github.com/zokko-dev/rojineko.git
cd rojineko
npm install
npm run dev
```

`npm run build` で、どのサーバーにも置ける静的なサイトが `dist/` にできる。自分で公開するときは、`index.html` の canonical と SNS 用の URL を書き換える。

## しくみ

- 空の光と照り返しは、Blender の Cycles で事前に焼く。直射日光は、その場で描く。
- 初回の通信量は約 27 MB。町は、約 5 万 5 千個の部品の一覧で配り、裏の Worker で組み立て直す。材質の絵の多くは、起動時に GPU で計算したり、つなぎ合わせたりして作る。
- 足音・風・鳥の声は、遊びながらその場で合成する。

| フォルダー | |
|---|---|
| `src/core/` | 猫の動きと当たり判定。描画には依存しない |
| `src/render/` | 描画（three.js の WebGPU と TSL） |
| `src/play/` | 倒す・割る・掘る・追いかける物すべて。置き場所は `places.json` |
| `src/town/`・`src/props/` | 小さくして配った町と小物を、元の形に戻す |
| `pipeline/` | 町を作る Python と Blender のスクリプト |

詳しくは [docs/internals.md](docs/internals.md) にある。

## 協力する

Issue と Pull Request を歓迎する。送る前に `npm run format`、`npm run check`、`npm test` を通してほしい。Python の整形には [uv](https://docs.astral.sh/uv/) が要る。

訳の直しから始めるのがおすすめ。訳は AI が書いたもので、母語とする人の確認は受けていない。直すときは `src/i18n/` のその言語のファイルを書き換える。言語を足すときは、`ja.ts` と同じ形のファイルを作って、`index.ts` の `LANGS` に加える。

町そのものを変えるときは `pipeline/` を直す。手順と要る物は [docs/internals.md](docs/internals.md#町を作り直す) にある。

## 応援する

無料で遊べる。気に入ったら、Ko-fi でチップを送れる: [ko-fi.com/zokko](https://ko-fi.com/zokko)

## ライセンス

コードは [MIT ライセンス](LICENSE)。素材の出どころと条件は次のとおり。

| 素材 | 出どころ | 条件 |
|---|---|---|
| [町の猫](models/cats/README.md) | [zokko-cat-3d](https://github.com/zokko-dev/zokko-cat-3d) を軽くした物 | MIT |
| テクスチャ・モデル・空 | [Poly Haven](https://polyhaven.com/) | CC0 |
| 看板の文字、アイコンの「こ」 | しっぽり明朝 B1、Zen 角ゴシック New、Zen 丸ゴシック、Dela Gothic One、Klee One（[Google Fonts](https://fonts.google.com/)） | SIL Open Font License |
| 曲・環境音・鳴き声 | Stable Audio 3 で生成 | [Stability AI の規約](https://stability.ai/license) |
| 読み込み画面・猫の顔写真・毛色を写し取った写真 | Codex から OpenAI の画像生成で作成 | [OpenAI の規約](https://openai.com/policies/row-terms-of-use/) |
| ライブラリ | [three.js](https://threejs.org/)、[three-mesh-bvh](https://github.com/gkjohnson/three-mesh-bvh) | MIT |

町の店と商品は、すべて架空のもの。着想は [@DanielZambrini さんの投稿](https://x.com/DanielZambrini/status/2135352552531108343) から得た。
