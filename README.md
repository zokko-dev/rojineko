# Roji Neko

Roam a Japanese back alley on a sunny morning, through the eyes of a cat. A photoreal first-person game that runs in the browser on WebGPU.

**Play it now: [rojineko.zokko.dev](https://rojineko.zokko.dev)** · Leave a tip: [ko-fi.com/zokko](https://ko-fi.com/zokko)

[日本語](README.ja.md)

![A cat's-eye view of the alley, with sparrows on the asphalt](docs/images/alley.jpg)

There is no score and no goal. Climb the walls, get up to mischief, nap in a patch of sun. If you can see a rooftop, you can probably get there.

| | |
|---|---|
| ![The shopping street](docs/images/shops.jpg) | ![The shrine](docs/images/shrine.jpg) |

## Features

- An alley, a shopping street, a shrine on a hill and gardens. Every house can be climbed to the roof.
- Movement modelled on real cats: they gather, push off, grab the ledge and haul themselves up.
- Proper cat mischief. Nudge a vase off the shelf, send the greengrocer's apples rolling, poke holes in a paper screen, claw a cardboard box to pieces, drag the washing off the line.
- Foxtail grass taller than you are. Creep through it and the sparrows won't see you coming.
- Paw prints that stay. Walk across the wet concrete and your tracks are still there next time you open the game.
- Four neighborhood cats that roam the walls and rooftops. Tap one with your paw to start a game of tag.
- See the town through the cat’s eyes, from behind the cat, or from a camera on its collar.
- 8 coats and 15 languages.

## Controls

You need a mouse, a keyboard and a browser with WebGPU: Chrome, Edge, or Safari 26 and later. It has only been tested in Chromium on an Apple M5 Pro so far, so reports from other setups are welcome.

| Key | |
|---|---|
| W A S D / mouse | Walk / look |
| Shift | Run |
| Click | Leap to where you're looking |
| Space | Swat, or pick up small things in your mouth. Hold to nudge, dig or scratch |
| C | Crouch. Stay still in the sun and you'll doze off |
| E | Meow |
| V | Switch the view: cat’s eyes, from behind, collar camera |
| Tab / Esc | Map / menu |

Walk into a tree trunk to climb it. On a gamepad, use the sticks to move and look, R2 to run, A to leap and X to swat.

## Run it locally

Requires Node.js 22.12 or later. The finished assets are in the repository.

```sh
git clone https://github.com/zokko-dev/rojineko.git
cd rojineko
npm install
npm run dev
```

`npm run build` writes a static site to `dist/` that any host can serve. If you publish your own copy, change the canonical and social preview URLs in `index.html`.

## How it works

- Skylight and bounce light are baked with Blender Cycles. Direct sunlight is drawn live.
- A first visit downloads about 27 MB. The town ships as a list of the 55,000 parts it is made of, and a worker puts it back together. Many textures are computed or pieced together on the GPU at startup.
- Footsteps, wind and birds are synthesized as you play.

| Folder | |
|---|---|
| `src/core/` | The cat's movement and collisions, free of rendering code |
| `src/render/` | Rendering with three.js (WebGPU and TSL) |
| `src/play/` | Everything you can knock over, break, dig or chase. Positions are in `places.json` |
| `src/town/`, `src/props/` | Rebuild the town and the props from their compact form |
| `pipeline/` | Python and Blender scripts that make the town |

[docs/internals.md](docs/internals.md) covers the internals in detail. It is written in Japanese, as are the code comments.

## Contribute

Issues and pull requests are welcome. Please run `npm run format`, `npm run check` and `npm test` first. Formatting the Python files needs [uv](https://docs.astral.sh/uv/).

Translations are a good place to start. They were written by an AI and have not been checked by native speakers. To fix one, edit its file in `src/i18n/`. To add a language, copy `en.ts`, translate it and add it to `LANGS` in `index.ts`.

To change the town itself, edit `pipeline/`. Run `zsh pipeline/build.sh all` once to fetch the source assets and build everything, then `npm run world` after each change (about an hour). This needs Blender 5.3, uv, aom (`brew install aom`) and Python 3 with NumPy, SciPy and Pillow, and has only been run on macOS. Functions marked `@part` have a twin in `src/town/parts.ts` that must change with them.

## Support

The game is free. If you enjoyed it, you can leave a tip on Ko-fi: [ko-fi.com/zokko](https://ko-fi.com/zokko)

## License

The code is released under the [MIT License](LICENSE). Assets come from several sources:

| Asset | Source | Terms |
|---|---|---|
| [Neighborhood cats](models/cats/README.md) | Slimmed down from [zokko-cat-3d](https://github.com/zokko-dev/zokko-cat-3d) | MIT |
| Textures, models, sky | [Poly Haven](https://polyhaven.com/) | CC0 |
| Lettering on the shop signs and the icon | Shippori Mincho B1, Zen Kaku Gothic New, Zen Maru Gothic, Dela Gothic One, Klee One ([Google Fonts](https://fonts.google.com/)) | SIL Open Font License |
| Music, ambience, meows | Generated with Stable Audio 3 | [Stability AI's terms](https://stability.ai/license) |
| Loading screen, cat portraits, and the photos the coat colors were sampled from | Generated with OpenAI's image model through Codex | [OpenAI's terms](https://openai.com/policies/row-terms-of-use/) |
| Libraries | [three.js](https://threejs.org/), [three-mesh-bvh](https://github.com/gkjohnson/three-mesh-bvh) | MIT |

Every shop and product in the town is fictional. The idea was inspired by [this post by @DanielZambrini](https://x.com/DanielZambrini/status/2135352552531108343).
