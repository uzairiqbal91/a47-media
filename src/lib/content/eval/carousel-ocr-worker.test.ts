import { afterEach, describe, expect, it, vi } from 'vitest'

const createWorker = vi.hoisted(() => vi.fn())
const existsSync = vi.hoisted(() => vi.fn())

// `carousel-ocr-worker` is a server-only module; the marker package has no test-time resolution.
vi.mock('server-only', () => ({}))
vi.mock('tesseract.js', () => ({
  createWorker,
  OEM: { LSTM_ONLY: 1 },
  PSM: { AUTO: '3' },
}))
/**
 * BOTH specifiers, deliberately. The module imports from `node:fs`, but after transform the
 * resolved request is the bare `fs`, so mocking only the prefixed form leaves the REAL `existsSync`
 * in place — which returns true for files that exist in a dev checkout and silently turns every
 * "runtime missing" test into a test of the healthy path. Measured while writing this file.
 */
// Hoisted with the mocks themselves: `vi.mock` is lifted above ordinary declarations, so a factory
// held in a plain `const` is still in its temporal dead zone when the mock registers.
const fsMock = vi.hoisted(() => async (orig: () => Promise<typeof import('node:fs')>) => {
  const actual = await orig()
  return { ...actual, existsSync, default: { ...actual, existsSync } }
})
vi.mock('node:fs', fsMock)
vi.mock('fs', fsMock)

import { createLazyCarouselOcrSession } from './carousel-ocr-worker'

afterEach(() => {
  vi.clearAllMocks()
  vi.useRealTimers()
})

/** A worker that resolves and answers, for the healthy path. */
function healthyWorker() {
  const terminate = vi.fn(async () => {})
  createWorker.mockResolvedValue({
    setParameters: vi.fn(async () => {}),
    recognize: vi.fn(async () => ({ data: { blocks: null } })),
    terminate,
  })
  return { terminate }
}

/**
 * ENG-427, prod 2026-08-27 — the OCR runtime was missing from the lambda and every carousel on the
 * workspace died.
 *
 * tesseract.js reaches its worker through two paths no bundler can trace (`__dirname` for the spawn
 * target, a bare `require('..')` inside it), so the deployment shipped one file and not the other.
 * The library then could not report it: `createWorker.js` assigns `worker.onerror`, the BROWSER
 * Worker API, while Node's `worker_threads.Worker` reports failures through `on('error')` — so its
 * readiness promise never settled and the caller hung until Vercel's 300s ceiling. Four retries per
 * tool call, three tool calls, and the turn died on its 30-minute budget with nothing produced.
 *
 * A recovery pass must never be able to do that, so these assert the two properties that make it
 * impossible: it does not spawn a worker it knows cannot load, and it does not wait forever on one
 * that does not answer.
 */
describe('carousel OCR worker — the runtime preflight (ENG-427)', () => {
  it('does not spawn a worker when the runtime files are missing', async () => {
    existsSync.mockReturnValue(false)
    const session = createLazyCarouselOcrSession()

    await expect(session.worker.recognize({} as never, {}, {}))
      .rejects.toThrow(/not installed under any node_modules/)
    // The load-bearing assertion. A thread whose entry does not exist fires an `'error'` event we
    // cannot attach a listener to, and an unhandled one takes the invocation down — so the fix is
    // to never start it, not to catch it afterwards.
    expect(createWorker).not.toHaveBeenCalled()
  })

  it('names what is missing, so a packaging regression is diagnosable', async () => {
    // Package directory present, worker files absent — the exact production shape.
    existsSync.mockImplementation((path: string) => String(path).endsWith('node_modules/tesseract.js'))
    const session = createLazyCarouselOcrSession()
    await expect(session.worker.recognize({} as never, {}, {}))
      .rejects.toThrow(/worker runtime incomplete.*worker-script/s)
  })

  it('reports the search itself when tesseract is not installed at all', async () => {
    existsSync.mockReturnValue(false)
    const session = createLazyCarouselOcrSession()
    await expect(session.worker.recognize({} as never, {}, {}))
      .rejects.toThrow(/not installed under any node_modules/)
  })

  /**
   * ENG-427 review finding 2. The original preflight checked only the two files production
   * happened to be missing. Each of these is a TOP-LEVEL require inside the worker thread, so any
   * one of them absent kills it the same uncatchable way — a subset check would let a future
   * tracing change satisfy the guard and reproduce the outage.
   */
  it.each([
    'tesseract.js/src/worker-script/node/index.js',
    'tesseract.js/src/worker-script/index.js',
    'tesseract.js/src/worker-script/node/getCore.js',
    'regenerator-runtime/runtime.js',
    'is-url/package.json',
    'wasm-feature-detect/package.json',
    'tesseract.js-core/package.json',
  ])('refuses to spawn when %s is the only thing missing', async (missing) => {
    existsSync.mockImplementation((path: string) => !String(path).endsWith(missing))
    const session = createLazyCarouselOcrSession()

    await expect(session.worker.recognize({} as never, {}, {})).rejects.toThrow(missing)
    expect(createWorker).not.toHaveBeenCalled()
  })

  it('spawns exactly one worker across a batch when the runtime is present', async () => {
    existsSync.mockReturnValue(true)
    healthyWorker()
    const session = createLazyCarouselOcrSession()

    await session.worker.recognize({} as never, {}, {})
    await session.worker.recognize({} as never, {}, {})
    expect(createWorker).toHaveBeenCalledTimes(1)
  })

  /**
   * The second line of defence, for a worker whose files exist but which never answers. A timeout
   * cannot save an invocation a crashing thread takes down, which is why the preflight above comes
   * first — but a hang is the failure this one converts back into a degrade.
   */
  it('gives up on a worker that never starts, instead of hanging the carousel', async () => {
    vi.useFakeTimers()
    existsSync.mockReturnValue(true)
    createWorker.mockReturnValue(new Promise(() => {}))
    const session = createLazyCarouselOcrSession()

    const pending = session.worker.recognize({} as never, {}, {})
    const assertion = expect(pending).rejects.toThrow(/did not start within/)
    await vi.advanceTimersByTimeAsync(60_001)
    await assertion
  })

  it('terminate is safe when no worker was ever created', async () => {
    existsSync.mockReturnValue(false)
    const session = createLazyCarouselOcrSession()
    await session.worker.recognize({} as never, {}, {}).catch(() => undefined)
    await expect(session.terminate()).resolves.toBeUndefined()
  })

  /**
   * Cleanup must not raise a SECOND failure out of a path that already degraded once. The previous
   * implementation awaited the worker promise bare, so a rejected startup made `terminate()` throw
   * from inside the `finally` that was supposed to be tidying up after it.
   */
  it('terminate is safe when worker startup rejected', async () => {
    existsSync.mockReturnValue(true)
    createWorker.mockRejectedValue(new Error('boom'))
    const session = createLazyCarouselOcrSession()

    await session.worker.recognize({} as never, {}, {}).catch(() => undefined)
    await expect(session.terminate()).resolves.toBeUndefined()
  })

  /**
   * ENG-427 review finding 3. `instance` holds the TIMEOUT WRAPPER; the underlying `createWorker`
   * promise keeps running after we stop waiting. If it later resolves and nothing terminates it,
   * that `worker_threads` thread is a live handle keeping the event loop alive with no reference
   * to it — the same shape as the hang this file exists to remove. Cleanup must reach the RAW
   * promise, not the wrapper it gave up on.
   */
  it('terminates a worker that arrived after startup was abandoned', async () => {
    vi.useFakeTimers()
    existsSync.mockReturnValue(true)
    const terminate = vi.fn(async () => {})
    let settle: (worker: unknown) => void = () => {}
    createWorker.mockReturnValue(new Promise((resolve) => { settle = resolve }))

    const session = createLazyCarouselOcrSession()
    const pending = session.worker.recognize({} as never, {}, {})
    const rejected = expect(pending).rejects.toThrow(/did not start within/)
    await vi.advanceTimersByTimeAsync(60_001)
    await rejected

    // The slow worker turns up anyway, after we gave up on it.
    settle({ setParameters: vi.fn(async () => {}), recognize: vi.fn(), terminate })
    vi.useRealTimers()
    await session.terminate()
    expect(terminate).toHaveBeenCalledTimes(1)
  })

  it('terminates the real worker on the healthy path', async () => {
    existsSync.mockReturnValue(true)
    const { terminate } = healthyWorker()
    const session = createLazyCarouselOcrSession()

    await session.worker.recognize({} as never, {}, {})
    await session.terminate()
    expect(terminate).toHaveBeenCalledTimes(1)
  })
})
