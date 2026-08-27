import 'server-only'

import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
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

/**
 * Why we check the worker's files before spawning it — ENG-427, prod 2026-08-27.
 *
 * tesseract.js runs its OCR in a `worker_threads` Worker. Two runtime-only paths reach it, and
 * NEITHER is visible to a bundler's file tracing:
 *
 *   1. `worker/node/defaultOptions.js` builds `workerPath` with `path.join(__dirname, '..', '..',
 *      'worker-script', 'node', 'index.js')`.
 *   2. That worker script then does a bare `require('..')`, which resolves to
 *      `src/worker-script/index.js`.
 *
 * `serverExternalPackages` keeps the package out of the webpack bundle but does not decide which of
 * its files ship in the lambda, so production ended up with the spawn target present and the module
 * it loads missing: `Error: Cannot find module '..'`, requireStack
 * `/var/task/node_modules/tesseract.js/src/worker-script/node/index.js`.
 *
 * ── Why that was catastrophic rather than merely degraded ──
 * `createWorker.js:47` sets `worker.onerror = workerError`. That is the BROWSER Worker API. Node's
 * `worker_threads.Worker` is an EventEmitter and reports failures through `on('error')`, so the
 * assignment sets a property nothing reads — verified directly against Node: a Worker pointed at a
 * missing file fires `on('error')` with MODULE_NOT_FOUND and never touches `onerror`. The library's
 * `workerRes` promise therefore NEVER SETTLES when the worker fails to start, and an `'error'` event
 * with no listener is an uncaught exception besides.
 *
 * So a fallback text-geometry pass either hung its caller forever or killed the invocation. The
 * function died at Vercel's 300s ceiling with no response, the Workflow engine retried the step ~4x
 * (~20 minutes per tool call), the agent retried the tool, and the turn died on its 30-minute budget
 * having produced nothing. Every carousel on the workspace failed this way.
 *
 * ── The guard ──
 * Check the two files on disk BEFORE spawning. A missing worker runtime then costs one `existsSync`
 * and a clean rejection the analyser already handles, instead of a thread we cannot attach an error
 * listener to. Prefer this over a timeout alone: a timeout cannot save an invocation that a crashing
 * worker thread takes down with it. The timeout below still guards the case where the files exist
 * and the worker hangs for some other reason.
 *
 * Gemini is the PRIMARY analyser and this OCR pass is recovery only, so "no OCR" is a real, shippable
 * state — but never a silent one: the reason is logged once per process.
 *
 * ── OCR is currently OFF in production, deliberately ──
 * This guard stops the outage; it does not make OCR work. Turning it on means shipping the whole
 * runtime-resolved dependency chain into every lambda that can reach a carousel:
 * `tesseract.js` (2.1 MB) + `regenerator-runtime` + `is-url` + `wasm-feature-detect`, and then
 * `tesseract.js-core` — 43 MB, required by a NAME COMPUTED AT RUNTIME from SIMD feature detection
 * (`worker-script/node/getCore.js`), which is another hop no tracing can follow.
 *
 * A first attempt at `outputFileTracingIncludes` was measured and dropped: ~45 MB per route group,
 * for a fallback that has never once run on Vercel, and with no way to verify the tracing actually
 * resolves the computed core path short of deploying it. That is a costed decision to make on its
 * own evidence, not a rider on an incident fix. Until then this reports unavailable and the
 * analyser degrades, which is what it was already written to do.
 */
function resolveWorkerRuntime(): { ok: true } | { ok: false; reason: string } {
  try {
    // `src/index.js` — the package `main`. Everything else is derived from it rather than guessed,
    // so a package layout change surfaces here instead of in a worker thread.
    const packageEntry = createRequire(import.meta.url).resolve('tesseract.js')
    const srcDir = dirname(packageEntry)
    const spawnTarget = join(srcDir, 'worker-script', 'node', 'index.js')
    // The bare `require('..')` inside the spawn target. This is the file production was missing.
    const workerModule = join(srcDir, 'worker-script', 'index.js')
    const missing = [spawnTarget, workerModule].filter((path) => !existsSync(path))
    if (missing.length > 0) {
      return { ok: false, reason: `tesseract worker files missing from this deployment: ${missing.join(', ')}` }
    }
    return { ok: true }
  } catch (error) {
    return {
      ok: false,
      reason: `tesseract.js could not be resolved: ${error instanceof Error ? error.message : String(error)}`,
    }
  }
}

let loggedUnavailable = false

export function carouselOcrRuntimeStatus(): { ok: true } | { ok: false; reason: string } {
  return resolveWorkerRuntime()
}

function withStartupTimeout(worker: Promise<Worker>): Promise<Worker> {
  return new Promise<Worker>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`tesseract worker did not start within ${OCR_STARTUP_TIMEOUT_MS}ms`)),
      OCR_STARTUP_TIMEOUT_MS,
    )
    // `unref` so a pending timer cannot hold the function open past its own work.
    timer.unref?.()
    worker.then(
      (value) => { clearTimeout(timer); resolve(value) },
      (error) => { clearTimeout(timer); reject(error) },
    )
  })
}

/**
 * A scan batch shares one lazy Tesseract worker. Gemini remains the primary analyser; the OCR
 * runtime is downloaded/initialised only when a slide is missing usable text geometry. Calls are
 * serialised because one Tesseract worker cannot safely recognise two images concurrently.
 */
export function createLazyCarouselOcrSession(): LazyCarouselOcrSession {
  let instance: Promise<Worker> | null = null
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
    instance ??= withStartupTimeout(
      createWorker('eng', OEM.LSTM_ONLY, {
        cachePath: join(tmpdir(), 'a47-tesseract-cache'),
      }).then(async (created) => {
        await created.setParameters({ tessedit_pageseg_mode: PSM.AUTO })
        return created
      }),
    )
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
      // `instance` is null when the runtime was unavailable, and a REJECTED promise when startup
      // timed out. Awaiting it bare would turn cleanup into a second failure on the way out of a
      // path that has already degraded once.
      if (!instance) return
      await instance.then((created) => created.terminate()).catch(() => undefined)
    },
  }
}
