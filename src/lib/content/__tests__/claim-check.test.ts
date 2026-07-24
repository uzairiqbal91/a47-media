/**
 * U8 — publish-time claim check tests.
 *
 * The claim check judges the shipping body against the PERSISTED verified excerpts (never a
 * re-fetch — KTD15), once per publish. These tests exercise the security-critical branches:
 *   - a wrong-outlet attribution is flagged (AE7 — the CBS-vs-NYPost production bug),
 *   - a fact no excerpt contains is flagged,
 *   - a body whose claims all map to an excerpt passes,
 *   - a judge failure BLOCKS (fail closed — KTD7),
 *   - a `creative` piece skips the check entirely (judge never called),
 *   - the kill switch disables the check (no-op, judge never called),
 *   - NO outbound fetch occurs during the check (global fetch spy).
 *
 * `judgeGrounded` is mocked so the branch logic is deterministic; `normalizeSources` stays REAL so
 * the excerpt/outlet carriage is exercised end to end.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { Source } from '@/lib/content/sources'

const judgeMock = vi.fn()
vi.mock('@/lib/ai/grounded-judge', async (orig) => {
  const actual = await orig<typeof import('@/lib/ai/grounded-judge')>()
  return { ...actual, judgeGrounded: (...a: unknown[]) => judgeMock(...a) }
})

import { checkClaims, CLAIM_CHECK_MODEL } from '@/lib/content/claim-check'

const SUPPORTED = { verdict: 'supported', score: 9, failed: false }
const UNSUPPORTED = { verdict: 'unsupported', score: 1, failed: false }
const UNCLEAR = { verdict: 'unclear', score: 5, failed: false }
const CLOSED = { verdict: 'unsupported', score: 0, failed: true }

/** A verified source set with real excerpts + outlet names, as persisted by U2/U3. */
const NYPOST_SOURCES: Source[] = [
  {
    url: 'https://nypost.com/2026/07/01/placenta-story',
    source_name: 'New York Post',
    excerpt: 'The hospital confirmed the incident occurred on Tuesday.',
    excerpt_hash: 'abc',
  },
]

let fetchSpy: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  judgeMock.mockReset()
  delete process.env.CLAIM_CHECK_ENABLED
  // Any real fetch during the claim check is a bug — KTD15 forbids a re-fetch on the publish path.
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
    throw new Error('no outbound fetch is allowed during the claim check')
  })
})

afterEach(() => {
  fetchSpy.mockRestore()
})

describe('checkClaims', () => {
  it('flags a claim attributed to an outlet NOT in the verified set (AE7 — CBS vs NY Post)', async () => {
    // The body credits CBS News, but the only verified outlet is the New York Post.
    judgeMock.mockResolvedValue(UNSUPPORTED)
    const r = await checkClaims({
      body: 'According to CBS News, the hospital confirmed the incident occurred on Tuesday.',
      sources: NYPOST_SOURCES,
      contentClass: 'factual',
    })
    expect(r.ok).toBe(false)
    expect(r.reason).toBeTruthy()
    expect(judgeMock).toHaveBeenCalledTimes(1)
  })

  it('flags a fact that no excerpt contains', async () => {
    judgeMock.mockResolvedValue(UNSUPPORTED)
    const r = await checkClaims({
      body: 'The hospital paid a $4 million settlement to the family.',
      sources: NYPOST_SOURCES,
      contentClass: 'factual',
    })
    expect(r.ok).toBe(false)
    expect(judgeMock).toHaveBeenCalledTimes(1)
  })

  it('passes when every claim maps to an excerpt', async () => {
    judgeMock.mockResolvedValue(SUPPORTED)
    const r = await checkClaims({
      body: 'The hospital confirmed the incident occurred on Tuesday.',
      sources: NYPOST_SOURCES,
      contentClass: 'factual',
    })
    expect(r.ok).toBe(true)
    expect(r.reason).toBeUndefined()
    expect(judgeMock).toHaveBeenCalledTimes(1)
  })

  it('blocks on an "unclear" verdict (does not pass on ambiguity)', async () => {
    judgeMock.mockResolvedValue(UNCLEAR)
    const r = await checkClaims({ body: 'body', sources: NYPOST_SOURCES, contentClass: 'factual' })
    expect(r.ok).toBe(false)
  })

  it('FAILS CLOSED — a judge fail-closed sentinel BLOCKS, does not pass', async () => {
    judgeMock.mockResolvedValue(CLOSED)
    const r = await checkClaims({ body: 'body', sources: NYPOST_SOURCES, contentClass: 'factual' })
    expect(r.ok).toBe(false)
    expect(r.reason).toBeTruthy()
  })

  it('FAILS CLOSED — a judge THROW BLOCKS, does not pass', async () => {
    judgeMock.mockRejectedValue(new Error('provider 503'))
    const r = await checkClaims({ body: 'body', sources: NYPOST_SOURCES, contentClass: 'factual' })
    expect(r.ok).toBe(false)
    expect(r.reason).toBeTruthy()
  })

  it('skips a creative-class piece entirely — judge never called', async () => {
    const r = await checkClaims({ body: 'body', sources: NYPOST_SOURCES, contentClass: 'creative' })
    expect(r.ok).toBe(true)
    expect(judgeMock).not.toHaveBeenCalled()
  })

  it('skips factual_unverified and NULL class — judge never called (the gate handles those)', async () => {
    expect((await checkClaims({ body: 'b', sources: NYPOST_SOURCES, contentClass: 'factual_unverified' })).ok).toBe(true)
    expect((await checkClaims({ body: 'b', sources: NYPOST_SOURCES, contentClass: null })).ok).toBe(true)
    expect(judgeMock).not.toHaveBeenCalled()
  })

  it('kill switch disabled → no-op (returns ok), judge never called', async () => {
    process.env.CLAIM_CHECK_ENABLED = 'false'
    const r = await checkClaims({ body: 'body', sources: NYPOST_SOURCES, contentClass: 'factual' })
    expect(r.ok).toBe(true)
    expect(judgeMock).not.toHaveBeenCalled()
  })

  it('no-ops when the factual piece carries no verified excerpts — judge never called', async () => {
    const noExcerpt: Source[] = [{ url: 'https://nypost.com/x', source_name: 'New York Post' }]
    const r = await checkClaims({ body: 'body', sources: noExcerpt, contentClass: 'factual' })
    expect(r.ok).toBe(true)
    expect(judgeMock).not.toHaveBeenCalled()
  })

  it('no-ops on an empty body — judge never called', async () => {
    const r = await checkClaims({ body: '   ', sources: NYPOST_SOURCES, contentClass: 'factual' })
    expect(r.ok).toBe(true)
    expect(judgeMock).not.toHaveBeenCalled()
  })

  it('makes NO outbound fetch during the check (KTD15)', async () => {
    judgeMock.mockResolvedValue(SUPPORTED)
    await checkClaims({ body: 'body', sources: NYPOST_SOURCES, contentClass: 'factual' })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('puts excerpts+outlet in the UNTRUSTED slot, the body in the WRAPPED checkedText slot (NOT the question), and marks outlets meaningful', async () => {
    judgeMock.mockResolvedValue(SUPPORTED)
    await checkClaims({ body: 'THE BODY TEXT', sources: NYPOST_SOURCES, contentClass: 'factual' })
    const arg = judgeMock.mock.calls[0][0]
    // Excerpt + outlet ride the wrapped/untrusted slot (attacker-influenced page text).
    expect(arg.untrustedText).toContain('New York Post')
    expect(arg.untrustedText).toContain('The hospital confirmed the incident occurred on Tuesday.')
    // The semi-trusted body rides its OWN nonce-wrapped slot (injection isolation), NOT the question.
    expect(arg.checkedText).toBe('THE BODY TEXT')
    expect(String(arg.question ?? '')).not.toContain('THE BODY TEXT')
    // Outlet labels are declared MEANINGFUL so the judge is not told "outlets none matter" (AE7 fix).
    expect(arg.considerSourceLabels).toBe(true)
    // Default model is the stronger Sonnet (KTD10).
    expect(arg.model).toBe(CLAIM_CHECK_MODEL)
    expect(CLAIM_CHECK_MODEL).toBe('anthropic/claude-sonnet-4.5')
  })

  it('honors a model override', async () => {
    judgeMock.mockResolvedValue(SUPPORTED)
    await checkClaims({ body: 'b', sources: NYPOST_SOURCES, contentClass: 'factual', model: 'anthropic/claude-haiku-4.5' })
    expect(judgeMock.mock.calls[0][0].model).toBe('anthropic/claude-haiku-4.5')
  })
})
