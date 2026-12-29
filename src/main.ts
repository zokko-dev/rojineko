import * as THREE from 'three/webgpu'
import { COATS, coatOf } from './cat/coats'
import { Cat } from './core/cat'
import { Collider } from './core/collider'
import { approach, clamp } from './core/math'
import { Sound } from './audio/sound'
import { Trouble } from './i18n'
import { missing } from './core/files'
import { Controls, touchOnly } from './input'
import { drawWaiting } from './play/later'
import { Play } from './play/play'
import { Press } from './play/press'
import { Assets } from './render/assets'
import { Eyes, FOV } from './render/eyes'
import { Follow } from './render/follow'
import { Marker } from './render/marker'
import { Paws } from './render/paws'
import { Pupil } from './render/pupil'
import { Quality } from './render/quality'
import { View } from './render/view'
import { webgpu } from './render/webgpu'
import { loadTown } from './render/world'
import { MiniMap } from './map'
import { loadKit } from './stray/kit'
import { isCoat } from './stray/looks'
import { Self } from './stray/self'
import { Ui } from './ui'

const canvas = document.querySelector<HTMLCanvasElement>('#view')!
const query = new URLSearchParams(location.search)
const STEP = 1 / 120

interface Free {
  p: [number, number, number]
  t: [number, number, number]
  f: number
}

async function boot(ui: Ui): Promise<void> {
  if (touchOnly()) throw new Trouble('touch') // 町のデータを読み始める前に止める
  if (!navigator.gpu) throw new Trouble('webgpu')
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' })
  if (!adapter) throw new Trouble('gpu')
  const renderer = webgpu({ canvas, antialias: false, powerPreference: 'high-performance' })
  await renderer.init()
  // 開いただけで帰る人に、素材を送らない。前に落とした物がそろっていれば、聞かずに進む
  const bytes = await missing()
  if (bytes) await ui.ask(bytes)
  const t0 = performance.now()
  const assets = new Assets(renderer, (f) => ui.progress(f * 0.86))
  assets.warm()
  const [town, pelts, plumage] = await Promise.all([loadTown(assets, renderer), assets.aside('pelts'), assets.aside('plumage')])
  const { info, collider } = town,
    col = new Collider(collider.positions, collider.tags, info.tags)
  const camera = new THREE.PerspectiveCamera(FOV, innerWidth / innerHeight, 0.02, 700)
  camera.rotation.order = 'YXZ'
  const cat = new Cat(col, info.limit),
    pupil = new Pupil(col, town.probes, new THREE.Vector3(...info.sun.dir).normalize()),
    paws = new Paws(town.shading, cat, pelts, coatOf(ui.options.coat)),
    marker = new Marker()
  town.scene.add(paws.group, paws.whiskers, marker.mesh)
  // 町の猫と、後ろから見た自分の猫。読めなければ、どちらもいない町で始める
  const kit = loadKit(assets, town.shading).catch((e: unknown) => {
      console.warn('猫の体を読み込めませんでした', e)
      return null
    }),
    [play, self] = await Promise.all([Play.load(assets, town, col, plumage, kit), kit.then((k) => k && Self.load(k, col))])
  if (self) town.scene.add(self.figure.root)
  const view = new View(renderer, town.scene, camera, town)
  cat.place(0.25, 0.3, 3.2, 0.12)
  cat.pitch = 0.02
  const quality = new Quality(renderer, camera, query.get('dpr')),
    eyes = new Eyes(camera, cat),
    follow = new Follow(camera, cat, col),
    map = new MiniMap(info.limit)

  /** 猫の目の位置と向き。後ろからの視点では、カメラと別になる。 */
  const face = { at: new THREE.Vector3(), turn: new THREE.Quaternion() }
  const controls = new Controls(canvas, (on) => ui.playing(on)),
    sound = new Sound()
  void sound.load().catch((e: unknown) => console.warn('音なしで続けます', e))
  ui.onStart = () => {
    sound.resume()
    void controls.lock()
  }
  /** 前足のボタン。長押しで物を押す、土を掘る、壁で爪をとぐ。 */
  const press = new Press(),
    usePaw = (dt: number, held: boolean) => {
      const act = press.update(dt, held && cat.mode !== 'gather')
      if (act === 'raise') {
        paws.raise()
        play.drip.stop()
      } else if (act === 'strike') {
        if (play.bite(cat, face.at, cat.look(look))) paws.lower()
        else {
          const hit = paws.strike(look)
          if (hit) play.swipe(hit.from, look, hit.delay)
        }
      } else if (act === 'press') {
        play.reachOut(cat, face.at, cat.look(look))
        paws.lower()
      } else if (act === 'leave') play.letGo()
      paws.touch = play.touch
      paws.dirty(play.traces.grime)
      paws.soak(play.traces.wet)
    }
  paws.onLift = (at, yaw, deep) => play.print(at, yaw, deep, cat)
  paws.give = (at) => play.give(at)
  paws.flick = play.drip
  paws.feelers = play.feelers
  controls.onMeow = () => sound.meow()
  controls.onToggle = (id) => ui.toggle(id)
  controls.onView = () => ui.turnView()

  const wear = (id: string) => {
    if (self && isCoat(id)) void self.wear(id).catch((e: unknown) => console.error(e))
  }
  ui.cats(COATS, (id) => {
    ui.setCoat(id)
    paws.setCoat(coatOf(id))
    wear(id)
  })
  wear(ui.options.coat)

  const prev = cat.pos.clone(),
    body = cat.pos.clone(),
    look = new THREE.Vector3()
  let last = performance.now(),
    acc = 0,
    frames = 0,
    ms = 16.7,
    lid = 1,
    clock = 0,
    focus = 0
  const dbg = {
    play,
    ui,
    sound,
    cat,
    camera,
    renderer,
    view,
    town,
    pupil,
    paws,
    self,
    follow,
    controls,
    ms: 0,
    frames: 0,
    load: performance.now() - t0,
    free: null as Free | null,
    run: false,
    tick: () => {},
    clock: null as number | null,
  }
  Object.assign(window, { __cat: dbg })

  const tick = () => {
    const t = dbg.clock ?? performance.now(),
      raw = Math.min((t - last) / 1000, 0.05),
      active = controls.locked || dbg.run
    ms += (t - last - ms) * 0.05
    last = t
    frames++
    controls.sensitivity = ui.options.sensitivity
    const inp = controls.poll(raw)
    const dt = active ? raw : 0
    // そっと押している間は、にじり寄るだけ。前足が伸びきりそうなら、自分から少しずつ寄る
    if (press.pressing) {
      inp.x *= 0.3
      inp.y = inp.y ? inp.y * 0.3 : play.nudge.strain ? 0.09 : 0
      inp.sprint = false
    }
    if (active) {
      cat.yaw -= controls.lookX
      cat.pitch = clamp(cat.pitch - controls.lookY, -1.4, 1.35)
      acc += dt
      while (acc >= STEP) {
        prev.copy(cat.pos)
        cat.step(STEP, inp)
        acc -= STEP
      }
    }
    const turn = controls.lookX
    controls.lookX = controls.lookY = 0
    body.lerpVectors(prev, cat.pos, acc / STEP)

    sound.volume = ui.options.volume
    sound.distant = play.far
    sound.hush = play.hush.level
    sound.update(cat, active, dt)
    for (const e of cat.events) {
      sound.event(e)
      eyes.event(e)
    }
    cat.events.length = 0

    // ---------------------------------------------------------------- 目の位置
    const { shake, view: from } = ui.options
    eyes.update(raw, clock, body, turn, inp.sneak, { shake, collar: from === 'collar' }, play.scratch.wall?.point ?? play.chimes.point)
    const stand = body.clone().setY(eyes.y)
    follow.update(raw, from === 'behind' && self !== null, stand)
    if (dbg.free) {
      camera.position.fromArray(dbg.free.p)
      camera.up.set(0, 1, 0)
      camera.lookAt(...dbg.free.t)
      camera.fov = dbg.free.f
    }
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
    camera.getWorldDirection(look)

    if (active) usePaw(dt, controls.paw)
    focus = approach(focus, active && cat.goal ? 1 : 0, 5, raw)
    paws.update(raw, stand, camera, clock, focus)
    paws.group.visible = !follow.on
    face.at.copy(camera.position)
    face.turn.copy(camera.quaternion)
    if (self && follow.on) {
      self.update(raw, cat, stand, paws.hands, play.drowsy)
      self.cast(town.shading)
      self.eye(face.at, face.turn)
    } else self?.hide()
    play.update(dt, cat, camera, face)
    map.update(body.x, body.z, cat.yaw)
    marker.update(raw, active && ui.options.hint ? cat.goal : null, cat.pos)
    paws.whiskers.visible = !dbg.free && !follow.on

    // ---------------------------------------------------------------- 光と画面
    clock += raw
    town.shading.time.value = clock
    town.shading.frame.value = frames % 64
    view.grain.value = frames % 97
    view.exposure.value = pupil.update(raw, camera.position, look, frames < 3 || dbg.free !== null)
    view.rush.value = eyes.rush
    view.blur.value = (ui.options.shake ? 0.36 : 0.16) * Math.min(1, 0.0167 / Math.max(raw, 0.004))
    lid = dbg.free ? 0 : lid * Math.exp(-raw * 2.4)
    // うとうとしてまぶたが下りるのは、猫の目で見ているときだけ
    view.lid.value = Math.max(lid < 0.004 ? 0 : lid, dbg.free ? 0 : play.lid * (1 - follow.k))
    view.glow.value = play.glow * (1 - follow.k)
    view.render()

    quality.update(frames, ms)
    dbg.ms = ms
    dbg.frames = frames
  }
  dbg.tick = tick
  // 最初の数枚は、画面のプログラムの組み立てで時間がかかる。読み込みの絵の裏で済ませておく
  ui.progress(0.9)
  eyes.update(STEP, 0, cat.pos, 0, false, { shake: ui.options.shake, collar: ui.options.view === 'collar' })
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld()
  await view.prepare()
  ui.progress(0.94)
  await new Promise((r) => setTimeout(r, 30))
  for (let i = 0; i < 4; i++) {
    tick()
    await new Promise((r) => requestAnimationFrame(r))
    ui.progress(0.95 + i * 0.012)
  }
  await (renderer.backend as unknown as { device: GPUDevice }).device.queue.onSubmittedWorkDone()
  renderer.setAnimationLoop(tick)
  ui.ready()
  // はじめの画面を早く出すため、すぐには要らない物は、メニューの裏で用意する
  void play.listen(sound.line).catch((e: unknown) => console.warn('遊びの音なしで続けます', e))
  void play.unfold().catch((e: unknown) => console.warn('落ちた洗濯物は、平たいままにします', e))
  await drawWaiting()
  void view.prepareLater()
}

const ui = new Ui()
boot(ui).catch((e: unknown) => {
  console.error(e)
  ui.fail(e)
})
