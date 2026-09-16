import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * Round 3, finding 4 — resolve the same way the module under test does.
 *
 * `resolveWorkerRuntime` searches six parent roots AND `tesseract.js/node_modules`. Pinning this
 * test to `cwd()/node_modules` alone would red it on any layout that nests or hoists a dependency
 * (a version conflict, pnpm, workspaces) while the runtime resolves everything fine — a false
 * stop-the-line, which this repo has already been bitten by tonight.
 */
function nodeModulesChain(): string[] {
  const chain: string[] = []
  let dir = process.cwd()
  for (let depth = 0; depth < 6; depth += 1) {
    const candidate = join(dir, 'node_modules')
    if (existsSync(candidate)) chain.push(candidate)
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  const nested = chain
    .map((root) => join(root, 'tesseract.js', 'node_modules'))
    .filter((root) => existsSync(root))
  return [...nested, ...chain]
}

const CHAIN = nodeModulesChain()
const NODE_MODULES = CHAIN.find((root) => existsSync(join(root, 'tesseract.js')))!
const ENTRY = join(NODE_MODULES, 'tesseract.js/src/worker-script/node/index.js')
/**
 * The MAIN-THREAD entry, walked alongside the worker's — round 7, finding 4.
 * `import('tesseract.js')` loads this closure before any worker exists, and it was unguarded: a
 * trace dropping `createWorker.js` or `worker/node/spawnWorker.js` left the preflight saying ok
 * while the load failed with a raw MODULE_NOT_FOUND and no diagnosable reason.
 */
const MAIN_ENTRY = join(NODE_MODULES, 'tesseract.js/src/index.js')

/** True when `file` resolves anywhere the runtime would look. */
const installedSomewhere = (file: string) => CHAIN.some((root) => existsSync(join(root, file)))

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

/**
 * Round 3, finding 3 — resolve a relative specifier the way Node does, and THROW when it cannot be
 * resolved rather than returning.
 *
 * The previous version appended `.js` to anything that did not already end in it, so a
 * `require('./x.json')` produced a path that failed `existsSync`, and `visit` silently returned —
 * dropping that file AND its whole subtree from the computed closure. In a test whose entire
 * premise is that a hand-maintained list "clearly does not work", a resolver that silently prunes
 * reopens the same hole on the next upgrade.
 */
function resolveRelative(from: string, spec: string): string {
  const base = resolve(dirname(from), spec)
  if (existsSync(base) && statSync(base).isDirectory()) {
    const manifest = join(base, 'package.json')
    if (existsSync(manifest)) {
      const main = JSON.parse(readFileSync(manifest, 'utf8')).main
      if (typeof main === 'string') return resolve(base, main)
    }
    return join(base, 'index.js')
  }
  for (const candidate of [base, `${base}.js`, `${base}.json`, `${base}.cjs`, `${base}.mjs`]) {
    if (existsSync(candidate)) return candidate
  }
  throw new Error(`unresolvable require('${spec}') from ${from} — the closure walk cannot be trusted`)
}

/** The CommonJS entry a package declares, preferring `exports['.']` over `main`. */
function packageEntry(spec: string): string | null {
  const name = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]
  const root = CHAIN.find((dir) => existsSync(join(dir, name, 'package.json')))
  if (!root) return null
  const manifest = JSON.parse(readFileSync(join(root, name, 'package.json'), 'utf8'))
  const exported = manifest.exports?.['.'] ?? manifest.exports
  const condition = typeof exported === 'string'
    ? exported
    : exported?.require ?? exported?.default
  const resolved = typeof condition === 'string' ? condition : condition?.default
  const entry = typeof resolved === 'string' ? resolved : manifest.main
  const target = join(root, name, typeof entry === 'string' ? entry : 'index.js')
  return existsSync(target) ? target : null
}

/** Walk `require()` from the worker entry, recursively, crossing package boundaries. */
function requireClosure(entry: string): { files: Set<string>; packages: Set<string> } {
  const files = new Set<string>()
  const packages = new Set<string>()
  const visit = (abs: string) => {
    if (files.has(abs) || !existsSync(abs)) return
    files.add(abs)
    for (const match of readFileSync(abs, 'utf8').matchAll(/require\((['"])([^'"]+)\1\)/g)) {
      const spec = match[2]
      if (BUILTINS.has(spec) || SHORT_CIRCUITED.has(spec)) continue
      if (!spec.startsWith('.')) {
        packages.add(spec)
        // Round 5, finding 1 — WALK INTO the package too. Stopping at the boundary is what let
        // `bmp-js/lib/encoder.js` and `lib/decoder.js` stay off the list through four rounds: they
        // are top-level requires of `bmp-js/index.js`, reached at worker boot, and a trace that
        // shipped the entry without `lib/` killed the thread the same uncatchable way. The variant
        // files under `tesseract.js-core` are excluded on purpose — the worker picks ONE by a name
        // computed at runtime, so requiring all six would be a lie in the other direction.
        if (!spec.startsWith(RUNTIME_CHOSEN_PREFIX)) {
          const entry = packageEntry(spec)
          if (entry) visit(entry)
        }
        continue
      }
      visit(resolveRelative(abs, spec))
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
    [...source.matchAll(/^\s*'([^']+\.(?:js|json|cjs|mjs))',$/gm)].map((match) => match[1]),
  )
  /** Quoted entries from a named `const NAME = [...] as const` array, comments stripped. */
  const listOf = (name: string): string[] => {
    const body = source.match(new RegExp(`const ${name} = \\[([\\s\\S]*?)\\] as const`))?.[1] ?? ''
    return [...body.replace(/\/\/.*$/gm, '').matchAll(/'([^']+)'/g)].map((m) => m[1])
  }

  /** The bare package names the module checks manifest-and-entry for. */
  const declaredPackages = new Set(listOf('WORKER_RUNTIME_PACKAGES'))
  /** Files INSIDE those packages that the module checks explicitly. */
  const declaredPackageFiles = new Set(listOf('WORKER_RUNTIME_PACKAGE_FILES'))

  /** The entry file a declared package resolves to, so the walk's own entries count as covered. */
  const declaredEntries = new Set(
    [...declaredPackages].map((name) => packageEntry(name)).filter((entry): entry is string => !!entry),
  )

  it('reads a non-empty list out of the module (guards the parse itself)', () => {
    expect(declared.size).toBeGreaterThan(10)
    expect(existsSync(ENTRY)).toBe(true)
    expect(CHAIN.length).toBeGreaterThan(0)
  })

  /**
   * The resolver's own contract, asserted directly. Reverting it to the silent-prune form does not
   * red the closure assertions below — today's tesseract has no `.json`/`.mjs` requires, so the
   * lossy branch never fires against this dependency tree. That makes the fix latent, and a latent
   * guard nobody can falsify is the shape of every vacuous check this PR has already produced. So
   * the behaviour is pinned where it IS observable.
   */
  it('throws on an unresolvable require rather than silently pruning a subtree', () => {
    expect(() => resolveRelative(ENTRY, './definitely-not-here'))
      .toThrow(/unresolvable require/)
  })

  it('resolves extensions Node resolves, not just .js', () => {
    // `constants/OEM.js` exists; asking for it without an extension must find it.
    const withoutExtension = resolveRelative(ENTRY, '../../constants/OEM')
    expect(withoutExtension.endsWith('OEM.js')).toBe(true)
    // A directory resolves through its manifest main, or index.js.
    const asDirectory = resolveRelative(join(NODE_MODULES, 'tesseract.js/src/x.js'), './worker-script')
    expect(asDirectory.endsWith('index.js')).toBe(true)
  })

  it('declares every file the worker loads', () => {
    const files = new Set([...requireClosure(ENTRY).files, ...requireClosure(MAIN_ENTRY).files])
    const undeclared = [...files].filter((absolute) => {
      // A file counts as covered three ways: named outright, named as an in-package extra, or it IS
      // the entry point of a package the module checks manifest-and-entry for.
      if (declaredEntries.has(absolute)) return false
      const rel = CHAIN.map((root) => relative(root, absolute)).find((r) => !r.startsWith('..')) ?? ''
      return !declared.has(rel) && !declaredPackageFiles.has(rel)
    })
    expect(undeclared.map((f) => relative(NODE_MODULES, f))).toEqual([])
  })

  it('declares every external package the worker loads', () => {
    const packages = new Set([
      ...requireClosure(ENTRY).packages,
      ...requireClosure(MAIN_ENTRY).packages,
    ])
    const undeclared = [...packages]
      .filter((pkg) => !pkg.startsWith(RUNTIME_CHOSEN_PREFIX))
      .filter((pkg) => {
        // Round 4, finding 1: this used to accept `<pkg>/package.json` as proof, which is what MADE
        // the manifest-only check look correct — the test enforced the weaker form it should have
        // caught. A package now counts as declared only if the module lists it in
        // WORKER_RUNTIME_PACKAGES (manifest AND entry are both checked at runtime) or names an
        // explicit file for it.
        const name = pkg.split('/')[0]
        return !declaredPackages.has(name) && !declared.has(`${pkg}.js`) && !declared.has(pkg)
      })
    expect(undeclared).toEqual([])
  })

  it('declares the runtime-chosen core package', () => {
    const { packages } = requireClosure(ENTRY)
    expect([...packages].some((pkg) => pkg.startsWith(RUNTIME_CHOSEN_PREFIX))).toBe(true)
    expect(declaredPackages.has('tesseract.js-core')).toBe(true)
  })

  /**
   * Round 4, finding 1 — a manifest is not an entry point. `wasm-feature-detect` really enters at
   * `./dist/cjs/index.cjs`, the kind of nested path per-file tracing drops, so a check that stopped
   * at `package.json` would pass a deployment that still cannot spawn the worker.
   */
  it('every declared package resolves BOTH its manifest and the entry it names', () => {
    for (const name of declaredPackages) {
      const root = CHAIN.find((dir) => existsSync(join(dir, name, 'package.json')))
      expect(root, `${name} is not installed anywhere in the chain`).toBeTruthy()
      const manifest = JSON.parse(readFileSync(join(root!, name, 'package.json'), 'utf8'))
      const entry = join(root!, name, typeof manifest.main === 'string' ? manifest.main : 'index.js')
      expect(existsSync(entry), `${name} entry ${entry} is missing`).toBe(true)
    }
  })

  it('declares nothing that is not actually installed', () => {
    const phantom = [...declared].filter((file) => !installedSomewhere(file))
    expect(declaredPackages.size).toBeGreaterThan(0)
    for (const file of declaredPackageFiles) {
      expect(installedSomewhere(file), `${file} is declared but not installed`).toBe(true)
    }
    expect(phantom).toEqual([])
  })
})

/**
 * ENG-712 — the core variant the thread will `require`, pinned against the INSTALLED package.
 *
 * Production 2026-09-16 22:06 UTC: `Cannot find module 'tesseract.js-core/tesseract-core-relaxedsimd'`.
 * tesseract.js 7.0.0's worker script calls `getCore(lstmOnly, …)` with a BOOLEAN and the Node
 * `getCore.js` compares it to the OEM numbers, so on Node it always loads a NON-lstm core — and
 * `next.config.js` ships exactly those three `.js` + `.wasm` pairs, because all six are 43 MB and
 * put the Workflow step function over Vercel's 250 MB limit. This test reads both files as they
 * are installed and checked in, so a tesseract upgrade that fixes the quirk (or a config edit that
 * trims the wrong trio) reds here rather than as a MODULE_NOT_FOUND inside the thread.
 */
describe('the shipped tesseract cores are the ones the Node worker actually loads (ENG-712)', () => {
  const getCore = readFileSync(join(NODE_MODULES, 'tesseract.js/src/worker-script/node/getCore.js'), 'utf8')
  const workerScript = readFileSync(join(NODE_MODULES, 'tesseract.js/src/worker-script/index.js'), 'utf8')
  const nextConfig = readFileSync(resolve(process.cwd(), 'next.config.js'), 'utf8')

  it('the worker still hands getCore a boolean the Node loader reads as an OEM', () => {
    expect(workerScript).toMatch(/adapter\.getCore\(lstmOnly,/)
    expect(getCore).toMatch(/\[OEM\.DEFAULT, OEM\.LSTM_ONLY\]\.includes\(oem\)/)
  })

  it('next.config.js ships the non-lstm .js + .wasm pair for both SIMD branches getCore can take on Node 24', () => {
    // The non-SIMD branch exists in getCore but Vercel's V8 never takes it; the plain core is
    // 3.5 MB the 250 MB step function cannot afford (see OCR_RUNTIME_FILES).
    expect(getCore).toContain("require('tesseract.js-core/tesseract-core')")
    for (const variant of ['tesseract-core-simd', 'tesseract-core-relaxedsimd']) {
      expect(getCore).toContain(`require('tesseract.js-core/${variant}')`)
      for (const ext of ['js', 'wasm']) {
        const file = `./node_modules/tesseract.js-core/${variant}.${ext}`
        expect(nextConfig, `${file} missing from OCR_RUNTIME_FILES`).toContain(`'${file}'`)
        expect(existsSync(join(NODE_MODULES, 'tesseract.js-core', `${variant}.${ext}`)), `${file} not installed`).toBe(true)
      }
    }
  })

  it('ships the worker source and manifest, not the browser bundle or the Node<18 fetch shim', () => {
    expect(nextConfig).toContain("'./node_modules/tesseract.js/src/**'")
    expect(nextConfig).toContain("'./node_modules/tesseract.js/package.json'")
    expect(nextConfig).not.toContain("'./node_modules/tesseract.js/**'")
    // Everything the preflight lists lives under src/ or is the manifest — nothing under dist/.
    expect(existsSync(join(NODE_MODULES, 'tesseract.js/src/worker-script/node/index.js'))).toBe(true)
  })

  it('reads the .wasm from disk in Node, so the browser-only .wasm.js twins are not shipped', () => {
    const core = readFileSync(join(NODE_MODULES, 'tesseract.js-core/tesseract-core-relaxedsimd.js'), 'utf8')
    expect(core).toContain('tesseract-core-relaxedsimd.wasm')
    expect(core).toContain('readFileSync')
    // An ENTRY ending in .wasm.js, not the prose that explains why there is none.
    expect(nextConfig).not.toMatch(/\.wasm\.js'/)
  })
})
