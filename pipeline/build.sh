#!/bin/zsh
# 町を素材から作り直す。  zsh pipeline/build.sh [all|town|props]
#   all  … 素材の取得・テクスチャ・小物も含めて全部
#   town … 配置と光だけ（町の形を変えたとき）
#   props … 小物と木の形と、形が変わって使う所の変わった絵だけ（原本 build/tex/p_*.png は all が作る）
set -e
cd "${0:A:h}"; B=${BLENDER:-/Applications/Blender.app/Contents/MacOS/Blender}; R=..; mkdir -p $R/build/world
run() { $B -b --factory-startup -P "$@" }
avif() { uv run --with numpy --with scipy --with 'pillow>=13' export.py $1 }
props() {
  run props.py -- tree > $R/build/props_tree.log 2>&1 & local a=$!; run props.py -- small > $R/build/props_small.log 2>&1 & local b=$!
  wait $a; wait $b
  uv run --with numpy --with scipy --with pillow shapes/sprigs.py; uv run --with numpy --with scipy shapes/tubes.py
  uv run --with numpy --with pillow shapes/paints.py
  node shapes/cuts.mjs; node shapes/fars.mjs; node shapes/build.mjs
}
if [[ ${1:-town} == props ]]; then props; node spread.mjs; uv run --with numpy --with scipy --with 'pillow>=13' skins.py; exit; fi
if [[ ${1:-town} == all ]]; then
  python3 fetch_assets.py; python3 textures.py; python3 made.py
  props & a=$!; avif tex & b=$!; python3 export.py sky & c=$!
  wait $a; wait $b; wait $c
  uv run --with numpy --with scipy --with 'pillow>=13' --with PyMaxflow quilt.py; uv run --with numpy --with scipy --with 'pillow>=13' guess.py
  node spread.mjs; uv run --with numpy --with scipy --with 'pillow>=13' skins.py
fi
python3 export.py world; node replay.mjs; node visible.mjs; python3 map.py
run bake.py -- probe ${PSPP:-4096} > $R/build/probe.log 2>&1; run bake.py -- lm ${DIV:-1} ${SPP:-2048} > $R/build/lm.log 2>&1; avif light
node parcel.mjs
echo 完了
