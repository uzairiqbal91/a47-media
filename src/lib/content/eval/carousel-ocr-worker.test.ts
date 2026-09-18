import { afterEach, describe, expect, it, vi } from 'vitest'

const createWorker = vi.hoisted(() => vi.fn())
const existsSync = vi.hoisted(() => vi.fn())
const readFileSync = vi.hoisted(() => vi.fn())

// `carousel-ocr-worker` is a server-only module; the marker package has no test-time resolution.
vi.mock('server-only', () => ({}))
vi.mock('tesseract.js', () => ({
  createWorker,
  OEM: { LSTM_ONLY: 1 },
  PSM: { AUTO: '3' },
  // The module is loaded with a dynamic `import()` now (review round 2, finding 4), so the mock
  // needs the namespace shape that awaiting one yields.
  default: { createWorker, OEM: { LSTM_ONLY: 1 }, PSM: { AUTO: '3' } },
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
  const patched = {
    ...actual,
    existsSync,
    // Manifests are read to find each package's entry point, so a test needs to be able to hand the
    // module a manifest shape that does not exist on disk (round 5, finding 3).
    readFileSync: (...args: Parameters<typeof actual.readFileSync>) =>
      readFileSync.getMockImplementation() ? readFileSync(...args) : actual.readFileSync(...args),
  }
  return { ...patched, default: patched }
})
vi.mock('node:fs', fsMock)
vi.mock('fs', fsMock)

import { createLazyCarouselOcrSession } from './carousel-ocr-worker'

afterEach(() => {
  vi.clearAllMocks()
  // `clearAllMocks` clears CALLS, not implementations — a `mockImplementation` set by one test
  // otherwise governs every test after it, which silently rewrote what the later ones measured.
  readFileSync.mockReset()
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
      .rejects.toThrow(/no node_modules directory above the working directory/)
    // The load-bearing assertion. A thread whose entry does not exist fires an `'error'` event we
    // cannot attach a listener to, and an unhandled one takes the invocation down — so the fix is
    // to never start it, not to catch it afterwards.
    expect(createWorker).not.toHaveBeenCalled()
  })

  it('names what is missing, so a packaging regression is diagnosable', async () => {
    // Package directory present, worker files absent — the exact production shape.
    // The package is installed (its manifest resolves) but its worker files are not — the exact
    // production shape, and the one the owner-root lookup must get past to report properly.
    existsSync.mockImplementation((path: string) => {
      const p = String(path)
      return p.endsWith('node_modules') || p.endsWith('tesseract.js/package.json')
    })
    const session = createLazyCarouselOcrSession()
    await expect(session.worker.recognize({} as never, {}, {}))
      .rejects.toThrow(/OCR runtime incomplete \(\d+ missing\)/)
  })

  /**
   * ENG-427 hotfix, prod 2026-08-28 — the reason must fit the warning field that carries it.
   *
   * The degrade path writes `ocr_recovery_failed:<reason>` into `vision.warnings`, which
   * `carousel-style-profile.ts:407` types as `z.string().max(120)`. The first version of this
   * reason enumerated every missing runtime file — several hundred characters — so Zod rejected the
   * whole `referenceSequence` and the carousel FAILED. Two production runs died that way at 03:29
   * and 03:34 before it was caught. A diagnostic must never be able to fail the thing it explains.
   *
   * Worst case is asserted, not a typical one: nothing present, so every entry is missing.
   */
  it.each([
    ['nothing installed', (p: string) => p.endsWith('node_modules')],
    ['package present, runtime files missing',
      (p: string) => p.endsWith('node_modules') || p.endsWith('tesseract.js/package.json')],
    ['no node_modules at all', () => false],
  ])('keeps its reason inside the warning field that carries it — %s', async (_case, predicate) => {
    existsSync.mockImplementation((path: string) => predicate(String(path)))
    const session = createLazyCarouselOcrSession()

    const reason = await session.worker.recognize({} as never, {}, {}).then(
      () => '',
      (error: Error) => error.message,
    )
    // Every branch, not just the verbose-looking one. The `process.cwd()` interpolation that broke
    // production lived in a branch nobody thought of as long — 184 characters in a worktree.
    expect(reason.length).toBeGreaterThan(0)
    expect(`ocr_recovery_failed:${reason}`.length).toBeLessThanOrEqual(120)
  })

  it('reports the search itself when there is no node_modules at all', async () => {
    existsSync.mockReturnValue(false)
    const session = createLazyCarouselOcrSession()
    await expect(session.worker.recognize({} as never, {}, {}))
      .rejects.toThrow(/no node_modules directory above the working directory/)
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
    'tesseract.js/src/worker-script/node/gunzip.js',
    'tesseract.js/src/worker-script/node/cache.js',
    'tesseract.js/src/worker-script/utils/dump.js',
    'tesseract.js/src/constants/OEM.js',
    'regenerator-runtime/runtime.js',
    'bmp-js/package.json',
    'is-url/package.json',
    'wasm-feature-detect/package.json',
    'tesseract.js-core/package.json',
    // Round 5, finding 1 — `bmp-js/index.js` top-level-requires these, so a trace that shipped the
    // entry but dropped `lib/` killed the thread the same uncatchable way.
    'bmp-js/lib/encoder.js',
    'bmp-js/lib/decoder.js',
  ])('refuses to spawn when %s is the only thing missing', async (missing) => {
    existsSync.mockImplementation((path: string) => {
      const p = String(path)
      // No package-private nesting: leaving this true fabricates roots the real chain never has,
      // and a manifest read from one of them falls back to a default entry that "exists", which
      // silently turns these into tests of the healthy path.
      if (p.endsWith('tesseract.js/node_modules')) return false
      return !p.endsWith(missing)
    })
    const session = createLazyCarouselOcrSession()

    // Full relative path, except for the ONE case that legitimately reports a basename.
    //
    // Review of the hotfix caught this relaxed for all fourteen rows when only one needed it,
    // leaving the four `*/package.json` cases asserting the literal string "package.json" — which
    // cannot tell which package was reported and would pass on a mis-attribution. Only
    // `regenerator-runtime/runtime.js` resolves through the entry-point branch (its `main` IS
    // `runtime.js`), and that branch basenames deliberately to protect the character budget.
    const expected = missing === 'regenerator-runtime/runtime.js' ? 'regenerator-runtime' : missing
    await expect(session.worker.recognize({} as never, {}, {})).rejects.toThrow(expected)
    expect(createWorker).not.toHaveBeenCalled()
  })

  /**
   * ENG-427 review round 5, finding 3 — follow `exports`, not just `main`.
   *
   * Reading `main` alone was a guarantee with a shelf life: a modern major that drops it for an
   * `exports`-only manifest would fall through to the `index.js` default, which does not exist, so
   * the preflight would call a healthy install broken and disable OCR permanently. `bmp-js` today
   * declares only `main`, so the fix is unfalsifiable against the real tree — the manifest is
   * supplied here instead, which is where the behaviour IS observable.
   */
  it.each([
    ['a "." subpath', { exports: { '.': { require: { default: './lib/cjs/bmp.cjs' } } } }],
    // Round 7, finding 3 — conditions at the TOP level with no "." key. Reading only `['.']` fell
    // through to the `index.js` default and reported a healthy install as broken, while the closure
    // test's resolver (which had the fallback) stayed green. The two must not disagree.
    ['top-level conditions', { exports: { require: './lib/cjs/bmp.cjs' } }],
    ['a bare exports string', { exports: './lib/cjs/bmp.cjs' }],
  ])('resolves a package entry from exports declared as %s', async (_shape, manifest) => {
    readFileSync.mockImplementation((path: string) => {
      if (String(path).endsWith('bmp-js/package.json')) return JSON.stringify(manifest)
      return '{}'
    })
    existsSync.mockImplementation((path: string) => {
      const p = String(path)
      if (p.endsWith('tesseract.js/node_modules')) return false
      // The exports-declared entry is the one thing absent.
      return !p.endsWith('bmp-js/lib/cjs/bmp.cjs')
    })
    const session = createLazyCarouselOcrSession()

    await expect(session.worker.recognize({} as never, {}, {}))
      .rejects.toThrow(/bmp-js \(entry missing[\s\S]*bmp\.cjs/)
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

  it('warmUp starts the one worker early and recognize reuses it (ENG-712)', async () => {
    existsSync.mockReturnValue(true)
    healthyWorker()
    const session = createLazyCarouselOcrSession()

    session.warmUp()
    // The spawn sits behind a dynamic `import()`, so it lands a tick later — but before any call.
    await vi.waitFor(() => expect(createWorker).toHaveBeenCalledTimes(1))
    await session.worker.recognize({} as never, {}, {})
    expect(createWorker).toHaveBeenCalledTimes(1)
    await session.terminate()
  })

  it('warmUp on a missing runtime neither throws nor spawns, and the first call still explains', async () => {
    existsSync.mockReturnValue(false)
    const session = createLazyCarouselOcrSession()

    expect(() => session.warmUp()).not.toThrow()
    await expect(session.worker.recognize({} as never, {}, {}))
      .rejects.toThrow(/no node_modules directory above the working directory/)
    expect(createWorker).not.toHaveBeenCalled()
  })

  it('carries word boxes through the projection, so a gate can measure each painted word (ENG-712)', async () => {
    existsSync.mockReturnValue(true)
    const terminate = vi.fn(async () => {})
    createWorker.mockResolvedValue({
      setParameters: vi.fn(async () => {}),
      recognize: vi.fn(async () => ({
        data: {
          blocks: [{
            confidence: 91,
            paragraphs: [{
              confidence: 90,
              text: 'THE ROUND',
              bbox: { x0: 10, y0: 20, x1: 300, y1: 80 },
              lines: [{
                text: 'THE ROUND',
                words: [
                  { text: 'THE', confidence: 96, bbox: { x0: 10, y0: 20, x1: 100, y1: 80 }, symbols: [] },
                  { text: 'ROUND', confidence: 93, bbox: { x0: 120, y0: 20, x1: 300, y1: 80 }, symbols: [] },
                ],
              }],
            }],
          }],
        },
      })),
      terminate,
    })
    const session = createLazyCarouselOcrSession()

    const result = await session.worker.recognize({} as never, {}, { blocks: true })
    expect(result.data.blocks?.[0].paragraphs[0].lines[0].words).toEqual([
      { text: 'THE', confidence: 96, bbox: { x0: 10, y0: 20, x1: 100, y1: 80 } },
      { text: 'ROUND', confidence: 93, bbox: { x0: 120, y0: 20, x1: 300, y1: 80 } },
    ])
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
    const assertion = expect(pending).rejects.toThrow(/worker startup exceeded/)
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
    const rejected = expect(pending).rejects.toThrow(/worker startup exceeded/)
    await vi.advanceTimersByTimeAsync(60_001)
    await rejected

    // The slow worker turns up anyway, after we gave up on it.
    settle({ setParameters: vi.fn(async () => {}), recognize: vi.fn(), terminate })
    vi.useRealTimers()
    await session.terminate()
    expect(terminate).toHaveBeenCalledTimes(1)
  })

  /**
   * ENG-427 review round 4, finding 1 — a manifest is not an entry point.
   *
   * `wasm-feature-detect` really enters at `./dist/cjs/index.cjs`; `bmp-js` at `index.js`. Both are
   * top-level requires inside the worker thread, before `dispatchHandlers` exists, so a missing one
   * is the uncatchable `'error'`-with-no-listener case. A check stopping at `package.json` would
   * let a deployment ship every manifest, pass the preflight, spawn the thread, and reproduce the
   * incident unchanged. These also prove `main` is READ rather than assumed.
   */
  it.each([
    ['bmp-js', 'bmp-js/index.js'],
    ['wasm-feature-detect', 'wasm-feature-detect/dist/cjs/index.cjs'],
  ])('refuses to spawn when %s ships its manifest but not its entry point', async (name, entry) => {
    existsSync.mockImplementation((path: string) => {
      const p = String(path)
      // No package-private nesting, so the chain is the real hoisted one and the manifest that gets
      // read is the real file — which is the point: `main` must be followed, not guessed.
      if (p.endsWith('tesseract.js/node_modules')) return false
      return !p.endsWith(entry)
    })
    const session = createLazyCarouselOcrSession()

    await expect(session.worker.recognize({} as never, {}, {}))
      .rejects.toThrow(new RegExp(`${name} \\(entry missing`))
    expect(createWorker).not.toHaveBeenCalled()
  })

  /**
   * ENG-427 review round 4, finding 2 — the package's files must come from ONE root.
   *
   * Node resolves a package from a single `node_modules`. Testing each file against "any root in
   * the chain" let a half-installed tree pass: the manifest under one root, `src/worker-script/…`
   * under another. Here the manifest resolves ONLY in the outermost root while every other file
   * exists only in the innermost — so a per-file `some()` finds everything and passes, while a
   * correct owner-scoped check finds nothing and refuses.
   */
  it('does not accept package files spread across different node_modules roots', async () => {
    const innermost = `${process.cwd()}/node_modules`
    existsSync.mockImplementation((path: string) => {
      const p = String(path)
      if (p.endsWith('tesseract.js/node_modules')) return false
      if (p.endsWith('node_modules')) return true
      // The package manifest resolves only in a PARENT root, so that root is the owner…
      if (p.endsWith('tesseract.js/package.json')) return !p.startsWith(innermost)
      // …while every worker file exists only in the innermost root. Node would never resolve a
      // package this way, and neither may the preflight.
      return p.startsWith(innermost)
    })
    const session = createLazyCarouselOcrSession()

    await expect(session.worker.recognize({} as never, {}, {}))
      .rejects.toThrow(/runtime incomplete/)
    expect(createWorker).not.toHaveBeenCalled()
  })

  /**
   * ENG-427 review round 2, finding 1 — the hang, arriving through the CLEANUP path.
   *
   * Both call sites `await ocr.terminate()` from a `finally`. The previous version awaited the raw
   * `createWorker` promise there — the very promise this PR exists because it never settles. So in
   * the exact scenario the startup timeout was added for (files present, worker never answers) the
   * slide degraded at 60s and then cleanup blocked forever: same 300s ceiling, same incident,
   * different line. Cleanup must be bounded and must RESOLVE, never rethrow.
   */
  it('does not hang in terminate when the worker promise never settles', async () => {
    vi.useFakeTimers()
    existsSync.mockReturnValue(true)
    createWorker.mockReturnValue(new Promise(() => {}))

    const session = createLazyCarouselOcrSession()
    const attempt = session.worker.recognize({} as never, {}, {})
    const rejected = expect(attempt).rejects.toThrow(/worker startup exceeded/)
    await vi.advanceTimersByTimeAsync(60_001)
    await rejected

    let settled = false
    const cleanup = session.terminate().then(() => { settled = true })
    await vi.advanceTimersByTimeAsync(5_001)
    await cleanup
    expect(settled).toBe(true)
    vi.useRealTimers()
  })

  /**
   * ENG-427 review round 2, finding 2. `getCore.js` requires its `tesseract.js-core` variant
   * LAZILY, by a runtime-computed name, during the FIRST recognize — so a missing variant kills the
   * thread after startup, where a startup-only timeout does not reach. The preflight cannot cover
   * it either: no single variant can be named ahead of time.
   */
  it('does not hang when the worker accepts the job and never answers', async () => {
    vi.useFakeTimers()
    existsSync.mockReturnValue(true)
    createWorker.mockResolvedValue({
      setParameters: vi.fn(async () => {}),
      recognize: vi.fn(() => new Promise(() => {})),
      terminate: vi.fn(async () => {}),
    })

    const session = createLazyCarouselOcrSession()
    const attempt = session.worker.recognize({} as never, {}, {})
    const rejected = expect(attempt).rejects.toThrow(/recognize exceeded/)
    // Round 6, finding 5: pin the CONSTANT, not just "eventually". Advancing 120s kept this green
    // through a revert to the 120s bound the docblock names as a defect (180s vision + 120s = the
    // 300s ceiling). Assert it has NOT fired just under 45s, then that it does just over.
    let settled = false
    void attempt.catch(() => { settled = true })
    await vi.advanceTimersByTimeAsync(44_900)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(200)
    await rejected
    vi.useRealTimers()
  })

  /**
   * ENG-427 review round 3, finding 1 — the timeout must LATCH, or it only rations the hang.
   *
   * A startup failure latched for free (the rejected wrapper stays in `instance`). A recognize
   * timeout did not: `instance` still held a resolved worker, so the next slide called the same
   * dead thread and waited another full 120s. `prepare-carousel-editable-export` runs two
   * `analyseReferenceSlide` calls per slide in ONE step and the style-analysis route caps at 300s,
   * so three hung calls (360s) is the ceiling, no response, and the Workflow retry — ENG-427.
   */
  it('fails the rest of the batch instantly once the worker stops answering', async () => {
    vi.useFakeTimers()
    existsSync.mockReturnValue(true)
    const recognize = vi.fn(() => new Promise(() => {}))
    createWorker.mockResolvedValue({
      setParameters: vi.fn(async () => {}),
      recognize,
      terminate: vi.fn(async () => {}),
    })

    const session = createLazyCarouselOcrSession()
    const first = session.worker.recognize({} as never, {}, {})
    const firstRejected = expect(first).rejects.toThrow(/recognize exceeded/)
    await vi.advanceTimersByTimeAsync(120_001)
    await firstRejected

    // The second slide must not spend another 120s discovering the same corpse.
    vi.useRealTimers()
    await expect(session.worker.recognize({} as never, {}, {}))
      .rejects.toThrow(/OCR disabled for the rest of this batch/)
    // And it must not have been handed to the dead worker at all.
    expect(recognize).toHaveBeenCalledTimes(1)
  })

  /**
   * The other half of the latch: an ordinary recognition failure is the worker ANSWERING — badly,
   * but answering. Condemning the session on it would throw away every remaining slide over one
   * bad image.
   */
  it('keeps going after an ordinary recognition error', async () => {
    existsSync.mockReturnValue(true)
    const recognize = vi.fn()
      .mockRejectedValueOnce(new Error('bad image'))
      .mockResolvedValueOnce({ data: { blocks: null } })
    createWorker.mockResolvedValue({
      setParameters: vi.fn(async () => {}),
      recognize,
      terminate: vi.fn(async () => {}),
    })

    const session = createLazyCarouselOcrSession()
    await expect(session.worker.recognize({} as never, {}, {})).rejects.toThrow('bad image')
    await expect(session.worker.recognize({} as never, {}, {})).resolves.toBeDefined()
    expect(recognize).toHaveBeenCalledTimes(2)
  })

  /**
   * ENG-427 round 7 — what bounds a session's total OCR cost is the LATCH, not a budget.
   *
   * Rounds 5 and 6 tried a session-wide budget and it was wrong twice: it measured the caller's
   * work, then (charging OCR time only) it still applied a whole-carousel cap that a long carousel
   * hit mid-run, handing a healthy call a sub-second bound and condemning the worker over it.
   *
   * The latch already gives the property the budget was reaching for. The FIRST timeout kills the
   * session, so no matter how many slides follow, a session can spend at most one bound hanging —
   * asserted here across ten slides, which under a per-call bound alone would be ten timeouts.
   */
  it('spends at most ONE timeout no matter how many slides follow', async () => {
    vi.useFakeTimers()
    existsSync.mockReturnValue(true)
    const recognize = vi.fn(() => new Promise(() => {}))
    createWorker.mockResolvedValue({
      setParameters: vi.fn(async () => {}),
      recognize,
      terminate: vi.fn(async () => {}),
    })

    const session = createLazyCarouselOcrSession()
    const first = session.worker.recognize({} as never, {}, {})
    const rejected = expect(first).rejects.toThrow(/recognize exceeded/)
    await vi.advanceTimersByTimeAsync(45_001)
    await rejected
    vi.useRealTimers()

    // Nine more slides. Every one fails immediately, and none reaches the worker.
    for (let slide = 0; slide < 9; slide += 1) {
      await expect(session.worker.recognize({} as never, {}, {}))
        .rejects.toThrow(/OCR disabled for the rest of this batch/)
    }
    expect(recognize).toHaveBeenCalledTimes(1)
  })

  /**
   * ENG-427 review round 6, finding 1 — the budget must charge OCR TIME, not wall-clock.
   *
   * Round 5 stamped a deadline on the first call. But a session spans a whole carousel, and between
   * two OCR calls the caller runs vision, clean-plate image generation, media recovery and two
   * uploads — routinely well past 75s, none of it OCR. On a HEALTHY run the deadline passed, the
   * bound became 0, and the latch killed a worker that was answering fine, logging
   * `recognize exceeded 0ms`. Strictly worse than having no budget, which is what main has.
   */
  it('does not penalise a session for time the CALLER spends between slides', async () => {
    vi.useFakeTimers()
    existsSync.mockReturnValue(true)
    healthyWorker()
    const session = createLazyCarouselOcrSession()

    await session.worker.recognize({} as never, {}, {})
    // The caller now does 5 minutes of vision, image generation and uploads. None of it is OCR.
    // Fake timers stay ON through the assertion: switching back rewinds `Date.now()` behind the
    // faked clock, which silently hides a wall-clock budget from this test entirely.
    await vi.advanceTimersByTimeAsync(300_000)

    await expect(session.worker.recognize({} as never, {}, {})).resolves.toBeDefined()
    vi.useRealTimers()
  })

  /**
   * ENG-427 review round 8, finding 3 — a corrupt manifest must count as MISSING.
   *
   * `bmp-js/index.js`, `is-url/index.js` and `tesseract.js-core/index.js` all exist, so falling
   * through to the default entry on an unreadable manifest reported a broken install as healthy:
   * preflight passed, thread spawned, and the worker's own require died on the corrupt file — the
   * uncatchable shape the guard exists to prevent. A truncated `package.json` is exactly the
   * partial artefact per-file tracing produces.
   */
  it('treats an unreadable package manifest as missing, not as a default entry', async () => {
    readFileSync.mockImplementation((path: string) => {
      if (String(path).endsWith('bmp-js/package.json')) return '{"name": "bmp-js", trunc'
      return '{}'
    })
    existsSync.mockImplementation((path: string) => !String(path).endsWith('tesseract.js/node_modules'))
    const session = createLazyCarouselOcrSession()

    await expect(session.worker.recognize({} as never, {}, {}))
      .rejects.toThrow(/bmp-js/)
    expect(createWorker).not.toHaveBeenCalled()
  })

  /**
   * ENG-427 review round 8, finding 7 — a terminated session stays terminated. `recognize()` after
   * `terminate()` used to pass the dead check, re-run the preflight, and spawn a brand-new worker
   * that nothing would ever shut down.
   */
  it('does not spawn a new worker after the session has been terminated', async () => {
    existsSync.mockReturnValue(true)
    const { terminate } = healthyWorker()
    const session = createLazyCarouselOcrSession()

    await session.worker.recognize({} as never, {}, {})
    await session.terminate()
    expect(terminate).toHaveBeenCalledTimes(1)

    await expect(session.worker.recognize({} as never, {}, {}))
      .rejects.toThrow(/session was terminated/)
    expect(createWorker).toHaveBeenCalledTimes(1)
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
