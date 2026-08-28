import 'server-only'

import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import type { Worker } from 'tesseract.js'
import type { CarouselOcrWorker } from '@/lib/content/eval/carousel-reference-analysis'

export interface LazyCarouselOcrSession {
  worker: CarouselOcrWorker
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
 *   - recognize — `getCore.js` requires its `tesseract.js-core` variant LAZILY, by a runtime-computed
 *                 name, during the first recognize. A missing variant kills the thread AFTER startup,
 *                 so a startup-only timeout leaves the main carousel path unbounded.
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
 * A single wall-clock budget for ALL of a session's OCR work — round 5, finding 4.
 *
 * Per-call bounds do not compose. The round-4 arithmetic ("180s vision + 45s recognize fits in
 * 300s") counted one recognize and no startup, but both call sites analyse two slides per batch
 * while OCR is serialised, so the real worst case was 180s vision + 60s startup + 45s + 45s = 330s
 * — past the `maxDuration = 300` on the style-analysis route, with the function killed before any
 * timeout could convert the hang into a degrade. The `deadReason` latch does not help: it only
 * fires once a call has ALREADY timed out, so a slow-but-successful first slide followed by a
 * hanging second is unlatched and unbudgeted.
 *
 * So the session gets one budget covering startup and every recognize together, and each individual
 * await is bounded by whichever is smaller. 75s leaves ~45s of headroom under the ceiling after the
 * worst-case vision spend, and OCR is a recovery pass — if it cannot finish a batch inside that, the
 * carousel is better off without it.
 */
const OCR_SESSION_BUDGET_MS = 75_000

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
  'tesseract.js/src/index.js',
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
 * So every check is `existsSync` on a string built with `join`. Nothing here is a module specifier.
 */
function nodeModulesChain(): string[] {
  const chain: string[] = []
  let dir = process.cwd()
  for (let depth = 0; depth < NODE_MODULES_SEARCH_DEPTH; depth += 1) {
    const candidate = join(dir, 'node_modules')
    if (existsSync(candidate)) chain.push(candidate)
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
    .map((nodeModules) => join(nodeModules, 'tesseract.js', 'node_modules'))
    .filter((nested) => existsSync(nested))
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
  const root = typeof exported === 'string'
    ? exported
    : (exported as Record<string, unknown> | undefined)?.['.']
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
  const manifest = join(nodeModules, name, 'package.json')
  if (!existsSync(manifest)) return null
  let main = 'index.js'
  try {
    const declared = declaredEntry(JSON.parse(readFileSync(manifest, 'utf8')))
    if (declared) main = declared
  } catch {
    // An unreadable manifest is a broken install. Fall through to the default entry, which will not
    // exist either, and let the caller report the package as missing.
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
  const declared = join(nodeModules, name, main)
  // Only an EXTENSIONLESS main gets the fallbacks. A main that already names a file is checked as
  // written — inventing `index.js.js` for it would let a genuinely missing entry look present.
  const candidates = /\.[cm]?js$|\.json$/.test(declared)
    ? [declared]
    : [declared, `${declared}.js`, `${declared}.json`, `${declared}.cjs`, `${declared}.mjs`, join(declared, 'index.js')]
  const entry = candidates.find((candidate) => existsSync(candidate))
  return [manifest, entry ?? declared]
}

function resolveWorkerRuntime(): { ok: true } | { ok: false; reason: string } {
  const chain = nodeModulesChain()
  if (chain.length === 0) {
    return { ok: false, reason: `no node_modules directory above ${process.cwd()}` }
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
  const owner = chain.find((root) => existsSync(join(root, 'tesseract.js', 'package.json')))
  if (!owner) {
    return {
      ok: false,
      reason: `tesseract.js is not installed in any node_modules above ${process.cwd()}`,
    }
  }

  const missing: string[] = []
  for (const file of WORKER_RUNTIME_FILES) {
    if (!existsSync(join(owner, file))) missing.push(file)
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
    const absent = (packageEntryPoints(root, name) ?? []).filter((file) => !existsSync(file))
    if (absent.length > 0) missing.push(`${name} (entry missing: ${absent.join(', ')})`)
  }
  for (const file of WORKER_RUNTIME_PACKAGE_FILES) {
    const owningRoot = rootFor.get(file.split('/')[0])
    if (!owningRoot || !existsSync(join(owningRoot, file))) missing.push(file)
  }

  return missing.length === 0
    ? { ok: true }
    : {
        ok: false,
        reason: `tesseract worker runtime incomplete in this deployment; missing: ${missing.join(', ')}`,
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
   * Milliseconds this session has spent INSIDE the worker — not wall-clock since it started.
   *
   * Round 6, finding 1, and a regression round 5 introduced. The budget was a deadline stamped on
   * the first call, but a session spans a whole carousel and the caller does a great deal between
   * two OCR calls: `analyseReferenceSlide` vision (up to 2 × 90s), `createCarouselCleanPlate`
   * falling through to image generation, media-layer recovery, two `uploadDerivedImage` calls, then
   * a SECOND `analyseReferenceSlide` on the clean plate. One slide routinely exceeds 75s of that,
   * none of it OCR.
   *
   * So on a HEALTHY run the deadline passed, `boundFor` returned 0, `withTimeout(..., 0)` rejected
   * instantly, and the latch killed a worker that was answering perfectly well — logging
   * `recognize exceeded 0ms`, which would send someone hunting a hang that never happened. That is
   * strictly worse than having no budget at all, which is what `main` has.
   *
   * Charging only time spent inside the worker keeps the property round 5 wanted (a batch cannot
   * spend its way past the route ceiling through repeated calls) without billing OCR for the
   * caller's own work.
   */
  let ocrSpentMs = 0

  /** The per-call bound, clamped to whatever the session has left. */
  const boundFor = (perCall: number): number =>
    Math.min(perCall, Math.max(0, OCR_SESSION_BUDGET_MS - ocrSpentMs))

  /** Bound a worker await, and charge what it actually costs against the session budget. */
  const charged = async <T>(work: Promise<T>, perCall: number, label: string): Promise<T> => {
    const remaining = boundFor(perCall)
    if (remaining <= 0) {
      // Named for what it is. "exceeded 0ms" describes a hang; this is a spent budget.
      throw new OcrTimeoutError(
        `session OCR budget of ${OCR_SESSION_BUDGET_MS}ms is exhausted (${ocrSpentMs}ms spent)`,
      )
    }
    const startedAt = Date.now()
    try {
      return await withTimeout(work, remaining, label)
    } finally {
      ocrSpentMs += Date.now() - startedAt
    }
  }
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
        console.warn('[carousel-ocr] OCR recovery disabled —', runtime.reason)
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
      instance = charged(rawWorker, OCR_STARTUP_TIMEOUT_MS, 'tesseract worker startup')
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
          result = await charged(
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
                lines: paragraph.lines.map((line) => ({ text: line.text })),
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
    async terminate() {
      await queue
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
