import * as THREE from 'three/webgpu'
import { aside } from '../core/aside'
import type { Tag } from '../core/ground'
import { files, hasFile, read, received, watchReceived } from '../core/files'
import { Gate } from '../core/gate'
import { unpack } from '../core/parcel'
import { Trouble } from '../i18n'
import type { Crafts } from '../worker'
import { BlockCompressor } from './bc'
import { guessOf, PARTS, type Guess } from './guess'
import { madeOf, NAMES, type Made } from './maker'
import { openProps, type PropShapes } from './props'
import { FILES, places, quiltOf, type Quilt } from './quilt'
import { raise, type Raised } from './raise'

/** 描画の組。画像と計算のしかたが同じ材質をまとめたもの。色や粗さは palette から頂点ごとに引く。 */
export interface MatDef {
  tex: string | null
  grime?: string | null
  kind?: string | null
}
export interface WorldInfo {
  limit: { x0: number; x1: number; z0: number; z1: number }
  slopes: { A: number[]; eu: number[]; es: number[]; n: number[]; du: number; c: number; lm: number[] }[]
  tiles: number
  col: number
  tags: Tag[]
  /** 置いてある小物。c は当たり判定のうち、この小物の三角形（はじめの番号と枚数）。当たり判定のない物には付かない。g は真下の床の平均の色、w は同じ床が続いている向き（x, z）で、猫が動かせる物にだけ付く。 */
  props: {
    n: string
    p: [number, number, number]
    r: number
    s: number
    c?: [number, number]
    g?: [number, number, number]
    w?: [number, number][]
  }[]
  propInfo: Record<string, { plant: boolean; h: number; r: number; lod: boolean }>
  groups: Record<string, MatDef>
  /** 1 行 = 色 3, むら, 粗さ 2, 金属, 模様の実寸(m), 凹凸, 平均の色 3, 平均の粗さ, 予備 3 */
  palette: number[][]
  kawara: [number, number]
  /** 猫がつぶしたり、くわえたりできる物。町の形には入っていないので、src/play が描く。 */
  loose: {
    cabbage: { p: [number, number, number]; size: number }[]
    /** 干した洗濯物。p は竿に掛かる端、d は幅の向き、size は幅と丈、color は線形の色、waves はしわの波の位相。 */
    wash: {
      p: [number, number, number]
      d: [number, number, number]
      size: [number, number]
      color: [number, number, number]
      waves: number[]
    }[]
    /** はたくと音や仕掛けで応える物。p は正面の下のまん中、d は正面の向き、size は幅・高さ・奥行き。 */
    gadget: { p: [number, number, number]; d: [number, number, number]; size: [number, number, number]; kind: string }[]
    /** 打ちかけの碁盤。p は置いた面のまん中、d は盤の縦の向き。 */
    goban: { p: [number, number, number]; d: [number, number, number] }[]
    /** 三角に積んだ湯桶。p は下の段のまん中、d は並びの向き。 */
    pails: { p: [number, number, number]; d: [number, number, number] }[]
    /** 自転車。p は地面、d は前輪の向き、col は当たり判定の三角形（はじめの番号と枚数）。 */
    bike: { p: [number, number, number]; d: [number, number, number]; color: [number, number, number]; col: [number, number] }[]
    /** 町の形に入っている、のれんやのぼりなどの布。p は上の端、d は幅の向き、size は幅と丈。 */
    drape: { p: [number, number, number]; d: [number, number, number]; size: [number, number] }[]
    /** p が葉の付け根、d が先の向き。 */
    daikon: { p: [number, number, number]; d: [number, number, number]; size: number }[]
    /** 葉は、株元からのずれ x・y（南北は北が＋）と、葉先の高さ。 */
    negi: { p: [number, number, number]; leaves: [number, number, number][] }[]
    /** p が口先、d が尾の向き、up が上を向いた横腹。kind は種類（dry は煮干し）。 */
    fish: {
      p: [number, number, number]
      d: [number, number, number]
      up: [number, number, number]
      size: number
      kind: 'aji' | 'tai' | 'dry'
    }[]
  }
  scatter: { kind: string; x0: number; x1: number; z0: number; z1: number; y: number }[]
  /** 見える・見えないを決める区画。升目（x0, y0 は東・北）× 上下 2 段と、その外の番号。 */
  cells: { x0: number; y0: number; nx: number; ny: number; d: number; split: number; n: number }
  /** 足がかり（到達の試験で使う）。 */
  climb: [number, number, number][]
  /** 建物の屋根。y は軒の高さ。 */
  roofs: { name: string; x0: number; x1: number; z0: number; z1: number; y: number }[]
  sun: { dir: [number, number, number]; E: [number, number, number] }
}
export interface LightInfo {
  lmScale: number
  probe: { o: [number, number, number]; d: number; n: [number, number, number] }
  sky: [number, number, number]
}

/** 凹凸の絵の組。dent は面の傾き（x・y）、mask は、町の材質では陰（x）、小物では粗さ（x）と金属（y）。Shading.relief で読む。 */
export interface Relief {
  dent: THREE.Texture
  mask: THREE.Texture
}

/**
 * 絵をほどいて GPU の形式に変える作業を、同時に進める量。増やすほど速いが、作業中のメモリが増える。
 * 1 枚の重さは、縮んだままの大きさから見積もる。大きな絵は 3〜5 枚ずつ、小さな絵は 30 枚ほどずつ進む。
 */
const ROOM = 48
const weight = (files: Blob[]) => 1 + files.reduce((n, f) => n + f.size, 0) / 1e5
/** 計算だけで作る材質 1 つの重さ。 */
const MAKING = 16
/** 色と凹凸だけが届く材質 1 つの重さ。途中の絵が多いので、縮んだままの大きさからは見積もれない。 */
const GUESSING = 14
/** 写真の一部から作る材質 1 つの重さ。これも、縮んだままの大きさからは見積もれない。 */
const SEWING = 24

/** 圧縮で整数になっている座標と向きを、実数に直した写しを作る。行列を掛けても、整数の範囲からはみ出さない。 */
export function toFloat(src: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = src.clone()
  for (const k of ['position', 'normal']) {
    const a = g.getAttribute(k),
      f = new Float32Array(a.count * 3)
    for (let i = 0; i < a.count; i++) {
      f[i * 3] = a.getX(i)
      f[i * 3 + 1] = a.getY(i)
      f[i * 3 + 2] = a.getZ(i)
    }
    g.setAttribute(k, new THREE.BufferAttribute(f, 3))
  }
  return g
}

/** 色の値を変えずに、そのままほどく。 */
const decode = (b: Blob): Promise<ImageBitmap> =>
  createImageBitmap(b, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }).catch((e: unknown) => {
    console.error(e)
    throw new Trouble('data', `${b.type} ${b.size}`)
  })

/**
 * ファイルの読み込みと進み具合。path は public/ からの道。
 * 素材の絵は AVIF で届き、GPU の圧縮形式に変えてから使う（bc.ts）。元の絵は、変え終えたらすぐに手放す。
 */
export class Assets {
  private readonly blocks: BlockCompressor
  private readonly gate = new Gate(ROOM)
  private readonly cache = new Map<string, Promise<THREE.Texture>>()
  private readonly built = new Map<string, Promise<THREE.Texture[]>>()
  private shapes?: Promise<PropShapes>
  private total = 0
  private done = 0

  constructor(
    renderer: THREE.WebGPURenderer,
    private readonly progress: (f: number) => void,
  ) {
    this.blocks = new BlockCompressor((renderer.backend as unknown as { device: GPUDevice }).device)
    watchReceived(() => this.report())
  }
  /** 落とし終えた割合と、使えるようになった物の割合を掛けて知らせる。 */
  private report(): void {
    this.progress((received() * this.done) / Math.max(this.total, 1))
  }

  private track<T>(p: Promise<T>): Promise<T> {
    this.total++
    return p.then((v) => {
      this.done++
      this.report()
      return v
    })
  }

  json<T>(path: string): Promise<T> {
    return this.track(this.data(path).then((b) => JSON.parse(new TextDecoder().decode(b)) as T))
  }
  bin(path: string): Promise<ArrayBuffer> {
    return this.track(this.data(path))
  }
  /** 小物と木の形。町と遊びの両方が同じ物を使う。裏で読む。 */
  props(): Promise<PropShapes> {
    return (this.shapes ??= this.track(openProps(read('world/props.bin'))))
  }

  /** 町の形と当たり判定。組み立ての手順だけを読み、裏で組み立てる。 */
  town(path: string): Promise<Raised> {
    return this.track(raise(read(path)))
  }

  /** 配らずに、裏で計算する物。path は、計算に使うファイル。 */
  aside<K extends keyof Crafts>(job: K, path?: string): Promise<Crafts[K]> {
    return this.track(aside(job, path === undefined ? undefined : read(path)))
  }

  /** .gz は荷造りしたデータ（parcel.ts）なので、ほどいて返す。 */
  private async data(path: string): Promise<ArrayBuffer> {
    const b = await (await read(path)).arrayBuffer()
    return path.endsWith('.gz') ? unpack(b) : b
  }

  /** 材質の絵を、町の形を待たずに用意し始める。計算だけで作る材質も、tex/ の絵も、どれも町のどこかで使う。猫の毛色の絵だけは、使う色を後で選ぶ。 */
  warm(): void {
    // 失敗は、その絵を使う所へ伝わる
    for (const name of NAMES) this.color(name).catch(() => {})
    for (const path of files()) {
      const [, name, kind] = /^tex\/(.+)_([cn])\.avif$/.exec(path) ?? []
      if (name && !name.startsWith('cat-')) (kind === 'c' ? this.color(name) : this.relief(name)).catch(() => {})
    }
  }

  /** 材質の色。α には粗さか透過が入る（どちらもない絵では 1）。 */
  async color(name: string): Promise<THREE.Texture> {
    const built = this.build(name)
    if (built) return (await built)[0]
    const alpha = `tex/${name}_a.avif`
    return this.tiled([`tex/${name}_c.avif`, ...(hasFile(alpha) ? [alpha] : [])], ([c, a]) => this.blocks.color(c, a))
  }
  /** 材質の凹凸。 */
  async relief(name: string): Promise<Relief> {
    const built = this.build(name),
      [dent, mask] = built
        ? (await built).slice(1)
        : await Promise.all(['n', 'm'].map((k) => this.tiled([`tex/${name}_${k}.avif`], ([grey]) => this.blocks.grey(grey))))
    return { dent, mask }
  }
  /** 灰色の絵 1 枚。ほかの絵に重ねる、細かい濃淡に使う。 */
  shade(name: string): Promise<THREE.Texture> {
    return this.tiled([`tex/${name}_g.avif`], ([grey]) => this.blocks.grey(grey))
  }
  /** 起動時に組み立てる材質（計算だけで作る物、写真の一部から作る物、色と凹凸だけが届く物）の、色・凹凸・陰。写真を丸ごと配る材質では undefined。 */
  private build(name: string): Promise<THREE.Texture[]> | undefined {
    const made = madeOf(name),
      quilt = quiltOf(name),
      guess = guessOf(name)
    if (!made && !quilt && !guess) return
    let p = this.built.get(name)
    if (!p) {
      p = this.track(made ? this.make(made) : guess ? this.guess(name, guess) : this.sew(name, quilt!)).then((textures) =>
        textures.map(tile),
      )
      this.built.set(name, p)
    }
    return p
  }

  /** 計算だけで作る材質。計算の組み立てを待つあいだは、ほかの絵に順番を譲る。 */
  private async make(made: Made): Promise<THREE.Texture[]> {
    await this.blocks.ready()
    return this.gate.run(() => this.blocks.make(made), MAKING)
  }

  /** 色と凹凸だけが届く材質。見当から外れた分の絵は、ないことがある。 */
  private async guess(name: string, guess: Guess): Promise<THREE.Texture[]> {
    const paths = PARTS.map((k) => `tex/${name}_${k}.avif`),
      there = paths.filter(hasFile)
    await this.blocks.ready()
    return this.converted(
      there,
      (images) =>
        this.blocks.guess(
          guess,
          paths.map((p) => images[there.indexOf(p)]),
        ),
      GUESSING,
    )
  }
  /** 写真の一部から作る材質。大きな絵が 7 枚あるので、1 枚ずつほどいて GPU へ送る。 */
  private async sew(name: string, quilt: Quilt): Promise<THREE.Texture[]> {
    const [map, ...files] = await Promise.all([
        this.data(`tex/${name}_w.gz`).then(places),
        ...FILES.map((kind) => read(`tex/${name}_${kind}.avif`)),
      ]),
      images = files.map((file) => () => decode(file))
    return this.gate.run(() => this.blocks.quilt(quilt, images, map), SEWING)
  }

  /** 繰り返して貼る絵。同じ絵を使う材質どうしで 1 つを使い回す。 */
  private tiled(paths: string[], convert: (images: ImageBitmap[]) => Promise<THREE.Texture>): Promise<THREE.Texture> {
    let p = this.cache.get(paths[0])
    if (!p) {
      p = this.track(this.converted(paths, convert)).then(tile)
      this.cache.set(paths[0], p)
    }
    return p
  }
  /** 落とすのは一度に始め、ほどいて変える所だけを、決まった量ずつ進める。待つあいだに持つのは、縮んだままのデータだけ。 */
  private async converted<T>(paths: string[], convert: (images: ImageBitmap[]) => Promise<T>, room?: number): Promise<T> {
    const files = await Promise.all(paths.map(read))
    return this.gate.run(async () => convert(await Promise.all(files.map(decode))), room ?? weight(files))
  }

  /** 焼いた光の絵。大きいので、縮小版を作らずに圧縮する。町を組み立てるのに要るので、材質の絵の順番を待たない。 */
  baked(path: string): Promise<THREE.Texture> {
    return this.track(
      read(path)
        .then(decode)
        .then(async (image) => (await this.blocks.flat(image)) ?? plain(image)),
    )
  }
  /** 圧縮せずに使う絵。小さな絵と、わずかな段差も目につく空。 */
  image(path: string, wrap: THREE.Wrapping = THREE.ClampToEdgeWrapping): Promise<THREE.Texture> {
    return this.track(
      read(path)
        .then(decode)
        .then((image) => {
          const t = plain(image)
          t.wrapS = wrap
          return t
        }),
    )
  }
}

/** 上下左右に繰り返して貼れるようにする。 */
function tile(t: THREE.Texture): THREE.Texture {
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.anisotropy = 8
  return t
}
/** 絵をそのまま GPU に置く。GPU へ送り終えたら、元の絵を手放す（three.js が送った直後に onUpdate を呼ぶ）。 */
function plain(image: ImageBitmap): THREE.Texture {
  const t = new THREE.Texture(image as never)
  t.onUpdate = () => image.close()
  t.flipY = false
  t.generateMipmaps = false
  t.minFilter = t.magFilter = THREE.LinearFilter
  t.colorSpace = THREE.NoColorSpace
  t.needsUpdate = true
  return t
}
