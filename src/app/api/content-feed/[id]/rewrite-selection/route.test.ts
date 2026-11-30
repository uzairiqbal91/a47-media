/**
 * U6 (ENG-33): the rewrite-selection route — a stateless, auth-gated transform. LLM spend is
 * gated by the same workspace-actor check as every side-effecting route, and it runs BEFORE the
 * model call. The route never writes content.
 *
 * U2 (ENG-227): the fact-preservation gate. `factDiff` itself is deliberately REAL in every test
 * but the one that forces it to throw — a suite that stubs the very helper whose no-op is the bug
 * goes green exactly when the bypass is live.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'

let currentUser: { id: string } | null = { id: 'user-1' }
let actorOk = true
let contentRow: Record<string, unknown> | null = { id: 'co-1', client_workspace_id: 'ws-1' }
const llmCalls: Array<{ system: string; user: string; opts: unknown }> = []
let llmResult: string | Error = 'A punchier sentence.'
let factDiffThrows = false

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: currentUser } }) } }),
  createServiceClient: async () => ({
    from: () => {
      const b: Record<string, unknown> = {}
      b.select = () => b
      b.eq = () => b
      b.single = async () => ({ data: contentRow, error: contentRow ? null : { code: 'PGRST116' } })
      return b
    },
  }),
}))

vi.mock('@/lib/workspace/resolve-workspace-actor', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return {
    ...actual,
    resolveWorkspaceActor: async (workspaceId: string, userId: string) =>
      actorOk
        ? { ok: true, workspace: { id: workspaceId }, workspaceId, actorUserId: userId, via: 'owner' }
        : { ok: false, reason: 'not_authorized' },
  }
})

vi.mock('@/lib/ai', () => ({
  callOpenRouter: async (system: string, user: string, opts: unknown) => {
    llmCalls.push({ system, user, opts })
    if (llmResult instanceof Error) throw llmResult
    return llmResult
  },
}))

// ENG-2488 — the per-user rewrite limit. `null` = allowed; a Response = the 429 the limiter built.
let rateLimitAnswer: Response | null = null
const rateLimitCalls: string[] = []
vi.mock('@/lib/ai/enhance-rate-limit', () => ({
  enforceRewriteRateLimit: async (userId: string) => {
    rateLimitCalls.push(userId)
    return rateLimitAnswer
  },
}))

// Partial mock: the real `factDiff` runs everywhere except the one test that needs it to throw.
vi.mock('@/lib/content/fact-diff', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/content/fact-diff')>()
  return {
    ...actual,
    factDiff: (before: string, after: string) => {
      if (factDiffThrows) throw new TypeError('cannot read properties of undefined')
      return actual.factDiff(before, after)
    },
  }
})

import { POST } from './route'

const ctx = { params: Promise.resolve({ id: 'co-1' }) }
const req = (payload: unknown) => ({ json: async () => payload }) as never
const validBody = { selectionText: 'A very long and wordy sentence.', instruction: 'make this punchier' }

beforeEach(() => {
  vi.clearAllMocks()
  currentUser = { id: 'user-1' }
  actorOk = true
  contentRow = { id: 'co-1', client_workspace_id: 'ws-1' }
  llmCalls.length = 0
  llmResult = 'A punchier sentence.'
  factDiffThrows = false
  rateLimitAnswer = null
  rateLimitCalls.length = 0
})

describe('POST content-feed/[id]/rewrite-selection (U6)', () => {
  it('returns rewritten text for a valid selection + instruction', async () => {
    const res = await POST(req(validBody), ctx)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ rewritten: 'A punchier sentence.' })
    expect(llmCalls).toHaveLength(1)
    // The prompt carries the passage and instruction; the default model (Sonnet 4.5) applies.
    expect(llmCalls[0].user).toContain('A very long and wordy sentence.')
    expect(llmCalls[0].user).toContain('make this punchier')
  })

  it('ENG-588 — a selected picture reaches the model as its stored public pointer, never a token', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://proj.supabase.co')
    try {
      const signed = 'https://proj.supabase.co/storage/v1/object/sign/hero-images/run-1/hero-v1.png?token=eyJ.123.456'
      const res = await POST(req({ ...validBody, selectionText: `A long sentence.\n\n![](${signed})` }), ctx)
      expect(res.status).toBe(200)
      expect(llmCalls[0].user).toContain('![](https://proj.supabase.co/storage/v1/object/public/hero-images/run-1/hero-v1.png)')
      expect(llmCalls[0].user).not.toContain('token=')
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('ENG-2488 — 429 from the per-user rewrite limit, and no model call', async () => {
    rateLimitAnswer = Response.json({ error: 'You are rewriting very quickly. Please wait 30 seconds and try again.' }, { status: 429 })
    const res = await POST(req(validBody), ctx)
    expect(res.status).toBe(429)
    expect((await res.json()).error).toMatch(/rewriting very quickly/)
    expect(rateLimitCalls).toEqual(['user-1'])
    expect(llmCalls).toHaveLength(0)
  })

  it('ENG-2488 — the limit is counted only after the workspace check passes', async () => {
    actorOk = false
    await POST(req(validBody), ctx)
    expect(rateLimitCalls).toHaveLength(0)
    expect(llmCalls).toHaveLength(0)
  })

  it('ENG-2488 — an allowed rewrite is counted once and its model spend is metered to the workspace', async () => {
    const res = await POST(req(validBody), ctx)
    expect(res.status).toBe(200)
    expect(rateLimitCalls).toEqual(['user-1'])
    expect(llmCalls[0].opts).toMatchObject({ workspaceId: 'ws-1' })
  })

  it('401 when unauthenticated — and no model call', async () => {
    currentUser = null
    expect((await POST(req(validBody), ctx)).status).toBe(401)
    expect(llmCalls).toHaveLength(0)
  })

  it('400 on empty selection or instruction — before any data load or model call', async () => {
    expect((await POST(req({ selectionText: '  ', instruction: 'x' }), ctx)).status).toBe(400)
    expect((await POST(req({ selectionText: 'x', instruction: '' }), ctx)).status).toBe(400)
    expect(llmCalls).toHaveLength(0)
  })

  it('404 when the content row does not exist', async () => {
    contentRow = null
    expect((await POST(req(validBody), ctx)).status).toBe(404)
    expect(llmCalls).toHaveLength(0)
  })

  it('a caller failing resolveWorkspaceActor gets 403 and NO callOpenRouter call (spend is gated)', async () => {
    actorOk = false
    const res = await POST(req(validBody), ctx)
    expect(res.status).toBe(403)
    expect((await res.json()).error).toBe('Workspace not found or access denied')
    expect(llmCalls).toHaveLength(0)
  })

  it('an OpenRouter failure surfaces as a handled 502 (the popover shows Retry)', async () => {
    llmResult = new Error('OpenRouter API error 429: rate limited')
    const res = await POST(req(validBody), ctx)
    expect(res.status).toBe(502)
    expect((await res.json()).error).toMatch(/try again/i)
  })

  it('an empty model response is a 502, not a silent empty rewrite', async () => {
    llmResult = '   '
    expect((await POST(req(validBody), ctx)).status).toBe(502)
  })

  it('400 on an oversized selection or instruction — before any model call', async () => {
    expect((await POST(req({ selectionText: 'x'.repeat(10_001), instruction: 'go' }), ctx)).status).toBe(400)
    expect((await POST(req({ selectionText: 'ok', instruction: 'x'.repeat(501) }), ctx)).status).toBe(400)
    expect(llmCalls).toHaveLength(0)
  })

  it('caps the model call under maxDuration=60 (explicit timeout + single attempt)', async () => {
    await POST(req(validBody), ctx)
    const opts = llmCalls[0].opts as { timeout?: number; maxRetries?: number }
    // Default is 180s x 3 retries, which Vercel would kill at maxDuration=60. Must be bounded.
    expect(opts.timeout).toBeLessThanOrEqual(50_000)
    expect(opts.maxRetries).toBe(1)
  })
})

describe('fact-preservation gate (ENG-227 U2, R8–R11)', () => {
  /** A passage with one figure, and the rewrites a transform might return for it. */
  const PASSAGE = 'Assets reached RM3.06bn across the year.'
  const rewrite = (body: Partial<Record<string, unknown>> = {}) =>
    req({ selectionText: PASSAGE, instruction: 'make this punchier', ...body })

  type ConsoleSpy = { mock: { calls: unknown[][] }; mockRestore: () => void }

  /** The single `[fact-diff] rewrite-selection` payload the route recorded, or undefined. */
  function recordedOutcome(spy: ConsoleSpy) {
    const call = spy.mock.calls.find((c: unknown[]) => String(c[0]).startsWith('[fact-diff] rewrite-selection'))
    return call?.[1] as Record<string, unknown> | undefined
  }

  let logSpy: ConsoleSpy
  beforeEach(() => {
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {}) as unknown as ConsoleSpy
  })
  afterEach(() => {
    logSpy.mockRestore()
  })

  it('AE7: an invented figure with no acknowledgement is a 422 that names it and withholds the text', async () => {
    llmResult = 'Assets reached RM3.06bn across the year, up 12% on 2031.'
    const res = await POST(rewrite(), ctx)
    expect(res.status).toBe(422)
    const body = await res.json()
    expect(body.code).toBe('fact_invented')
    expect(body.invented_numbers).toEqual(['12%', '2031'])
    expect(body.error).toContain('12%')
    // The text is WITHHELD, not merely flagged — asserted, never assumed.
    expect(body).not.toHaveProperty('rewritten')
  })

  it('AE4: a changed magnitude is refused with the new figure named', async () => {
    llmResult = 'Assets reached RM3.1bn across the year.'
    const res = await POST(rewrite(), ctx)
    expect(res.status).toBe(422)
    const body = await res.json()
    expect(body.invented_numbers).toEqual(['RM3.1bn'])
    expect(body).not.toHaveProperty('rewritten')
  })

  it('AE19: a refusal carrying three invented figures names all three', async () => {
    llmResult = 'Assets reached RM3.06bn across 40 funds, up 12% over 7 quarters.'
    const body = await (await POST(rewrite(), ctx)).json()
    expect(body.invented_numbers).toEqual(['40', '12%', '7'])
    for (const figure of ['40', '12%', '7']) expect(body.error).toContain(figure)
  })

  it('a rewrite that preserves every figure returns 200 with no warning', async () => {
    llmResult = 'Assets hit RM3.06 billion over the year.'
    const res = await POST(rewrite(), ctx)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.rewritten).toBe('Assets hit RM3.06 billion over the year.')
    expect(body).not.toHaveProperty('factWarning')
  })

  it('AE8: an acknowledged request returns the rewrite AND the warning rather than refusing', async () => {
    llmResult = 'Assets reached RM3.1bn across the year.'
    const res = await POST(rewrite({ fact_check_override: true }), ctx)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.rewritten).toBe('Assets reached RM3.1bn across the year.')
    expect(body.factWarning.invented_numbers).toEqual(['RM3.1bn'])
    expect(body.factWarning.message).toContain('RM3.1bn')
  })

  it('AE20: `false` is absent — 200 on a clean rewrite, and the ordinary 422 on an invented figure', async () => {
    llmResult = 'Assets hit RM3.06bn over the year.'
    expect((await POST(rewrite({ fact_check_override: false }), ctx)).status).toBe(200)

    llmResult = 'Assets reached RM3.1bn across the year.'
    const refused = await POST(rewrite({ fact_check_override: false }), ctx)
    expect(refused.status).toBe(422)
    expect((await refused.json()).code).toBe('fact_invented')
  })

  it('AE20: a non-boolean acknowledgement is its own 400 and spends no model call', async () => {
    for (const value of ['true', 1, {}, [], 'yes']) {
      llmCalls.length = 0
      const res = await POST(rewrite({ fact_check_override: value }), ctx)
      expect(res.status).toBe(400)
      expect((await res.json()).error).toContain('fact_check_override')
      expect(llmCalls).toHaveLength(0)
    }
  })

  it('`null` and a missing key are both absent — today\'s behavior exactly', async () => {
    llmResult = 'Assets hit RM3.06bn over the year.'
    expect((await POST(rewrite({ fact_check_override: null }), ctx)).status).toBe(200)
    expect((await POST(rewrite(), ctx)).status).toBe(200)
  })

  it('AE9: a dropped entity with every figure preserved returns 200 and records the drift as a COUNT', async () => {
    llmResult = 'Assets reached RM3.06bn across the year.'
    const res = await POST(
      req({
        selectionText: 'Assets reached RM3.06bn across the year, Reuters reported.',
        instruction: 'tighten this',
      }),
      ctx,
    )
    expect(res.status).toBe(200)
    const recorded = recordedOutcome(logSpy)
    expect(recorded?.entities_dropped).toBe(1)
    expect(recorded?.refused).toBe(false)
  })

  it('the recorded outcome carries the gating decision and the non-gating signals, and NO entity name', async () => {
    llmResult = 'Assets reached RM3.1bn, Bloomberg reported.'
    await POST(
      req({
        selectionText: 'Assets reached RM3.06bn across the year, Reuters reported.',
        instruction: 'tighten this',
      }),
      ctx,
    )
    const recorded = recordedOutcome(logSpy)
    // Both halves of the outcome (R11).
    expect(recorded).toMatchObject({
      content_output_id: 'co-1',
      refused: true,
      acknowledged: false,
      invented_numbers: ['RM3.1bn'],
      dropped_numbers: ['RM3.06bn'],
      entities_added: 1,
      entities_dropped: 1,
    })
    expect(typeof recorded?.word_delta_pct).toBe('number')
    // Entity NAMES are never written — asserted on the whole serialized record, not field by field,
    // so a name added to a NEW field later still reddens this.
    const serialized = JSON.stringify(recorded)
    expect(serialized).not.toContain('Reuters')
    expect(serialized).not.toContain('Bloomberg')
  })

  it('an acknowledged call records that the acknowledgement was present', async () => {
    llmResult = 'Assets reached RM3.1bn across the year.'
    await POST(rewrite({ fact_check_override: true }), ctx)
    expect(recordedOutcome(logSpy)).toMatchObject({ refused: false, acknowledged: true })
  })

  it('a factDiff throw returns the rewrite with a check-did-not-run warning, under its OWN log prefix', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    factDiffThrows = true
    llmResult = 'Assets reached RM3.1bn across the year.'

    const res = await POST(rewrite(), ctx)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.rewritten).toBe('Assets reached RM3.1bn across the year.')
    expect(body.factWarning.message).toMatch(/did not run/i)
    expect(body.factWarning.invented_numbers).toEqual([])
    // Logged as a fact-diff failure, NOT as the model-call failure the enclosing catch names —
    // otherwise a bug in our helper reads to the operator as a transform they should retry.
    expect(errorSpy.mock.calls.some((c) => String(c[0]).startsWith('[fact-diff]'))).toBe(true)
    expect(errorSpy.mock.calls.some((c) => String(c[0]).startsWith('[rewrite-selection]'))).toBe(false)
    errorSpy.mockRestore()
  })

  it('a throw AFTER the diff degrades the same way — the guarantee covers the decision, not one call', async () => {
    // The fail-open used to wrap the `factDiff` CALL only, leaving the logging, the refusal and the
    // warning construction outside it. A throw in any of those fell to the enclosing catch and
    // surfaced as "Rewrite failed" — the 502 this design exists to avoid, produced by the code
    // meant to prevent it. Throwing from the R11 log is the cheapest way to reach that region.
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const throwingLog = vi.spyOn(console, 'log').mockImplementation(() => {
      throw new Error('log sink unavailable')
    })
    llmResult = 'Assets reached RM3.1bn across the year.'

    const res = await POST(rewrite(), ctx)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.rewritten).toBe('Assets reached RM3.1bn across the year.')
    expect(body.factWarning.message).toMatch(/did not run/i)
    expect(errorSpy.mock.calls.some((c) => String(c[0]).startsWith('[fact-diff]'))).toBe(true)

    throwingLog.mockRestore()
    errorSpy.mockRestore()
  })
})

/**
 * KTD8 — the caller guard.
 *
 * The bare-flag acknowledgement is defensible only because every caller is a human at the keyboard
 * (see `parseFactCheckAcknowledgement`). This asserts on the route's URL PATH rather than on its
 * module graph: nothing in production imports a `route.ts` — Next invokes handlers through the
 * router, and the only caller reaches this one by fetching a URL string. An import walk would be
 * true by construction and would stay green on the day an agent tool started calling the route.
 */
describe('rewrite-selection caller guard (KTD8, R10)', () => {
  const ROUTE_PATH_SEGMENT = 'rewrite-selection'
  const ALLOWED = [
    'src/app/api/content-feed/[id]/rewrite-selection/route.test.ts',
    'src/app/api/content-feed/[id]/rewrite-selection/route.ts',
    'src/components/content-display/TextArticleEditor.test.tsx',
    'src/components/content-display/TextArticleEditor.tsx',
  ]

  /**
   * Scanned from the REPO ROOT, not from `src`. A caller under `scripts/`, `worker/`, or a new
   * top-level directory reaches this route exactly as easily as one under `src`, and a guard that
   * cannot see them reports "human callers only" about a place it never looked. The ignore list is
   * build output and vendored code, which cannot be a caller we own.
   */
  const IGNORED_DIRS = new Set([
    'node_modules',
    '.next',
    '.git',
    'dist',
    'build',
    'coverage',
    '.vercel',
    '.worktrees',
    'worktrees',
  ])
  /** Any source form that can issue a fetch, not just the two this repo happens to use today. */
  const SCANNED_FILES = /\.(ts|tsx|js|jsx|mjs|cjs)$/

  /**
   * Absolute paths git IGNORES here, so a developer's local scratch — a snapshot of deleted files,
   * a scratch clone, anything named in `.gitignore` or the machine-local `.git/info/exclude` — can
   * never fail this guard. The guard asserts about THE REPO; a file git does not consider part of
   * the repo is not deployed, cannot be a caller, and is invisible to every other machine, so
   * tripping on one makes the suite red for exactly one person. Resolved to absolute paths, so a
   * scan rooted at a temp directory (the positive controls below) matches nothing and is unaffected.
   * Empty when git is unavailable — the guard then simply scans everything, as it did before.
   */
  const GIT_IGNORED: ReadonlySet<string> = (() => {
    try {
      const out = execFileSync(
        'git',
        ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z'],
        { cwd: process.cwd(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
      )
      return new Set(
        out.split('\0').filter(Boolean).map((rel) => path.resolve(process.cwd(), rel.replace(/\/$/, ''))),
      )
    } catch {
      return new Set<string>()
    }
  })()

  function filesReferencingRoutePath(root: string): string[] {
    const hits: string[] = []
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory() && IGNORED_DIRS.has(entry.name)) continue
        const full = path.join(dir, entry.name)
        if (GIT_IGNORED.has(full)) continue
        if (entry.isDirectory()) walk(full)
        else if (SCANNED_FILES.test(entry.name) && fs.readFileSync(full, 'utf8').includes(ROUTE_PATH_SEGMENT)) {
          hits.push(path.relative(process.cwd(), full))
        }
      }
    }
    walk(root)
    return hits.sort()
  }

  it('no file outside the pinned allowlist reaches the route', () => {
    expect(filesReferencingRoutePath(process.cwd())).toEqual(ALLOWED)
  })

  it('positive control: the scan covers a caller OUTSIDE src and in another source form', () => {
    // The two boundaries the guard used to be blind to, asserted together so neither can narrow
    // again silently. A guard is only as good as the ground it walks.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eng227-caller-guard-root-'))
    try {
      fs.mkdirSync(path.join(dir, 'scripts'))
      fs.writeFileSync(
        path.join(dir, 'scripts', 'dispatcher.mjs'),
        `await fetch('/api/content-feed/x/${ROUTE_PATH_SEGMENT}', { method: 'POST' })`,
      )
      fs.mkdirSync(path.join(dir, 'node_modules'))
      fs.writeFileSync(
        path.join(dir, 'node_modules', 'vendored.ts'),
        `fetch('/api/content-feed/x/${ROUTE_PATH_SEGMENT}')`,
      )
      // The script is seen; the vendored copy is correctly ignored.
      expect(filesReferencingRoutePath(dir)).toHaveLength(1)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('positive control: the scan finds a fixture that does reference the path', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eng227-caller-guard-'))
    try {
      fs.writeFileSync(
        path.join(dir, 'agent-tool.ts'),
        `await fetch('/api/content-feed/x/${ROUTE_PATH_SEGMENT}', { method: 'POST' })`,
      )
      fs.writeFileSync(path.join(dir, 'unrelated.ts'), 'export const noop = () => {}')
      // Exactly one of the two — proving the scan discriminates rather than matching everything.
      expect(filesReferencingRoutePath(dir)).toHaveLength(1)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
