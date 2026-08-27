import 'server-only'

import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { createWorker, OEM, PSM, type Worker } from 'tesseract.js'
import type { CarouselOcrWorker } from '@/lib/content/eval/carousel-reference-analysis'

export interface LazyCarouselOcrSession {
  worker: CarouselOcrWorker
  terminate(): Promise<void>
}

/**
 * How long `createWorker` may take before we give up on OCR for this batch.
 *
 * Generous — the first call in a cold function downloads and initialises the tesseract runtime.
 * This is a hang bound, not a performance budget: anything past it is a worker that will never
 * answer, and the carousel behind it is worth more than the recovery pass.
 */
const OCR_STARTUP_TIMEOUT_MS = 60_000

/** How far up from the working directory to look for the installed package. */
const NODE_MODULES_SEARCH_DEPTH = 6

/**
 * Everything the OCR worker THREAD loads before it can answer, relative to `node_modules`.
 *
 * Not just the two files the production incident happened to be missing. `worker-script/node/
 * index.js` top-level-requires `..` (→ `worker-script/index.js`) and `./getCore`;
 * `worker-script/index.js` top-level-requires `regenerator-runtime/runtime` and `is-url`; and
 * `getCore.js` top-level-requires `wasm-feature-detect` before dynamically requiring a
 * `tesseract.js-core` variant whose name it computes from SIMD feature detection.
 *
 * Any ONE of these missing kills the thread the same uncatchable way, so checking a subset would
 * leave a future tracing change able to satisfy the preflight and still reproduce the outage.
 * The computed core variant cannot be named ahead of time; the package's presence is the closest
 * honest proxy, and it is the thing a packaging change would actually drop.
 */
const WORKER_RUNTIME_FILES = [
  'tesseract.js/src/worker-script/node/index.js',
  'tesseract.js/src/worker-script/index.js',
  'tesseract.js/src/worker-script/node/getCore.js',
  'regenerator-runtime/runtime.js',
  'is-url/package.json',
  'wasm-feature-detect/package.json',
  'tesseract.js-core/package.json',
] as const

/**
 * Why this walks the filesystem instead of asking Node to resolve a module — ENG-427.
 *
 * tesseract.js runs its OCR in a `worker_threads` Worker reached by two runtime-only paths that no
 * bundler can trace: `worker/node/defaultOptions.js` builds `workerPath` from `__dirname`, and the
 * worker script then does a bare `require('..')`. `serverExternalPackages` keeps the package out of
 * the webpack bundle but does not decide which of its FILES ship in a lambda, so production got the
 * spawn target without the module it loads: `Error: Cannot find module '..'`, requireStack
 * `/var/task/node_modules/tesseract.js/src/worker-script/node/index.js`.
 *
 * ── Why that was catastrophic rather than merely degraded ──
 * `createWorker.js:47` sets `worker.onerror = workerError`. That is the BROWSER Worker API. Node's
 * `worker_threads.Worker` is an EventEmitter and reports failures through `on('error')` — verified
 * directly against Node: a Worker pointed at a missing file fires `on('error')` with
 * MODULE_NOT_FOUND and never touches `onerror`. The library's readiness promise therefore NEVER
 * SETTLES when the worker fails to start, and an `'error'` event with no listener is an uncaught
 * exception besides. The function died at Vercel's 300s ceiling with no response, the Workflow
 * engine retried the step ~4x (~20 min per tool call), and the turn died on its 30-minute budget.
 *
 * ── Why plain paths, and not `createRequire` ──
 * The first version of this guard used `createRequire(import.meta.url).resolve('tesseract.js')`.
 * Turbopack compiled that whole expression down to its own numeric module id — the built chunk
 * reads `dirname(652552)`, which throws a TypeError that this function's own catch swallowed. The
 * preflight could never return ok, in ANY environment: dead code that reported a reason pointing
 * nowhere near the truth. It passed its unit tests because Vitest runs the source unbundled.
 *
 * So the base is `process.cwd()` (the lambda root, `/var/task`) walked upward for a `node_modules`
 * that actually holds the package, and every check is `existsSync` on a string built with `join`.
 * Nothing here is a module specifier, so there is nothing for a bundler to rewrite.
 * `carousel-ocr-worker.bundler-safety.test.ts` pins that property — the unit tests below cannot,
 * because the thing that broke only happens at build time.
 *
 * ── The guard ──
 * Check the files BEFORE spawning. A missing runtime then costs a few `existsSync` calls and a
 * clean rejection the analyser already handles, instead of a thread we cannot attach an error
 * listener to. Prefer this over a timeout alone: a timeout cannot save an invocation that a
 * crashing worker thread takes down with it.
 *
 * Gemini is the PRIMARY analyser and this OCR pass is recovery only, so "no OCR" is a real,
 * shippable state — but never a silent one: the reason is logged once per process.
 *
 * ── OCR is currently OFF in production, deliberately ──
 * This guard stops the outage; it does not make OCR work. Turning it on means shipping every file
 * listed above into each lambda that can reach a carousel — including `tesseract.js-core` at 43 MB,
 * required by a name computed at runtime, which is another hop no tracing can follow. An
 * `outputFileTracingIncludes` attempt was measured and dropped: ~45 MB per route group for a
 * fallback that has never once run on Vercel, unverifiable short of deploying. That is a costed
 * decision to make on its own evidence, not a rider on an incident fix.
 */
function resolveWorkerRuntime(): { ok: true } | { ok: false; reason: string } {
  let dir = process.cwd()
  for (let depth = 0; depth < NODE_MODULES_SEARCH_DEPTH; depth += 1) {
    const nodeModules = join(dir, 'node_modules')
    if (existsSync(join(nodeModules, 'tesseract.js'))) {
      const missing = WORKER_RUNTIME_FILES.filter((file) => !existsSync(join(nodeModules, file)))
      return missing.length === 0
        ? { ok: true }
        : {
            ok: false,
            reason: `tesseract worker runtime incomplete in this deployment; missing: ${missing.join(', ')}`,
          }
    }
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return {
    ok: false,
    reason: `tesseract.js is not installed under any node_modules above ${process.cwd()}`,
  }
}

let loggedUnavailable = false

/**
 * A scan batch shares one lazy Tesseract worker. Gemini remains the primary analyser; the OCR
 * runtime is downloaded/initialised only when a slide is missing usable text geometry. Calls are
 * serialised because one Tesseract worker cannot safely recognise two images concurrently.
 */
export function createLazyCarouselOcrSession(): LazyCarouselOcrSession {
  /** The TIMEOUT-WRAPPED promise callers await. Rejects when startup is abandoned. */
  let instance: Promise<Worker> | null = null
  /**
   * The RAW `createWorker` promise, kept separately so cleanup can still terminate a worker that
   * arrived after we stopped waiting for it. Without this a slow-but-successful startup leaves a
   * live `worker_threads` thread with nothing holding a reference — an active handle that keeps the
   * event loop alive, which is the same shape as the hang this file exists to remove.
   */
  let rawWorker: Promise<Worker> | null = null
  let queue: Promise<void> = Promise.resolve()

  const getWorker = () => {
    // Re-checked per session rather than cached at module load: a status computed once at import
    // would be a value nothing could correct, and this answers a question about the filesystem.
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
      rawWorker = createWorker('eng', OEM.LSTM_ONLY, {
        cachePath: join(tmpdir(), 'a47-tesseract-cache'),
      }).then(async (created) => {
        await created.setParameters({ tessedit_pageseg_mode: PSM.AUTO })
        return created
      })
      instance = withStartupTimeout(rawWorker)
    }
    return instance
  }

  const worker: CarouselOcrWorker = {
    recognize(image, options, output) {
      const task = queue.then(async () => {
        const created = await getWorker()
        const result = await created.recognize(image, options, output)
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
      // Terminate the RAW promise, not the timeout wrapper. `rawWorker` is null when the runtime
      // was unavailable, and rejected when startup genuinely failed; both are swallowed, because
      // cleanup must not raise a second failure out of a path that already degraded once.
      if (!rawWorker) return
      await rawWorker.then((created) => created.terminate()).catch(() => undefined)
    },
  }
}

function withStartupTimeout(worker: Promise<Worker>): Promise<Worker> {
  return new Promise<Worker>((resolve, reject) => {
    // NOT `unref`'d. The timer is cleared on both settle paths, so it is only ever pending in the
    // rescue case — and an unref'd timer will not hold the process open long enough to fire, which
    // would end the invocation with no response instead of the rejection this exists to produce.
    const timer = setTimeout(
      () => reject(new Error(`tesseract worker did not start within ${OCR_STARTUP_TIMEOUT_MS}ms`)),
      OCR_STARTUP_TIMEOUT_MS,
    )
    worker.then(
      (value) => { clearTimeout(timer); resolve(value) },
      (error) => { clearTimeout(timer); reject(error) },
    )
  })
}
