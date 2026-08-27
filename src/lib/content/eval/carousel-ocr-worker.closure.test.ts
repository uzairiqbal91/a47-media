import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

const NODE_MODULES = join(process.cwd(), 'node_modules')
const ENTRY = join(NODE_MODULES, 'tesseract.js/src/worker-script/node/index.js')

/** Builtins the worker requires that are never files in `node_modules`. */
const BUILTINS = new Set(['fs', 'util', 'zlib', 'worker_threads', 'path', 'os', 'crypto'])

/**
 * `node-fetch` is reached as `global.fetch || require('node-fetch')`, which short-circuits on
 * Node 18+, so it is never loaded on any runtime this ships to.
 */
const SHORT_CIRCUITED = new Set(['node-fetch'])

/**
 * The worker picks ONE of six core variants by a name computed at runtime from SIMD feature
 * detection, so no single variant is required ahead of time — the package manifest stands in for
 * all of them, and `recognize`'s own timeout covers the variant being absent.
 */
const RUNTIME_CHOSEN_PREFIX = 'tesseract.js-core/'

/** Walk `require()` from the worker entry, recursively, staying inside the package. */
function requireClosure(entry: string): { files: Set<string>; packages: Set<string> } {
  const files = new Set<string>()
  const packages = new Set<string>()
  const visit = (abs: string) => {
    if (files.has(abs) || !existsSync(abs)) return
    files.add(abs)
    for (const match of readFileSync(abs, 'utf8').matchAll(/require\((['"])([^'"]+)\1\)/g)) {
      const spec = match[2]
      if (BUILTINS.has(spec) || SHORT_CIRCUITED.has(spec)) continue
      if (!spec.startsWith('.')) { packages.add(spec); continue }
      let target = resolve(dirname(abs), spec)
      if (existsSync(target) && statSync(target).isDirectory()) target = join(target, 'index.js')
      else if (!target.endsWith('.js')) target += '.js'
      visit(target)
    }
  }
  visit(entry)
  return { files, packages }
}

/**
 * ENG-427 — the preflight's file list must cover what the worker thread ACTUALLY loads.
 *
 * The production incident was per-file tracing shipping some of `src/worker-script` and not the
 * rest, so a hand-written subset leaves a future packaging change able to satisfy the guard and
 * reproduce the outage. Two review rounds each found the list short: the first checked 2 of the
 * files, the second still missed `gunzip`, `cache`, `dump`, `setImage`, `defaultOutput`,
 * `getEnvironment`, `log`, `PSM`, `OEM` and the `bmp-js` package.
 *
 * Hand-maintaining it clearly does not work, so this derives the truth from the INSTALLED package
 * instead. A tesseract upgrade that adds a require reds here rather than silently reopening the
 * hole — which is the only way a list like this stays honest.
 */
describe('the OCR preflight covers the whole worker require closure', () => {
  const source = readFileSync(join(process.cwd(), 'src/lib/content/eval/carousel-ocr-worker.ts'), 'utf8')
  const declared = new Set(
    [...source.matchAll(/^\s*'([^']+\.(?:js|json))',$/gm)].map((match) => match[1]),
  )

  it('reads a non-empty list out of the module (guards the parse itself)', () => {
    expect(declared.size).toBeGreaterThan(10)
    expect(existsSync(ENTRY)).toBe(true)
  })

  it('declares every file the worker loads', () => {
    const { files } = requireClosure(ENTRY)
    const undeclared = [...files]
      .map((file) => relative(NODE_MODULES, file))
      .filter((file) => !declared.has(file))
    expect(undeclared).toEqual([])
  })

  it('declares every external package the worker loads', () => {
    const { packages } = requireClosure(ENTRY)
    const undeclared = [...packages]
      .filter((pkg) => !pkg.startsWith(RUNTIME_CHOSEN_PREFIX))
      .filter((pkg) => {
        // `is-url` is declared as `is-url/package.json`; `regenerator-runtime/runtime` as `.js`.
        const asManifest = `${pkg.split('/')[0]}/package.json`
        return !declared.has(asManifest) && !declared.has(`${pkg}.js`) && !declared.has(pkg)
      })
    expect(undeclared).toEqual([])
  })

  it('declares the runtime-chosen core package by its manifest', () => {
    const { packages } = requireClosure(ENTRY)
    expect([...packages].some((pkg) => pkg.startsWith(RUNTIME_CHOSEN_PREFIX))).toBe(true)
    expect(declared.has('tesseract.js-core/package.json')).toBe(true)
  })

  it('declares nothing that is not actually installed', () => {
    const phantom = [...declared].filter((file) => !existsSync(join(NODE_MODULES, file)))
    expect(phantom).toEqual([])
  })
})
