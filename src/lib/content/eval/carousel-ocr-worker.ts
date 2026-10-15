import 'server-only'

import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import type { Worker } from 'tesseract.js'
import type { CarouselOcrWorker } from '@/lib/content/eval/carousel-reference-analysis'

export interface LazyCarouselOcrSession {
  worker: CarouselOcrWorker
  /**
   * ENG-712 — start the worker now so its startup (the wasm compile and, on a cold container, the
   * ~15 MB `eng.traineddata` download) overlaps the image generation the caller is about to wait
   * on anyway, instead of landing inside the first slide's OCR call. Never throws and never waits:
   * a startup failure is latched exactly as it would be from `recognize`, and the first real call
   * reports it.
   */
  warmUp(): void
  terminate(): Promise<void>
}

/**
 * Every await in this file is bounded, and that is the whole design — ENG-427.
 *
 * The failure being defended against is not an error, it is SILENCE. tesseract's `createWorker.js:47`
 * sets `worker.onerror`, the BROWSER Worker API; Node's `worker_threads.Worker` reports failures
 * through `on('error')` (verified against Node directly: a Worker pointed at a missing file fires
 * `on('error')` with MODULE_NOT_FOUND and never touches `onerror`). So a worker that dies never
 * rejects anything — every promise derived from it hangs forever. An unbounded `await` anywhere on
 * this path therefore ends the invocation at Vercel's 300s ceiling with no response, the Workflow
 * engine retries the step ~4x, and the agent turn dies on its 30-minute budget having produced
 * nothing. That is the production incident, exactly.
 *
 * There are THREE such awaits, and each needs its own bound:
 *   - startup   — `createWorker()` never settling.
 *   - recognize — belt and braces after startup. CORRECTION (round 8): an earlier version of this
 *                 comment said `getCore.js` loads the core LAZILY at first recognize. That is not
 *                 true of the installed v7 — `createWorker.js:239` chains
 *                 `loadInternal → loadLanguageInternal → initializeInternal` and only then resolves,
 *                 so SIMD detection, the core require, the wasm compile AND the ~15MB
 *                 `eng.traineddata` download all happen inside the STARTUP bound. (That chain also
 *                 ends in `.catch(() => {})`, which is a second, independent reason a failed worker
 *                 never rejects.) It follows that 60s can be tight on a cold container with a slow
 *                 CDN, and a healthy install that trips it loses OCR for the batch. Recorded on
 *                 ENG-427 rather than retuned here. (Until 2026-09-16 OCR was off in production —
 *                 the preflight below reported 14 missing runtime files on the first ENG-712
 *                 render — so nothing could hit it; `next.config.js` now ships the closure to the
 *                 carousel functions, and `ENG-712`'s `warmUp()` starts this download under the
 *                 first wave of image generation rather than inside a slide's own budget.)
 *   - terminate — the one that bit twice. Both call sites `await ocr.terminate()` from a `finally`,
 *                 so awaiting the raw worker promise there re-creates the identical hang in the exact
 *                 scenario the startup timeout exists for: give up at 60s, degrade the slide, then
 *                 block forever in cleanup. Cleanup resolves on timeout rather than rejecting,
 *                 because a tidy-up must never raise a second failure out of an already-degraded path.
 */
const OCR_STARTUP_TIMEOUT_MS = 60_000
/**
 * Deliberately well under the 120s it started at (round 4, finding 4). OCR recovery runs AFTER
 * vision, and `analyseReferenceSlide` allows two `callOpenRouterVision` attempts at 90s each — so
 * 180s of vision plus a 120s recognize is exactly the 300s `maxDuration` on the style-analysis
 * route. The function would be killed at the ceiling before the timeout could convert the hang into
 * a degrade: the precise failure shape this file exists to remove, rebuilt out of two budgets that
 * were each reasonable alone. A single slide's OCR has no business taking 45s, let alone 120.
 */
const OCR_RECOGNIZE_TIMEOUT_MS = 45_000
const OCR_TERMINATE_TIMEOUT_MS = 5_000

/**
 * There is deliberately NO session-wide OCR budget — rounds 5, 6 and 7 together.
 *
 * Round 5 added one to stop per-call bounds summing past the route ceiling. It was wrong twice
 * over. Round 6: it measured wall-clock, so the caller's own vision and image-generation work
 * between slides exhausted it and killed a HEALTHY worker. Round 7: even charging OCR time only, a
 * session is not a batch — `prepare-carousel-editable-export` creates ONE session outside its slide
 * loop, so the cap applied to a whole carousel and a long one would hit it mid-run. A healthy call
 * arriving near the limit then got a sub-second bound, rejected as `OcrTimeoutError`, and the latch
 * treated that as "the worker stopped answering" — disabling OCR for every remaining slide under
 * the log line `recognize exceeded 1200ms`, which is hang-shaped and untrue.
 *
 * It was also unnecessary. `deadReason` latches on the FIRST timeout, so a session can spend at
 * most one bound hanging: either startup times out at 60s (and the rejected `instance` fails every
 * later call instantly) or one recognize times out at 45s and condemns the session. The worst case
 * is ~60s regardless of slide count, which fits under the 300s route ceiling alongside the 180s
 * vision worst case. A cap on top of that bought nothing and cost a working feature.
 */

/** How far up from the working directory to look for a `node_modules`. */
const NODE_MODULES_SEARCH_DEPTH = 6

/**
 * The worker thread's COMPLETE top-level require closure, relative to a `node_modules` directory.
 *
 * Not a sample of it. The production incident was per-file tracing shipping SOME of
 * `src/worker-script` and not the rest, so any subset check leaves a future packaging change able
 * to satisfy this guard and reproduce the outage — the same objection that widened the first
 * version of this list from two entries.
 *
 * `carousel-ocr-worker.closure.test.ts` recomputes the closure from the INSTALLED package by
 * walking `require()` calls recursively and asserts this list covers it, so a tesseract upgrade
 * that adds a require reds rather than silently reopening the hole. Node builtins (`fs`, `util`,
 * `zlib`, `worker_threads`) are excluded there and here. `node-fetch` is excluded too: the worker
 * reads `global.fetch || require('node-fetch')`, which short-circuits on Node 18+.
 *
 * `tesseract.js-core` is present as its package manifest only. The worker picks one of six variant
 * files by name, computed at runtime from SIMD feature detection, so no single variant can be
 * required ahead of time — which is precisely why `recognize` needs its own timeout above.
 */
const WORKER_RUNTIME_FILES = [
  'tesseract.js/package.json',
  // Round 7, finding 4 — the MAIN-THREAD closure, which `import('tesseract.js')` needs before any
  // worker is spawned. It was unguarded: the list carried `package.json` and `src/index.js` and
  // nothing they load. Same tracing failure class as ENG-427, and although the resulting rejection
  // IS handled (so it degrades rather than hangs), it degrades with a raw MODULE_NOT_FOUND and no
  // `[carousel-ocr] OCR recovery disabled` line — defeating the diagnosability this guard is for.
  // The closure test walks from this entry as well as the worker's now.
  'tesseract.js/src/index.js',
  'tesseract.js/src/Tesseract.js',
  'tesseract.js/src/createJob.js',
  'tesseract.js/src/createScheduler.js',
  'tesseract.js/src/createWorker.js',
  'tesseract.js/src/constants/defaultOptions.js',
  'tesseract.js/src/constants/languages.js',
  'tesseract.js/src/utils/getId.js',
  'tesseract.js/src/utils/resolvePaths.js',
  'tesseract.js/src/worker/node/index.js',
  'tesseract.js/src/worker/node/defaultOptions.js',
  'tesseract.js/src/worker/node/loadImage.js',
  'tesseract.js/src/worker/node/onMessage.js',
  'tesseract.js/src/worker/node/send.js',
  'tesseract.js/src/worker/node/spawnWorker.js',
  'tesseract.js/src/worker/node/terminateWorker.js',
  'tesseract.js/src/constants/OEM.js',
  'tesseract.js/src/constants/PSM.js',
  'tesseract.js/src/constants/imageType.js',
  'tesseract.js/src/utils/getEnvironment.js',
  'tesseract.js/src/utils/log.js',
  'tesseract.js/src/worker-script/index.js',
  'tesseract.js/src/worker-script/constants/defaultOutput.js',
  'tesseract.js/src/worker-script/node/index.js',
  'tesseract.js/src/worker-script/node/cache.js',
  'tesseract.js/src/worker-script/node/getCore.js',
  'tesseract.js/src/worker-script/node/gunzip.js',
  'tesseract.js/src/worker-script/utils/arrayBufferToBase64.js',
  'tesseract.js/src/worker-script/utils/dump.js',
  'tesseract.js/src/worker-script/utils/setImage.js',
] as const

/**
 * External packages the worker thread top-level-requires, checked MANIFEST AND ENTRY POINT.
 *
 * Round 4, finding 1: checking only `<pkg>/package.json` was not the guarantee the list claimed.
 * `wasm-feature-detect`'s real entry is `./dist/cjs/index.cjs` — a nested path that per-file
 * tracing is exactly the sort of thing to drop — so a deployment could ship every manifest, satisfy
 * the preflight, spawn the thread, and reproduce ENG-427 unchanged. All three are reached before
 * `dispatchHandlers` exists (`is-url` at `worker-script/index.js`, `bmp-js` through
 * `utils/setImage.js`, `wasm-feature-detect` through `node/getCore.js`), so a throw there is the
 * uncatchable `'error'`-with-no-listener case rather than a reported rejection.
 *
 * The entry is READ from each manifest rather than hardcoded, so a version bump that moves `main`
 * is followed rather than silently mis-checked.
 *
 * `tesseract.js-core` is here for its manifest only by necessity: the worker picks one of six
 * variant files by a name computed at runtime from SIMD detection. That one IS catchable —
 * `dispatchHandlers` is installed by then — so `recognize`'s timeout is its backstop.
 */
const WORKER_RUNTIME_PACKAGES = [
  'bmp-js',
  'is-url',
  'wasm-feature-detect',
  'tesseract.js-core',
  // Round 5, finding 2. This lived in WORKER_RUNTIME_FILES, which resolves against the tesseract
  // owner root ALONE — but it is an ordinary hoistable external like the rest. If a second consumer
  // ever pinned a different version and npm nested tesseract's copy, the preflight would report it
  // missing forever: a permanent false negative with a misleading reason, which is the exact
  // failure `nodeModulesChain()` exists to prevent. Its `main` is `runtime.js`, so it needs no
  // special case here.
  'regenerator-runtime',
] as const

/**
 * External files BELOW a package entry point — round 5, finding 1.
 *
 * `bmp-js/index.js` top-level-requires `./lib/encoder` and `./lib/decoder`, and is itself reached
 * at worker boot through `worker-script/utils/setImage.js`. Checking the manifest and entry alone
 * let a trace that shipped `index.js` but dropped `lib/` satisfy the guard, spawn the thread, and
 * die with the same uncatchable MODULE_NOT_FOUND as ENG-427 — the fourth time this list has been a
 * subset claiming to be a closure.
 *
 * These resolve against the whole chain, like the packages they belong to. The closure test now
 * walks ACROSS package boundaries so this list is derived from the installed tree rather than
 * guessed again.
 */
const WORKER_RUNTIME_PACKAGE_FILES = [
  'bmp-js/lib/encoder.js',
  'bmp-js/lib/decoder.js',
] as const

/**
 * Why this walks the filesystem instead of asking Node to resolve a module.
 *
 * tesseract.js reaches its OCR worker through two runtime-only paths no bundler can trace:
 * `worker/node/defaultOptions.js` builds `workerPath` from `__dirname`, and the worker script then
 * does a bare `require('..')`. `serverExternalPackages` keeps the package out of the webpack bundle
 * but does not decide which of its FILES ship in a lambda, so production got the spawn target
 * without the module it loads: `Error: Cannot find module '..'`.
 *
 * The first version of this guard used `createRequire(import.meta.url).resolve('tesseract.js')`.
 * Turbopack compiled that whole expression down to its own numeric module id — the built chunk read
 * `dirname(652552)`, `path.dirname` on a NUMBER, which throws a TypeError the function's own catch
 * swallowed. It could never return ok, in any environment, and reported a reason pointing nowhere
 * near the truth. Its unit tests passed and could not have failed: Vitest runs the source unbundled.
 * `carousel-ocr-worker.bundler-safety.test.ts` now pins that property on the source.
 *
 * Use filesystem paths rather than module resolution so the bundler cannot replace them with IDs.
 * These are runtime probes; next.config.js explicitly includes the worker closure. Ignore their
 * dynamic paths during tracing to avoid packaging unrelated files from the entire repository.
 */
function nodeModulesChain(): string[] {
  const chain: string[] = []
  let dir = process.cwd()
  for (let depth = 0; depth < NODE_MODULES_SEARCH_DEPTH; depth += 1) {
    const candidate = join(/* turbopackIgnore: true */ dir, 'node_modules')
    if (existsSync(/* turbopackIgnore: true */ candidate)) chain.push(candidate)
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  // A version conflict nests a dependency under the package that needs it, and a monorepo hoists it
  // to a parent root; searching both keeps a WORKING runtime from being declared incomplete.
  //
  // Round 4, finding 5: this comment used to claim pnpm support the code does not have. Under pnpm
  // `node_modules/tesseract.js` is a SYMLINK into `.pnpm/…`, and the package's private dependencies
  // are siblings of that real directory rather than children of it — so `tesseract.js/node_modules`
  // does not exist and the externals resolve nowhere in this chain. That failure is a permanent
  // false "incomplete", i.e. OCR silently off forever, which is the exact false negative this
  // search exists to avoid. Latent today (npm + package-lock); a move to pnpm must revisit this
  // function rather than assume it still holds.
  const tesseractOwn = chain
    .map((nodeModules) => join(/* turbopackIgnore: true */ nodeModules, 'tesseract.js', 'node_modules'))
    .filter((nested) => existsSync(/* turbopackIgnore: true */ nested))
  return [...tesseractOwn, ...chain]
}

/**
 * A package's manifest AND the entry it declares — round 4, finding 1.
 *
 * Checking `<pkg>/package.json` alone was not the guarantee the list claimed. `wasm-feature-detect`
 * really enters at `./dist/cjs/index.cjs`, a nested path that per-file tracing is precisely the sort
 * of thing to drop, so a deployment could ship every manifest, satisfy the preflight, spawn the
 * thread, and reproduce ENG-427 unchanged. All three externals are reached before `dispatchHandlers`
 * exists, so a throw there is the uncatchable `'error'`-with-no-listener case.
 *
 * The entry is READ from the manifest rather than hardcoded, so a version bump that moves `main` is
 * followed instead of silently mis-checked.
 */
/**
 * The CommonJS entry a manifest declares, preferring `exports` over `main`.
 *
 * Round 5, finding 3: reading `main` alone was a guarantee with a shelf life. A modern major that
 * drops `main` for an `exports`-only manifest would fall through to the `index.js` default, which
 * does not exist, and the preflight would report a healthy install as broken and disable OCR
 * permanently — the same false negative in a new place. `wasm-feature-detect` already ships both.
 */
function declaredEntry(manifest: Record<string, unknown>): string | null {
  const exported = manifest.exports
  // The `?? exported` fallback matters: a manifest may put its conditions at the TOP level with no
  // "." key (`exports: { require: "./dist/x.cjs" }`). Reading only `['.']` fell through to the
  // `index.js` default, reported `entry missing`, and disabled OCR permanently on a healthy
  // install — while the closure test's own resolver, which already had this fallback, stayed green.
  // Round 7, finding 3: the two resolvers must not disagree about what an entry point is.
  const root = typeof exported === 'string'
    ? exported
    : (exported as Record<string, unknown> | undefined)?.['.']
      ?? (exported as Record<string, unknown> | undefined)
  const condition = typeof root === 'string'
    ? root
    : (root as Record<string, unknown> | undefined)?.require ?? (root as Record<string, unknown> | undefined)?.default
  const resolved = typeof condition === 'string'
    ? condition
    : (condition as Record<string, unknown> | undefined)?.default
  if (typeof resolved === 'string' && resolved.trim()) return resolved
  const main = manifest.main
  return typeof main === 'string' && main.trim() ? main : null
}

function packageEntryPoints(nodeModules: string, name: string): string[] | null {
  const manifest = join(/* turbopackIgnore: true */ nodeModules, name, 'package.json')
  if (!existsSync(/* turbopackIgnore: true */ manifest)) return null
  let main = 'index.js'
  try {
    const declared = declaredEntry(JSON.parse(readFileSync(/* turbopackIgnore: true */ manifest, 'utf8')))
    if (declared) main = declared
  } catch {
    // Round 8, finding 3 — a corrupt manifest is MISSING, not a default.
    //
    // The previous comment justified falling through by claiming the default entry "will not exist
    // either". That is false for three of the five declared packages: `bmp-js/index.js`,
    // `is-url/index.js` and `tesseract.js-core/index.js` all exist. So a truncated `package.json` —
    // exactly the partial artefact per-file tracing produces — resolved to `[manifest, index.js]`,
    // both present, the preflight returned ok, the thread spawned, and the worker's own `require`
    // died on the corrupt manifest: the uncatchable ENG-427 shape this guard exists to prevent.
    return null
  }
  /**
   * Round 6, finding 2 — resolve the entry the way Node does, not verbatim.
   *
   * `main` need not name a file that exists as written: Node applies extension resolution
   * (`"lib/index"` → `lib/index.js`) and directory-index resolution. Checking `existsSync(main)`
   * alone would report a healthy install as broken the moment any of these packages moved to an
   * extensionless `main`, and disable OCR permanently with a reason pointing at the wrong thing —
   * the same false-negative class `declaredEntry` above exists to prevent. The closure test's own
   * resolver already did this; production disagreed with it until now.
   */
  const declared = join(/* turbopackIgnore: true */ nodeModules, name, main)
  // Only an EXTENSIONLESS main gets the fallbacks. A main that already names a file is checked as
  // written — inventing `index.js.js` for it would let a genuinely missing entry look present.
  const candidates = /\.[cm]?js$|\.json$/.test(declared)
    ? [declared]
    : [declared, `${declared}.js`, `${declared}.json`, `${declared}.cjs`, `${declared}.mjs`, join(/* turbopackIgnore: true */ declared, 'index.js')]
  const entry = candidates.find((candidate) => existsSync(/* turbopackIgnore: true */ candidate))
  return [manifest, entry ?? declared]
}

/**
 * The longest a preflight reason may be — ENG-427 hotfix, prod 2026-08-28.
 *
 * This string is carried into `vision.warnings` as `ocr_recovery_failed:<reason>`, and
 * `carousel-style-profile.ts:407` types that array as `z.string().max(120)`. The first version
 * enumerated every missing runtime file, several hundred characters, so Zod rejected the entire
 * `referenceSequence` and the carousel FAILED — a diagnostic that killed the thing it was
 * explaining. Two production runs died that way before it was caught.
 *
 * 100 leaves room for the 20-character `ocr_recovery_failed:` prefix. The consumer truncates as
 * well; both, because a producer that relies on someone else's clamp is one refactor from breaking
 * again, and this one has already broken once.
 */
const MAX_REASON_CHARS = 100

/**
 * EVERY reason goes through this. Applied at the returns rather than trusting each message to be
 * short: the first version of the "not installed" branch interpolated `process.cwd()`, which is 184
 * characters in a worktree — long enough to blow the cap on its own, from a branch nobody thought of
 * as verbose. A rule enforced in one place cannot be forgotten by the next message added.
 */
function capReason(reason: string): string {
  return reason.length <= MAX_REASON_CHARS ? reason : `${reason.slice(0, MAX_REASON_CHARS - 1)}…`
}

/** A reason that identifies WHICH packaging step dropped files without enumerating all of them. */
function incompleteRuntimeReason(missing: readonly string[]): string {
  return `OCR runtime incomplete (${missing.length} missing): ${missing.slice(0, 2).join(', ')}`
}

function resolveWorkerRuntime(): { ok: true } | { ok: false; reason: string; detail: string } {
  const chain = nodeModulesChain()
  if (chain.length === 0) {
    const full = 'no node_modules directory above the working directory'
    return { ok: false, reason: capReason(full), detail: full }
  }
  /**
   * Round 4, finding 2 — the package's own files must all come from ONE root.
   *
   * Testing each file against `chain.some(...)` independently let a half-installed tree pass: a
   * manifest resolving under `/var/task/node_modules` while `src/worker-script/…` existed only
   * under a different root satisfied the guard, though Node resolves a package from a single root
   * and would fail. External packages keep the whole chain, because Node genuinely does find those
   * wherever they are hoisted or nested.
   */
  const owner = chain.find((root) => existsSync(/* turbopackIgnore: true */ join(/* turbopackIgnore: true */ root, 'tesseract.js', 'package.json')))
  if (!owner) {
    const full = 'tesseract.js is not installed in any node_modules on the search path'
    return { ok: false, reason: capReason(full), detail: full }
  }

  const missing: string[] = []
  for (const file of WORKER_RUNTIME_FILES) {
    if (!existsSync(/* turbopackIgnore: true */ join(/* turbopackIgnore: true */ owner, file))) missing.push(file)
  }
  /**
   * Round 6, finding 3 — an external package's extra files must come from the root that satisfied
   * ITS entry, not from anywhere in the chain.
   *
   * Checking `bmp-js/lib/encoder.js` against `chain.some(...)` independently of where `bmp-js`
   * itself resolved re-opened, for externals, exactly the half-installed-tree hole round 4 closed
   * for tesseract: manifest and entry under `/var/task/node_modules`, `lib/` only under a nested
   * root, guard satisfied, thread spawned, `require('./lib/encoder')` dead with the same
   * uncatchable MODULE_NOT_FOUND.
   */
  const rootFor = new Map<string, string>()
  for (const name of WORKER_RUNTIME_PACKAGES) {
    const root = chain.find((candidate) => packageEntryPoints(candidate, name))
    if (!root) { missing.push(`${name}/package.json`); continue }
    rootFor.set(name, root)
    const absent = (packageEntryPoints(root, name) ?? []).filter((file) => !existsSync(/* turbopackIgnore: true */ file))
    // Basenames, not absolute paths. The reason string this feeds is capped at 100 chars (it is
    // carried into a 120-char warning field), and `/var/task/node_modules/...` prefixes would eat
    // the budget without saying anything the package name does not already say.
    if (absent.length > 0) {
      missing.push(`${name} (entry missing: ${absent.map((f) => f.split('/').pop()).join(', ')})`)
    }
  }
  for (const file of WORKER_RUNTIME_PACKAGE_FILES) {
    const owningRoot = rootFor.get(file.split('/')[0])
    if (!owningRoot || !existsSync(/* turbopackIgnore: true */ join(/* turbopackIgnore: true */ owningRoot, file))) missing.push(file)
  }

  return missing.length === 0
    ? { ok: true }
    : {
        ok: false,
        reason: capReason(incompleteRuntimeReason(missing)),
        // The FULL list, for the log. Capping before logging threw away the names that made the
        // original ENG-427 diagnosis possible: `console.warn` has no 120-char budget, and a future
        // trace dropping 20 files would otherwise record two of them and lose the other eighteen
        // from every sink. The cap exists for the warning FIELD, not for the operator.
        detail: `OCR runtime incomplete (${missing.length} missing): ${missing.join(', ')}`,
      }
}

/**
 * Marks a rejection as "the worker stopped answering", as distinct from an ordinary recognition
 * error. Only the former means the THREAD is gone and the session must stop using it.
 */
class OcrTimeoutError extends Error {}

/** Rejects when `work` outruns `ms`. Used where a hang must become a handled failure. */
function withTimeout<T>(work: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    // NOT `unref`'d. The timer is cleared on both settle paths, so it is only ever pending in the
    // rescue case — exactly when an unref'd timer would fail to hold the process open long enough
    // to fire, ending the invocation with no response instead of the rejection this produces.
    const timer = setTimeout(() => reject(new OcrTimeoutError(`${label} exceeded ${ms}ms`)), ms)
    work.then(
      (value) => { clearTimeout(timer); resolve(value) },
      (error) => { clearTimeout(timer); reject(error) },
    )
  })
}

/**
 * A scan batch shares one lazy Tesseract worker. Gemini remains the primary analyser; the OCR
 * runtime is loaded only when a slide is missing usable text geometry. Calls are serialised because
 * one Tesseract worker cannot safely recognise two images concurrently.
 */
export function createLazyCarouselOcrSession(): LazyCarouselOcrSession {
  /** The TIMEOUT-WRAPPED promise callers await. */
  let instance: Promise<Worker> | null = null
  /**
   * The RAW promise, kept so cleanup can still terminate a worker that arrived after we stopped
   * waiting for it — otherwise a slow-but-successful startup leaves a live `worker_threads` handle
   * keeping the event loop alive with nothing referencing it.
   */
  let rawWorker: Promise<Worker> | null = null
  let queue: Promise<void> = Promise.resolve()
  /**
   * Set once the worker has stopped answering; every later call then fails instantly.
   *
   * Review round 3, finding 1. A STARTUP failure latched on its own — `instance` keeps the rejected
   * wrapper, so later calls reject immediately — but a RECOGNIZE timeout latched nothing: `instance`
   * still held a resolved worker, so slide 2 called `recognize` on the same dead thread and burned
   * another 120s, slide 3 another 120s. `prepare-carousel-editable-export` runs two
   * `analyseReferenceSlide` calls per slide inside ONE 'use step', and the style-analysis route caps
   * at `maxDuration = 300`, so three hung calls is 360s: past the ceiling, no response, Workflow
   * retries the step. ENG-427 exactly, reached from the other end.
   *
   * It also restores the serialisation this file promises. `queue` advances when the timeout
   * WRAPPER settles, not when the underlying `recognize` does, so without a latch the next call
   * begins on a worker that is still busy — two in flight on a worker that cannot do two.
   */
  let deadReason: string | null = null
  /**
   * Round 3, finding 5. This latch used to be MODULE-scoped, so the first carousel in a warm
   * container logged and every later degraded run in that container was silent — a packaging
   * regression then looks like "OCR simply isn't in the logs". Per session: one line per batch,
   * which is bounded but still visible on every run that degrades.
   */
  let loggedUnavailable = false

  const getWorker = () => {
    // Re-checked on EVERY call rather than cached at module load: a status computed once at import
    // would be a value nothing could correct, and this answers a question about the filesystem.
    // (Round 3, finding 5: this comment used to say "per session", which was simply not true.)
    const runtime = resolveWorkerRuntime()
    if (!runtime.ok) {
      if (!loggedUnavailable) {
        loggedUnavailable = true
        console.warn('[carousel-ocr] OCR recovery disabled —', runtime.detail)
      }
      // Rejected, never thrown synchronously: every caller awaits this, and the analyser's own
      // catch turns a rejection into "no OCR components" without failing the slide.
      return Promise.reject(new Error(runtime.reason))
    }
    if (!instance) {
      // Imported HERE, dynamically, and only after the preflight passes. A static import would run
      // at module load — and `prepare-carousel-editable-export.ts` imports this file statically, so
      // a lambda missing the package entry would take that whole module down with a MODULE_NOT_FOUND
      // 500 before the guard could produce its degrade. It would also make the "not installed at
      // all" branch above unreachable, guarding a case that could never arrive.
      rawWorker = import('tesseract.js').then(async ({ createWorker, OEM, PSM }) => {
        const created = await createWorker('eng', OEM.LSTM_ONLY, {
          cachePath: join(tmpdir(), 'a47-tesseract-cache'),
        })
        await created.setParameters({ tessedit_pageseg_mode: PSM.AUTO })
        return created
      })
      instance = withTimeout(rawWorker, OCR_STARTUP_TIMEOUT_MS, 'tesseract worker startup')
    }
    return instance
  }

  const worker: CarouselOcrWorker = {
    recognize(image, options, output) {
      const task = queue.then(async () => {
        if (deadReason) throw new Error(deadReason)
        const created = await getWorker()
        let result
        try {
          result = await withTimeout(
            created.recognize(image, options, output),
            OCR_RECOGNIZE_TIMEOUT_MS,
            'tesseract recognize',
          )
        } catch (error) {
          // Only a TIMEOUT condemns the session. An ordinary recognition error is the worker
          // answering — badly, but answering — and the next slide deserves its turn.
          if (error instanceof OcrTimeoutError) {
            deadReason = `OCR disabled for the rest of this batch: ${error.message}`
            const abandoned = rawWorker
            rawWorker = null
            instance = null
            // Fire-and-forget: this is the promise that may never settle, so awaiting it here
            // would put the hang straight back on the work path.
            void abandoned?.then((worker) => worker.terminate()).catch(() => undefined)
          }
          throw error
        }
        return {
          data: {
            blocks: result.data.blocks?.map((block) => ({
              confidence: block.confidence,
              paragraphs: block.paragraphs.map((paragraph) => ({
                confidence: paragraph.confidence,
                text: paragraph.text,
                bbox: paragraph.bbox,
                lines: paragraph.lines.map((line) => ({
                  text: line.text,
                  // ENG-712 — the post-render text gate measures WORDS, not paragraphs: one word
                  // at the edge is what it exists to catch, and a paragraph box would hide it.
                  words: (line.words ?? []).map((word) => ({
                    text: word.text,
                    confidence: word.confidence,
                    bbox: word.bbox,
                  })),
                })),
              })),
            })) ?? null,
          },
        }
      })
      queue = task.then(() => undefined, () => undefined)
      return task
    },
  }

  return {
    worker,
    warmUp() {
      if (deadReason) return
      // The rejection is observed here so an unavailable runtime cannot surface as an unhandled
      // rejection; `instance` keeps it, and the first `recognize` rejects with the same reason.
      void getWorker().catch(() => undefined)
    },
    async terminate() {
      await queue
      // Round 8, finding 7. A `recognize()` after `terminate()` used to pass the dead check, re-run
      // the preflight, and spawn a BRAND-NEW worker that nothing would ever shut down — a leaked
      // handle and a fresh 60s wait, out of a session the caller believes it closed. Latent (both
      // call sites fully await before their `finally`), but a foot-gun in a file whose whole thesis
      // is that no path outlives its bound.
      deadReason ??= 'OCR session was terminated'
      const pending = rawWorker
      rawWorker = null
      instance = null
      if (!pending) return
      // Round 6, finding 4. The terminate is attached ONCE, immediately, and the bounded wait
      // waits on that same promise. Previously `terminate()` nulled the reference and then gave the
      // raw promise 5s — so a worker arriving after the window (the startup-hang case, where the
      // wrapper already gave up at 60s) was never shut down at all, leaving a live worker_threads
      // handle. Attaching first closes it whenever it turns up, without terminating twice.
      const closing = pending.then((created) => created.terminate()).catch(() => undefined)
      // Bounded, and it RESOLVES on timeout. Both call sites await this from a `finally`; awaiting
      // the raw promise unbounded here is the hang this file exists to remove, arriving through the
      // cleanup path instead of the work path.
      await withTimeout(closing, OCR_TERMINATE_TIMEOUT_MS, 'tesseract worker terminate')
        .catch(() => undefined)
    },
  }
}
