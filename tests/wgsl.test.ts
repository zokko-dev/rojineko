import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/** WGSL で名前に使えない語（仕様の Reserved Words と Keyword）のうち、英単語として使いそうな物。 */
const TAKEN =
  'active alias as async attribute auto await become binding_array break case cast catch class common compile concept const const_assert continue continuing crate debugger default delete demote diagnostic discard do else enable enum explicit export extends extern external fallthrough false filter final finally fn for friend from get goto if impl implements import inline interface layout let loop macro match meta mod module move mut mutable namespace new nil null of operator override package partial pass patch precise precision private protected pub public readonly ref regardless register require requires resource restrict return self set shared sizeof smooth static std struct subroutine super switch target template this throw trait true try type typedef union unless unsafe use using var varying virtual volatile where while with yield'.split(
    ' ',
  )

describe('GPU のプログラムに渡る名前', () => {
  it('頂点の値（attribute）の名前に、WGSL の予約語を使わない', () => {
    const root = new URL('../src', import.meta.url).pathname,
      bad: string[] = []
    let seen = 0
    for (const f of readdirSync(root, { recursive: true }) as string[]) {
      if (!f.endsWith('.ts')) continue
      for (const [, name] of readFileSync(join(root, f), 'utf8').matchAll(/\battribute\(\s*['"`](\w+)['"`]/g)) {
        seen++
        if (TAKEN.includes(name)) bad.push(`${f}: ${name}`)
      }
    }
    expect(seen).toBeGreaterThan(40)
    expect(bad).toEqual([])
  })
})
