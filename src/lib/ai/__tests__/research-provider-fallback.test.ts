import { describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'

import {
  findVerifiedResearchSources,
  type ResearchWindowRequest,
  type TavilySearchOutcome,
  type WebSource,
} from '@/lib/ai/research-topic'
import { MAX_BATCH_BYTES, createByteBudget, type VerifiedSource } from '@/lib/ai/verify-sources'

const candidate = (provider: string, published?: string): WebSource => ({
  title: `${provider} result`,
  url: `https://${provider}.example/story`,
  ...(published ? { published_date: published } : {}),
})

const survivor = (source: WebSource): VerifiedSource => {
  const excerpt = `${source.title} substantiates the requested topic.`
  return {
    candidate: source,
    finalUrl: source.url,
    excerpt,
    excerptHash: createHash('sha256').update(excerpt).digest('hex'),
    excerptVersion: 2,
    score: 9,
  }
}

/**
 * A fixed instant so every date bound in this file is exact rather than "roughly now".
 *
 * The DEADLINE is deliberately measured off the REAL clock, not off `NOW`: the ladder's budget gate
 * asks whether wall-clock time is left, so a deadline pinned to a fictional instant in the past would
 * make every test stop before its first judge call — which looks exactly like a broken ladder.
 */
const NOW = new Date('2026-08-18T04:00:00.000Z')
const DEADLINE = Date.now() + 120_000

/** The 48-hour window "the latest X" produces, as `findVerifiedResearchSources` receives it. */
const window48h = (overrides: Partial<ResearchWindowRequest> = {}): ResearchWindowRequest => ({
  requestedDays: 2,
  effectiveDays: 2,
  timezone: 'UTC',
  now: NOW,
  ...overrides,
})

/** No window at all — the evergreen case. */
const noWindow = (): ResearchWindowRequest => ({
  requestedDays: null,
  effectiveDays: null,
  timezone: 'UTC',
  now: NOW,
})

const found = (sources: WebSource[]): TavilySearchOutcome => ({ sources, status: 'ok' })
const emptyWindow = (): TavilySearchOutcome => ({ sources: null, status: 'empty' })
const providerDown = (): TavilySearchOutcome => ({ sources: null, status: 'unavailable' })

describe('research provider verification-aware fallback', () => {
  it('calls Grok when Tavily returns candidates but none survive verification', async () => {
    const tavilyCandidate = candidate('tavily')
    const grokCandidate = candidate('grok')
    const tavily = vi.fn().mockResolvedValue(found([tavilyCandidate]))
    const grok = vi.fn().mockResolvedValue([grokCandidate])
    const verify = vi.fn()
      .mockResolvedValueOnce({
        verified: [],
        rejected: [{
          url: tavilyCandidate.url,
          finalUrl: tavilyCandidate.url,
          reason: 'does_not_support',
          httpStatus: 200,
        }],
        outage: false,
      })
      .mockResolvedValueOnce({
        verified: [survivor(grokCandidate)],
        rejected: [],
        outage: false,
      })

    const budget = createByteBudget()
    const result = await findVerifiedResearchSources(
      'query', 'topic', budget, 'current_news', noWindow(), DEADLINE, { tavily, grok, verify },
    )

    expect(grok).toHaveBeenCalledOnce()
    expect(result.verified.map((item) => item.candidate.url)).toEqual([grokCandidate.url])
    expect(result.hadDefinitiveVerdict).toBe(true)
    expect(verify).toHaveBeenNthCalledWith(1, expect.objectContaining({ budget }))
    expect(verify).toHaveBeenNthCalledWith(2, expect.objectContaining({ budget }))
  })

  it('does not call Grok when Tavily has a verified survivor', async () => {
    const tavilyCandidate = candidate('tavily')
    const tavily = vi.fn().mockResolvedValue(found([tavilyCandidate]))
    const grok = vi.fn()
    const verify = vi.fn().mockResolvedValue({
      verified: [survivor(tavilyCandidate)],
      rejected: [],
      outage: false,
    })

    const result = await findVerifiedResearchSources(
      'query', 'topic', createByteBudget(), 'current_news', noWindow(), DEADLINE, { tavily, grok, verify },
    )

    expect(grok).not.toHaveBeenCalled()
    expect(result.verified).toHaveLength(1)
  })

  it('distinguishes a real zero-survivor verdict from a total backend outage', async () => {
    const tavilyCandidate = candidate('tavily')
    const tavily = vi.fn().mockResolvedValue(found([tavilyCandidate]))
    const grok = vi.fn().mockResolvedValue(null)
    const verify = vi.fn().mockResolvedValue({
      verified: [],
      rejected: [{
        url: tavilyCandidate.url,
        finalUrl: tavilyCandidate.url,
        reason: 'does_not_support',
        httpStatus: 200,
      }],
      outage: false,
    })

    const result = await findVerifiedResearchSources(
      'query', 'topic', createByteBudget(), 'current_news', noWindow(), DEADLINE, { tavily, grok, verify },
    )

    expect(result).toMatchObject({ verified: [], hadDefinitiveVerdict: true })
  })

  it('preserves Tavily zero-survivor evidence when the Grok call itself fails', async () => {
    const tavilyCandidate = candidate('tavily')
    const result = await findVerifiedResearchSources(
      'query', 'topic', createByteBudget(), 'current_news', noWindow(), DEADLINE,
      {
        tavily: vi.fn().mockResolvedValue(found([tavilyCandidate])),
        grok: vi.fn().mockRejectedValue(new Error('missing OPENROUTER_API_KEY')),
        verify: vi.fn().mockResolvedValue({
          verified: [],
          rejected: [{
            url: tavilyCandidate.url,
            finalUrl: tavilyCandidate.url,
            reason: 'does_not_support',
            httpStatus: 200,
          }],
          outage: false,
        }),
      },
    )

    expect(result).toMatchObject({ verified: [], hadDefinitiveVerdict: true })
  })

  // The provider-fallback refactor arrived on a branch that predated research postures and had
  // 'news' + the score floor hardcoded. Nothing downstream would have thrown: an evergreen topic
  // would simply have been researched as breaking news. These pin the posture to each backend.
  it('researches an EVERGREEN topic as general, with no current-news score floor', async () => {
    const tavily = vi.fn().mockResolvedValue(found([candidate('tavily')]))
    const grok = vi.fn().mockResolvedValue(null)
    const verify = vi.fn().mockResolvedValue({ verified: [], rejected: [], outage: false })

    await findVerifiedResearchSources(
      'query', 'topic', createByteBudget(), 'evergreen', noWindow(), DEADLINE, { tavily, grok, verify },
    )

    expect(tavily).toHaveBeenCalledWith('query', 'general', expect.objectContaining({ includeRawContent: true }))
    expect(tavily.mock.calls[0][2]).not.toHaveProperty('scoreFloor')
    expect(grok).toHaveBeenCalledWith('query', expect.objectContaining({ posture: 'evergreen' }))
  })

  it('researches a CURRENT_NEWS topic as news, with the score floor and the news posture', async () => {
    const tavily = vi.fn().mockResolvedValue(found([candidate('tavily')]))
    const grok = vi.fn().mockResolvedValue(null)
    const verify = vi.fn().mockResolvedValue({ verified: [], rejected: [], outage: false })

    await findVerifiedResearchSources(
      'query', 'topic', createByteBudget(), 'current_news', noWindow(), DEADLINE, { tavily, grok, verify },
    )

    expect(tavily).toHaveBeenCalledWith('query', 'news', expect.objectContaining({ scoreFloor: expect.any(Number) }))
    expect(grok).toHaveBeenCalledWith('query', expect.objectContaining({ posture: 'current_news' }))
  })
})

describe('the date bound and the widening ladder (ENG-335 U3 / R5, R6)', () => {
  it('sends start_date when a window binds and omits the key entirely when none does', async () => {
    const verify = vi.fn().mockResolvedValue({
      verified: [survivor(candidate('tavily'))], rejected: [], outage: false,
    })

    const windowed = vi.fn().mockResolvedValue(found([candidate('tavily')]))
    await findVerifiedResearchSources(
      'q', 't', createByteBudget(), 'current_news', window48h(), DEADLINE,
      { tavily: windowed, grok: vi.fn(), verify },
    )
    // NOW is 18 August; a 48-hour window opens on the 16th.
    expect(windowed.mock.calls[0][2]).toMatchObject({ startDate: '2026-08-16' })

    const unwindowed = vi.fn().mockResolvedValue(found([candidate('tavily')]))
    await findVerifiedResearchSources(
      'q', 't', createByteBudget(), 'evergreen', noWindow(), DEADLINE,
      { tavily: unwindowed, grok: vi.fn(), verify },
    )
    expect(unwindowed.mock.calls[0][2].startDate).toBeNull()
  })

  it('AE2 — an empty window widens 48h → 7d → 30d and reports the widening with the newest date', async () => {
    const late = candidate('tavily', '2026-08-01T00:00:00.000Z')
    const tavily = vi.fn()
      .mockResolvedValueOnce(emptyWindow())
      .mockResolvedValueOnce(emptyWindow())
      .mockResolvedValueOnce(found([late]))
    const verify = vi.fn().mockResolvedValue({ verified: [survivor(late)], rejected: [], outage: false })

    const result = await findVerifiedResearchSources(
      'q', 't', createByteBudget(), 'current_news', window48h(), DEADLINE,
      { tavily, grok: vi.fn(), verify },
    )

    expect(tavily.mock.calls.map((call) => call[2].startDate)).toEqual([
      '2026-08-16', // 2 days
      '2026-08-11', // 7 days
      '2026-07-19', // 30 days
    ])
    expect(result.window).toMatchObject({
      requestedDays: 2,
      effectiveDays: 30,
      widened: true,
      newestSourceDate: '2026-08-01T00:00:00.000Z',
    })
    expect(result.verified).toHaveLength(1)
  })

  it('reuses a judge verdict — a URL rejected at one rung is never re-judged at a wider one', async () => {
    const first = candidate('one')
    const second = candidate('two')
    const tavily = vi.fn()
      .mockResolvedValueOnce(found([first]))
      .mockResolvedValueOnce(found([first, second]))
      .mockResolvedValue(emptyWindow())
    const verify = vi.fn().mockResolvedValue({ verified: [], rejected: [], outage: false })

    await findVerifiedResearchSources(
      'q', 't', createByteBudget(), 'current_news', window48h(), DEADLINE,
      { tavily, grok: vi.fn().mockResolvedValue(null), verify },
    )

    expect(verify.mock.calls[0][0].candidates.map((c: WebSource) => c.url)).toEqual([first.url])
    // The second rung re-found `first`; only `second` is fresh, so only `second` is paid for.
    expect(verify.mock.calls[1][0].candidates.map((c: WebSource) => c.url)).toEqual([second.url])
  })

  it('an elapsed deadline stops verification, still probes for the newest date, and does not 504', async () => {
    const dated = candidate('tavily', '2025-03-04T00:00:00.000Z')
    const tavily = vi.fn().mockResolvedValue(found([dated]))
    const verify = vi.fn().mockResolvedValue({ verified: [], rejected: [], outage: false })

    const result = await findVerifiedResearchSources(
      'q', 't', createByteBudget(), 'current_news', window48h(), Date.now() - 1,
      { tavily, grok: vi.fn().mockResolvedValue(null), verify },
    )

    // Nothing was verified — the budget said stop before the first judge call.
    expect(verify).not.toHaveBeenCalled()
    expect(result.window.stoppedEarly).toBe(true)
    // But the operator is still owed the date of the newest thing that exists, so a search-only,
    // unbounded probe ran. That is what turns "no sources" into "nothing since March 2025".
    expect(result.window.newestSourceDate).toBe('2025-03-04T00:00:00.000Z')
    expect(tavily.mock.calls.at(-1)?.[2].startDate).toBeNull()
  })

  it('threads the caller deadline into verification as an abort signal', async () => {
    const only = candidate('tavily')
    const verify = vi.fn().mockResolvedValue({ verified: [survivor(only)], rejected: [], outage: false })

    await findVerifiedResearchSources(
      'q', 't', createByteBudget(), 'current_news', window48h(), Date.now() + 5_000,
      { tavily: vi.fn().mockResolvedValue(found([only])), grok: vi.fn(), verify },
    )

    const args = verify.mock.calls[0][0]
    expect(args.signal).toBeInstanceOf(AbortSignal)
    // A deadline tighter than the default per-source timeout must shrink it, not be ignored.
    expect(args.perSourceTimeoutMs).toBeLessThanOrEqual(5_000)
  })

  it('reports the ladder as exhausted when even the unbounded rung finds nothing', async () => {
    const tavily = vi.fn().mockResolvedValue(emptyWindow())

    const result = await findVerifiedResearchSources(
      'q', 't', createByteBudget(), 'current_news', window48h(), DEADLINE,
      { tavily, grok: vi.fn().mockResolvedValue(null), verify: vi.fn() },
    )

    expect(tavily.mock.calls.at(-1)?.[2].startDate).toBeNull()
    expect(result.window).toMatchObject({
      effectiveDays: null,
      widened: true,
      ladderExhausted: true,
      newestSourceDate: null,
    })
  })
})

describe('the windowed fallback (ENG-335 U3 / R6, R9)', () => {
  it('carries the window into the Grok prompt as concrete dates', async () => {
    const grok = vi.fn().mockResolvedValue(null)

    await findVerifiedResearchSources(
      'q', 't', createByteBudget(), 'current_news', window48h(), DEADLINE,
      { tavily: vi.fn().mockResolvedValue(emptyWindow()), grok, verify: vi.fn() },
    )

    // The ladder ran to unbounded before falling back, so the fallback carries no bound either —
    // reporting a window the search did not actually run under would be the lie this ticket closes.
    expect(grok).toHaveBeenCalledWith('q', expect.objectContaining({ window: null }))
  })

  it('an exhausted byte budget stops the ladder at a BOUNDED rung, and the fallback is told that window', async () => {
    const grok = vi.fn().mockResolvedValue(null)
    const verify = vi.fn()
    // The pinned reads already spent the per-invocation cap, so there is nothing left to fetch with.
    const spentBudget = { used: MAX_BATCH_BYTES }

    const result = await findVerifiedResearchSources(
      'q', 't', spentBudget, 'current_news',
      window48h({ requestedDays: 365, effectiveDays: 365 }), DEADLINE,
      {
        tavily: vi.fn().mockResolvedValue(found([candidate('tavily')])),
        grok,
        verify,
      },
    )

    expect(verify).not.toHaveBeenCalled()
    expect(result.window).toMatchObject({ effectiveDays: 365, widened: false, stoppedEarly: true })
    // The fallback is told the window the search ACTUALLY reached, not the one it hoped to reach.
    expect(grok).toHaveBeenCalledWith('q', expect.objectContaining({
      window: { startDate: '2025-08-18', endDate: '2026-08-18' },
    }))
  })

  it('drops a DATED fallback result outside the window and keeps an UNDATED one (R9 exemption)', async () => {
    const stale = candidate('stale', '2024-01-01T00:00:00.000Z')
    const undated = candidate('undated')
    const verify = vi.fn().mockResolvedValue({ verified: [], rejected: [], outage: false })

    await findVerifiedResearchSources(
      'q', 't', createByteBudget(), 'current_news',
      window48h({ requestedDays: 365, effectiveDays: 365 }), DEADLINE,
      {
        tavily: vi.fn().mockResolvedValue(providerDown()),
        grok: vi.fn().mockResolvedValue([stale, undated]),
        verify,
      },
    )

    expect(verify.mock.calls.at(-1)?.[0].candidates.map((c: WebSource) => c.url)).toEqual([undated.url])
  })

  it('on a provider OUTAGE the fallback fires once, with no ladder', async () => {
    const tavily = vi.fn().mockResolvedValue(providerDown())
    const grok = vi.fn().mockResolvedValue(null)

    const result = await findVerifiedResearchSources(
      'q', 't', createByteBudget(), 'current_news', window48h(), DEADLINE,
      { tavily, grok, verify: vi.fn() },
    )

    expect(tavily).toHaveBeenCalledOnce()
    expect(grok).toHaveBeenCalledOnce()
    expect(result.window).toMatchObject({ effectiveDays: 2, widened: false })
  })
})
