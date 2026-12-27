// 小物と木の形を、配る形に書く。 node pipeline/shapes/build.mjs   build/props_*・build/shapes/*.json -> public/world/props.bin
// 読む側は src/props/build.ts。書き終えたら読み直して、同じ形に戻ることも確かめる。
import { writeFileSync } from 'node:fs'
import { openShapes, readShapes } from '../../src/props/build.ts'
import { stamp } from '../../src/props/coder.ts'
import { weave } from '../../src/props/tubes.ts'
import { fine, glb, json, SAME, SOFT, woven } from './source.ts'
import { NearTeller, ThinTeller } from './teller.ts'
import { Writer } from './writer.ts'

const all = woven(),
  fars = json('shapes/fars.json')
/** 三角形の網で送る部品。遠くの形は、fars.mjs が選んだ三角形で書く。 */
const mesh = (key) => {
  const { piece, steps } = all.get(key)
  return {
    kind: 0,
    near: new NearTeller(piece, fine(piece)),
    far: steps.map((_, k) => (net) => new ThinTeller(net, fars[key][k])),
  }
}

/** 三角形の合計を budget に収めて、ずれの合計をいちばん小さくする割り当て。options は、葉ごとの {faces, cost, many（使う回数）} の一覧。 */
function share(options, budget) {
  let low = 1e-12,
    high = 1e3
  const pick = (k) => options.map((o) => o.reduce((a, q) => (q.cost + k * q.faces * q.many < a.cost + k * a.faces * a.many ? q : a)))
  for (let i = 0; i < 80; i++) {
    const k = Math.sqrt(low * high)
    if (pick(k).reduce((n, q) => n + q.faces * q.many, 0) > budget) low = k
    else high = k
  }
  return pick(high)
}

/** 小枝で送る葉。budget は、段ごとの三角形の数。 */
function leaves(name, { budget, off, step, turn }) {
  const s = json('shapes/sprigs.json')[name],
    cuts = json('shapes/cuts.json')[name],
    kinds = s.kinds.map((k) => ({ types: k.type, places: k.type.map((_, i) => ({ at: k.t[i], turn: k.q[i], size: k.s[i] })) })),
    twigs = s.twigs.map(([kind, x, y, z, a, b, c, d, size, levels]) => ({
      kind,
      at: [x - off[0], y - off[1], z - off[2]],
      turn: [a, b, c, d],
      size,
      levels,
    })),
    // 葉は、少ない数で茂って見えるように、かけらごとに拡大してある
    pieces = s.grow.map((ls, k) => {
      const many = s.pieces.map(() => 0),
        size = s.pieces.map(() => 0)
      for (const t of twigs) {
        let nth = 0
        kinds[t.kind].types.forEach((type, i) => {
          for (const p of s.types[type])
            if (t.levels[nth++] > k) {
              many[p]++
              size[p] += (t.size * kinds[t.kind].places[i].size) ** 3
            }
        })
      }
      // 柄や軸は、元の太さのまま、近くだけで使う。葉と同じに拡大したり、1 枚の三角形にしたりすると、とがった帯に見える
      const list = cuts
          .flatMap((parts, p) => parts.map((leaf) => ({ p, leaf, ls: leaf.stalk ? 1 : ls })))
          .filter(({ p, leaf }) => many[p] && !(k && leaf.stalk)),
        got = share(
          list.map(({ p, leaf, ls }) =>
            [{ faces: 0, cost: leaf.hole }, ...leaf.cuts.filter((q) => !leaf.stalk || q.faces > 1)].map((q) => ({
              ...q,
              cost: q.cost * leaf.area * size[p] * ls ** 3,
              many: many[p],
            })),
          ),
          budget[k],
        ),
        whole = list.reduce((n, { p, leaf, ls }) => n + leaf.area * size[p] * ls ** 3, 0)
      console.log(
        name,
        k,
        '三角形',
        got.reduce((n, q) => n + q.faces * q.many, 0),
        '葉のずれ mm（置く大きさで）',
        ((got.reduce((n, q) => n + q.cost, 0) / whole) * 1000).toFixed(2),
        'なくした部分',
        got.filter((q) => !q.faces).length,
      )
      const bits = k ? 11 : 12
      return s.pieces.map((piece, p) => {
        const m = { pos: [], nor: [], uv: [], index: [] }
        list.forEach((q, i) => {
          const c = got[i]
          if (q.p !== p || !c.faces) return
          const first = m.pos.length / 3
          m.pos.push(...c.pos.map((v, j) => piece.mid[j % 3] + q.ls * (v - piece.mid[j % 3])))
          m.nor.push(...c.nor)
          m.uv.push(...c.uv)
          m.index.push(...c.index.map((v) => v + first))
        })
        return new NearTeller(m, { step: k ? 5e-4 : 2e-4, bits, oct: 63 })
      })
    })
  return { kind: 1, sprigs: { step, fine: turn, pieces, types: s.types, kinds, twigs } }
}

/** 小枝で送る、くすの枝。型ごとに、輪から管を張った形にしておく。 */
function twigged(table, off) {
  const s = json('shapes/sprigs.json').kusu_twigs,
    kinds = s.kinds.map((k) => ({ types: k.type, places: k.type.map((_, i) => ({ at: k.t[i], turn: k.q[i], size: k.s[i] })) })),
    twigs = s.twigs.map(([kind, x, y, z, a, b, c, d, size, levels]) => ({
      kind,
      at: [x - off[0], y - off[1], z - off[2]],
      turn: [a, b, c, d],
      size,
      // 遠くで使わない型は、段を下げておく
      levels: levels.map((l, i) => Math.min(l, table[s.kinds[kind].type.flatMap((t) => s.types[t])[i]]?.sides.filter(Boolean).length ?? 0)),
    })),
    pieces = [0, 1, 2].map((k) =>
      s.pieces.map((_, p) => {
        const t = table[p]
        if (!t?.sides[k]) return new NearTeller({ pos: [], nor: [], uv: [], index: [] }, { step: 5e-4, bits: 10, oct: 63 })
        const rings = t.rings.filter((q) => q[5] > k),
          far = rings.map((q, i) => (i ? Math.hypot(...[0, 1, 2].map((z) => q[z] - rings[i - 1][z])) : 0)),
          whole = far.reduce((a, b) => a + b, 0)
        let run = 0
        // 管に沿う割合 → 元の素材の、絵の縦の座標
        const along = new Map(rings.map((q, i) => [(run += far[i]) / whole, q[4]])),
          [u0, u1] = t.u,
          paint = (a, _, f) => [
            u0 + a * (u1 - u0),
            along.get([...along.keys()].reduce((x, y) => (Math.abs(y - f) < Math.abs(x - f) ? y : x))),
          ]
        return new NearTeller(weave([{ sides: t.sides, rings: t.rings.map((q) => [...q.slice(0, 4), q[5]]) }], k, paint), {
          step: 5e-4,
          bits: 12,
          oct: 63,
        })
      }),
    )
  return { kind: 1, sprigs: { step: 5e-4, fine: 8191, pieces, types: s.types, kinds, twigs } }
}
/** 枝の管。原点を、木の根もとに合わせる。 */
const tubed = (paint, list, off) => ({
  kind: 2,
  paint,
  tubes: list.map(({ sides, rings }) => ({
    sides,
    rings: rings.map(([x, y, z, r, , level]) => [x - off[0], y - off[1], z - off[2], r, level]),
  })),
})

/** 木。遠くの形の名前と、段ごとの三角形の数を決めてある。 */
function trees() {
  const info = json('props_tree.json'),
    tubes = json('shapes/tubes.json'),
    off = (name) => {
      const [x, y, z] = info[name].off
      return [x, z, -y]
    },
    plan = (names, parts) => ({ looks: [{ names, mats: parts.map(([mat]) => mat) }], parts: parts.map(([, ...sources]) => sources) })
  return [
    plan(
      ['tree', 'tree_l', 'tree_far'],
      [
        ['jacaranda_tree_trunk', mesh('tree jacaranda_tree_trunk')],
        ['jacaranda_tree_branches', mesh('tree jacaranda_tree_branches'), tubed(0, tubes.tree.tubes, off('tree'))],
        ['jacaranda_tree_leaves', leaves('tree', { budget: [70000, 13000, 2800], off: off('tree'), step: 1e-3, turn: 255 })],
      ],
    ),
    plan(
      ['kusu', 'kusu_l', 'kusu_f'],
      [
        ['island_tree_01', mesh('kusu island_tree_01')],
        ['island_tree_01_branches', twigged(tubes.kusu_twigs, off('kusu'))],
        ['island_tree_01_leaves', leaves('kusu', { budget: [66000, 17000, 3700], off: off('kusu'), step: 5e-4, turn: 8191 })],
      ],
    ),
    plan(
      ['zelk', 'zelk_l', 'zelk_f'],
      [
        ['tree_small_02_trunk', mesh('zelk tree_small_02_trunk')],
        ['tree_small_02_branches', tubed(1, tubes.zelk.tubes, off('zelk'))],
        ['tree_small_02_leaves', leaves('zelk', { budget: [60000, 15000, 4000], off: off('zelk'), step: 1e-3, turn: 511 })],
      ],
    ),
  ]
}

/** 木のほかの小物。 */
function small() {
  const shapes = glb('props_small.glb')
  return [...shapes]
    .filter(([name]) => !SAME[name])
    .map(([name, parts]) => {
      const keys = parts.map((m) => `${name} ${m.mat}`),
        far = all.get(keys[0]).steps.length > 0
      return {
        looks: [name, ...Object.keys(SAME).filter((k) => SAME[k] === name)].map((n) => ({
          names: far ? [n, `${n}_l`] : [n],
          mats: shapes.get(n).map((m) => m.mat),
        })),
        parts: keys.map((key) => [mesh(key)]),
      }
    })
}

/** 塊に分ける。1 つの塊を 1 つの Worker が読むので、読む時間がそろうように、三角形の数で分ける。似た物どうしを集めると、よく縮む。 */
function parted(list, n) {
  const size = (plan) => plan.parts.flat().reduce((k, s) => k + s.near.head[3], 0),
    soft = (plan) => (SOFT.test(plan.looks[0].mats[0]) ? 0 : 1),
    whole = list.reduce((k, plan) => k + size(plan), 0),
    out = Array.from({ length: n }, () => [])
  let run = 0
  for (const plan of [...list].sort((a, b) => soft(a) - soft(b))) {
    out[Math.min(n - 1, Math.floor(((run + size(plan) / 2) / whole) * n))].push(plan)
    run += size(plan)
  }
  return out
}
const plans = [trees(), ...parted(small(), 3)],
  chunks = plans.map((plan, i) => {
    const w = new Writer(),
      made = readShapes(w, plan),
      coded = w.finish(),
      bytes = Buffer.concat([Buffer.from(new Uint32Array([stamp(coded)]).buffer), coded]),
      back = openShapes(bytes),
      flat = (list) => list.flatMap((m) => m.parts.flat().flatMap((s) => [s.pos, s.nor, s.uv, s.index]))
    if (JSON.stringify(made.map((m) => m.looks)) !== JSON.stringify(back.map((m) => m.looks))) throw new Error('名前が元に戻らない')
    const again = flat(back)
    flat(made).forEach((a, k) => {
      const b = again[k]
      if (a.length !== b.length || a.some((v, j) => v !== b[j])) throw new Error('形が元に戻らない')
    })
    const spent = {}
    w.spent.forEach((v, k) => (spent[Math.floor(k / 10) * 10] = (spent[Math.floor(k / 10) * 10] ?? 0) + v / 8e3))
    console.log(
      '塊',
      i + 1,
      (bytes.length / 1e3).toFixed(1),
      'kB',
      Object.entries(spent)
        .map(([k, v]) => `${k}:${v.toFixed(1)}`)
        .join(' '),
    )
    for (const m of made)
      for (const { names } of m.looks.slice(0, 1))
        names.forEach(
          (n, k) =>
            /^(tree|kusu|zelk)/.test(n) &&
            console.log(
              n,
              '三角形',
              m.parts.map((p) => p[k].index.length / 3),
              '点',
              m.parts.map((p) => p[k].pos.length / 3),
            ),
        )
    return bytes
  }),
  head = new Uint32Array([chunks.length, ...chunks.map((c) => c.length)])
writeFileSync(new URL('../../public/world/props.bin', import.meta.url), Buffer.concat([Buffer.from(head.buffer), ...chunks]))
console.log('props.bin', ((head.byteLength + chunks.reduce((n, c) => n + c.length, 0)) / 1e3).toFixed(1), 'kB')
