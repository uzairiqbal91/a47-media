import { describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'

import {
  findVerifiedResearchSources,
  type ResearchWindowRequest,
  type TavilySearchOutcome,
  type WebSource,
} from '@/lib/ai/research-topic'
import { MAX_BATCH_BYTES, createByteBudget, type VerifiedSource } from '@/lib/ai/verify-sources'
import { MAX_CITED_SOURCES } from '@/lib/content/source-budget'
import type { RelevanceOutcome } from '@/lib/ai/source-quality'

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
    // ENG-276 — the paid scan reads this, not the excerpt. Clean by default.
    headSlice: excerpt,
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

/**
 * ENG-276 — the searched-slot target these tests run under.
 *
 * `MAX_CITED_SOURCES`, i.e. no pinned URLs, which is what every fixture here models. Named rather
 * than inlined because it is also the refill's TRIGGER: a fixture returning fewer survivors than
 * this now provokes a second search round, and a test that did not expect one would see an extra
 * `tavily` call it could not explain.
 */
const FILL_TARGET = MAX_CITED_SOURCES

/**
 * The quality gate's default behaviour in this file: everything is on topic.
 *
 * A STUB RATHER THAN THE REAL JUDGE, and required rather than defaulted on the deps type, so a test
 * that forgets it fails to compile instead of reaching OpenRouter over the network. The gate's own
 * behaviour is exercised in the ENG-276 block at the bottom of this file, which overrides it.
 */
const judgeRelevance = vi.fn(async (): Promise<RelevanceOutcome> => ({ verdict: 'on_topic', score: 9 }))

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
      'query', 'topic', budget, 'current_news', noWindow(), DEADLINE, FILL_TARGET, { tavily, grok, verify, judgeRelevance },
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
      'query', 'topic', createByteBudget(), 'current_news', noWindow(), DEADLINE, FILL_TARGET, { tavily, grok, verify, judgeRelevance },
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
      'query', 'topic', createByteBudget(), 'current_news', noWindow(), DEADLINE, FILL_TARGET, { tavily, grok, verify, judgeRelevance },
    )

    expect(result).toMatchObject({ verified: [], hadDefinitiveVerdict: true })
  })

  it('preserves Tavily zero-survivor evidence when the Grok call itself fails', async () => {
    const tavilyCandidate = candidate('tavily')
    const result = await findVerifiedResearchSources(
      'query', 'topic', createByteBudget(), 'current_news', noWindow(), DEADLINE,
      FILL_TARGET,
      {
        judgeRelevance,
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
      'query', 'topic', createByteBudget(), 'evergreen', noWindow(), DEADLINE, FILL_TARGET, { tavily, grok, verify, judgeRelevance },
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
      'query', 'topic', createByteBudget(), 'current_news', noWindow(), DEADLINE, FILL_TARGET, { tavily, grok, verify, judgeRelevance },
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
      'q', 't', createByteBudget(), 'current_news', window48h(), DEADLINE, FILL_TARGET,
      { tavily: windowed, grok: vi.fn(), verify, judgeRelevance },
    )
    // NOW is 18 August; a 48-hour window opens on the 16th.
    expect(windowed.mock.calls[0][2]).toMatchObject({ startDate: '2026-08-16' })

    const unwindowed = vi.fn().mockResolvedValue(found([candidate('tavily')]))
    await findVerifiedResearchSources(
      'q', 't', createByteBudget(), 'evergreen', noWindow(), DEADLINE, FILL_TARGET,
      { tavily: unwindowed, grok: vi.fn(), verify, judgeRelevance },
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
      'q', 't', createByteBudget(), 'current_news', window48h(), DEADLINE, FILL_TARGET,
      { tavily, grok: vi.fn(), verify, judgeRelevance },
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
      'q', 't', createByteBudget(), 'current_news', window48h(), DEADLINE, FILL_TARGET,
      { tavily, grok: vi.fn().mockResolvedValue(null), verify, judgeRelevance },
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
      'q', 't', createByteBudget(), 'current_news', window48h(), Date.now() - 1, FILL_TARGET,
      { tavily, grok: vi.fn().mockResolvedValue(null), verify, judgeRelevance },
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
      'q', 't', createByteBudget(), 'current_news', window48h(), Date.now() + 5_000, FILL_TARGET,
      { tavily: vi.fn().mockResolvedValue(found([only])), grok: vi.fn(), verify, judgeRelevance },
    )

    const args = verify.mock.calls[0][0]
    expect(args.signal).toBeInstanceOf(AbortSignal)
    // A deadline tighter than the default per-source timeout must shrink it, not be ignored.
    expect(args.perSourceTimeoutMs).toBeLessThanOrEqual(5_000)
  })

  it('reports the ladder as exhausted when even the unbounded rung finds nothing', async () => {
    const tavily = vi.fn().mockResolvedValue(emptyWindow())

    const result = await findVerifiedResearchSources(
      'q', 't', createByteBudget(), 'current_news', window48h(), DEADLINE, FILL_TARGET,
      { tavily, grok: vi.fn().mockResolvedValue(null), verify: vi.fn(), judgeRelevance },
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
      'q', 't', createByteBudget(), 'current_news', window48h(), DEADLINE, FILL_TARGET,
      { tavily: vi.fn().mockResolvedValue(emptyWindow()), grok, verify: vi.fn(), judgeRelevance },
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
      FILL_TARGET,
      {
        judgeRelevance,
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
      FILL_TARGET,
      {
        judgeRelevance,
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
      'q', 't', createByteBudget(), 'current_news', window48h(), DEADLINE, FILL_TARGET,
      { tavily, grok, verify: vi.fn(), judgeRelevance },
    )

    expect(tavily).toHaveBeenCalledOnce()
    expect(grok).toHaveBeenCalledOnce()
    expect(result.window).toMatchObject({ effectiveDays: 2, widened: false })
  })
})

// ═══════════════════════════════════════════════════════════════════════════════════════════════
// ENG-276 U2 — the source quality gate in the live pipeline (R3, R5, R6, R12 / KTD4, KTD5, KTD8)
// ═══════════════════════════════════════════════════════════════════════════════════════════════

describe('ENG-276 U2 — the quality gate between verify and ranking', () => {
  /** A survivor whose head slice carries a paid-placement notice the excerpt does not. */
  const paidSurvivor = (source: WebSource): VerifiedSource => ({
    ...survivor(source),
    headSlice: `This is a paid press release. Contact the press release distributor directly. ${source.title}`,
  })

  /** A judge driven by a URL → verdict table, so each fixture states exactly what it means. */
  const judgeByUrl = (table: Record<string, RelevanceOutcome>) =>
    vi.fn(async ({ excerpt }: { excerpt: string }): Promise<RelevanceOutcome> => {
      // The excerpts embed their source's title, which is how a per-source verdict is addressed here
      // without the judge stub needing a URL it is never given (the judge reads the BODY only).
      const hit = Object.entries(table).find(([key]) => excerpt.includes(key))
      return hit ? hit[1] : { verdict: 'on_topic', score: 9 }
    })

  it('AE1 — an OFF-TOPIC searched source is absent from survivors and present in `dropped`', async () => {
    const junk = candidate('junk')
    const good = candidate('good')
    const tavily = vi.fn().mockResolvedValue(found([junk, good]))
    const verify = vi.fn().mockResolvedValue({
      verified: [survivor(junk), survivor(good)], rejected: [], outage: false,
    })

    const result = await findVerifiedResearchSources(
      'q', 't', createByteBudget(), 'current_news', noWindow(), DEADLINE, FILL_TARGET,
      {
        tavily,
        grok: vi.fn(),
        verify,
        judgeRelevance: judgeByUrl({ 'junk result': { verdict: 'off_topic', score: 0 } }),
      },
    )

    expect(result.verified.map((s) => s.candidate.url)).toEqual([good.url])
    expect(result.quality.dropped).toEqual([
      { url: junk.url, provider: 'tavily', reason: 'off_topic' },
    ])
  })

  it('AE2 — a paid placement is blocked on a NON-WIRE host, and on its head slice not its excerpt', async () => {
    // `finance.yahoo.com` is not on `PRESS_RELEASE_HOSTS`, so the structural penalty never fires and
    // the ranking alone would have carried this page straight into the cited set.
    const paid: WebSource = { title: 'broker study', url: 'https://finance.yahoo.com/markets/x' }
    const tavily = vi.fn().mockResolvedValue(found([paid]))
    const verify = vi.fn().mockResolvedValue({
      verified: [paidSurvivor(paid)], rejected: [], outage: false,
    })
    // Maximally ON TOPIC — the audited shape. Blocking it was never a relevance problem.
    const judge = vi.fn(async (): Promise<RelevanceOutcome> => ({ verdict: 'on_topic', score: 10 }))

    const result = await findVerifiedResearchSources(
      'q', 't', createByteBudget(), 'current_news', noWindow(), DEADLINE, FILL_TARGET,
      { tavily, grok: vi.fn().mockResolvedValue(null), verify, judgeRelevance: judge },
    )

    expect(result.verified).toHaveLength(0)
    expect(result.quality.dropped).toEqual([
      { url: paid.url, provider: 'tavily', reason: 'paid_placement' },
    ])
    // The judge is not even consulted on a paid hit — the scan is deterministic and decides alone.
    expect(judge).not.toHaveBeenCalled()
  })

  it('AE7 — a judge FAILURE keeps the source and marks it unchecked, never drops it', async () => {
    const only = candidate('tavily')
    const tavily = vi.fn().mockResolvedValue(found([only]))
    const verify = vi.fn().mockResolvedValue({
      verified: [survivor(only)], rejected: [], outage: false,
    })

    const result = await findVerifiedResearchSources(
      'q', 't', createByteBudget(), 'current_news', noWindow(), DEADLINE, FILL_TARGET,
      {
        tavily,
        grok: vi.fn(),
        verify,
        judgeRelevance: vi.fn(async (): Promise<RelevanceOutcome> => ({
          verdict: 'judge_failed', score: null,
        })),
      },
    )

    expect(result.verified.map((s) => s.candidate.url)).toEqual([only.url])
    expect(result.verified[0].relevance).toEqual({ verdict: 'judge_failed', score: null })
    expect(result.quality.dropped).toEqual([])
  })

  it('a THROWN gate keeps the source too — the keep-and-mark rule holds all the way down', async () => {
    const only = candidate('tavily')
    const result = await findVerifiedResearchSources(
      'q', 't', createByteBudget(), 'current_news', noWindow(), DEADLINE, FILL_TARGET,
      {
        tavily: vi.fn().mockResolvedValue(found([only])),
        grok: vi.fn(),
        verify: vi.fn().mockResolvedValue({ verified: [survivor(only)], rejected: [], outage: false }),
        judgeRelevance: vi.fn().mockRejectedValue(new Error('OpenRouter is down')),
      },
    )
    expect(result.verified).toHaveLength(1)
    expect(result.verified[0].relevance.verdict).toBe('judge_failed')
  })

  it('KTD4 — the GROK FALLBACK\'s survivors pass through the same gate, with the provider recorded', async () => {
    // The failure this guards: a gate wired at the Tavily call site alone leaves the fallback
    // ungated, and nothing about the run looks different.
    const tavilyCandidate = candidate('tavily')
    const grokCandidate = candidate('grok')
    const verify = vi.fn()
      .mockResolvedValueOnce({ verified: [], rejected: [], outage: false })
      .mockResolvedValueOnce({ verified: [survivor(grokCandidate)], rejected: [], outage: false })

    const result = await findVerifiedResearchSources(
      'q', 't', createByteBudget(), 'current_news', noWindow(), DEADLINE, FILL_TARGET,
      {
        tavily: vi.fn().mockResolvedValue(found([tavilyCandidate])),
        grok: vi.fn().mockResolvedValue([grokCandidate]),
        verify,
        judgeRelevance: vi.fn(async (): Promise<RelevanceOutcome> => ({ verdict: 'off_topic', score: 0 })),
      },
    )

    expect(result.verified).toHaveLength(0)
    expect(result.quality.dropped).toEqual([
      { url: grokCandidate.url, provider: 'grok', reason: 'off_topic' },
    ])
  })

  it('the gate reads the SAME excerpt the writer will read, not a second fetch of the page', async () => {
    const only = candidate('tavily')
    const sv = survivor(only)
    // Typed with its argument, so `judge.mock.calls[0][0]` is the args object rather than `never`.
    const judge = vi.fn(async (_args: { excerpt: string; topic: string; deadlineAt: number }):
      Promise<RelevanceOutcome> => ({ verdict: 'on_topic', score: 9 }))
    await findVerifiedResearchSources(
      'q', 'the requested topic', createByteBudget(), 'current_news', noWindow(), DEADLINE, FILL_TARGET,
      {
        tavily: vi.fn().mockResolvedValue(found([only])),
        grok: vi.fn(),
        verify: vi.fn().mockResolvedValue({ verified: [sv], rejected: [], outage: false }),
        judgeRelevance: judge,
      },
    )
    expect(judge.mock.calls[0][0]).toMatchObject({ excerpt: sv.excerpt, topic: 'the requested topic' })
  })

  it('KTD7 — a wire-host survivor is labelled `press_release`; an ordinary one carries no label', async () => {
    const wire: WebSource = { title: 'company announcement', url: 'https://www.prnewswire.com/news/x' }
    const ordinary = candidate('reuters')
    const result = await findVerifiedResearchSources(
      'q', 't', createByteBudget(), 'current_news', noWindow(), DEADLINE, FILL_TARGET,
      {
        tavily: vi.fn().mockResolvedValue(found([wire, ordinary])),
        grok: vi.fn(),
        verify: vi.fn().mockResolvedValue({
          verified: [survivor(wire), survivor(ordinary)], rejected: [], outage: false,
        }),
        judgeRelevance,
      },
    )
    const byUrl = new Map(result.verified.map((s) => [s.candidate.url, s]))
    expect(byUrl.get(wire.url)?.sourceClass).toBe('press_release')
    expect(byUrl.get(ordinary.url)?.sourceClass).toBeUndefined()
  })
})

describe('ENG-276 U5 — the thin-evidence refill (R8 / KTD9)', () => {
  const two = (prefix: string) => [candidate(`${prefix}a`), candidate(`${prefix}b`)]

  it('AE5 — blocks below the fill target trigger ONE more search, and its results are gated too', async () => {
    const [junk, good] = two('round1')
    const [refillJunk, refillGood] = two('round2')
    const tavily = vi.fn()
      .mockResolvedValueOnce(found([junk, good]))
      .mockResolvedValue(found([refillJunk, refillGood]))
    const verify = vi.fn()
      .mockResolvedValueOnce({ verified: [survivor(junk), survivor(good)], rejected: [], outage: false })
      .mockResolvedValueOnce({
        verified: [survivor(refillJunk), survivor(refillGood)], rejected: [], outage: false,
      })

    const result = await findVerifiedResearchSources(
      'q', 't', createByteBudget(), 'evergreen', noWindow(), DEADLINE, FILL_TARGET,
      {
        tavily,
        grok: vi.fn(),
        verify,
        judgeRelevance: vi.fn(async ({ excerpt }: { excerpt: string }): Promise<RelevanceOutcome> => (
          excerpt.includes('round1a result') || excerpt.includes('round2a result')
            ? { verdict: 'off_topic', score: 0 }
            : { verdict: 'on_topic', score: 9 }
        )),
      },
    )

    expect(tavily).toHaveBeenCalledTimes(2)
    expect(result.quality.refillRan).toBe(true)
    // Both rounds' junk was removed — the refill did not smuggle past the gate that thinned the set.
    expect(result.verified.map((s) => s.candidate.url)).toEqual([good.url, refillGood.url])
    expect(result.quality.dropped.map((d) => d.url)).toEqual([junk.url, refillJunk.url])
  })

  it('the UNWINDOWED refill asks for MORE RESULTS — the plan\'s open question, resolved', async () => {
    // With no window there is no next ladder rung, and re-running the identical query returns only
    // pages the shared dedupe set already excludes. Depth of result set is the one axis that yields
    // new candidates without relaxing the score floor or the window.
    const [junk, good] = two('r')
    const tavily = vi.fn()
      .mockResolvedValueOnce(found([junk, good]))
      .mockResolvedValue(found([]))
    const result = await findVerifiedResearchSources(
      'q', 't', createByteBudget(), 'evergreen', noWindow(), DEADLINE, FILL_TARGET,
      {
        tavily,
        grok: vi.fn(),
        verify: vi.fn().mockResolvedValue({
          verified: [survivor(junk), survivor(good)], rejected: [], outage: false,
        }),
        judgeRelevance: vi.fn(async ({ excerpt }: { excerpt: string }): Promise<RelevanceOutcome> => (
          excerpt.includes('ra result') ? { verdict: 'off_topic', score: 0 } : { verdict: 'on_topic', score: 9 }
        )),
      },
    )
    expect(result.quality.refillRan).toBe(true)
    // First round asked for the shipped default (unset); the refill asks for more.
    expect(tavily.mock.calls[0][2].maxResults).toBeUndefined()
    expect(tavily.mock.calls[1][2].maxResults).toBeGreaterThan(8)
    // And it did NOT relax the two controls the gate depends on.
    expect(tavily.mock.calls[1][2].startDate).toBe(tavily.mock.calls[0][2].startDate)
    expect(tavily.mock.calls[1][2].scoreFloor).toBe(tavily.mock.calls[0][2].scoreFloor)
  })

  it('a WINDOWED refill climbs the ladder\'s own next rung, never a relaxed window', async () => {
    const [junk, good] = two('w')
    const tavily = vi.fn()
      .mockResolvedValueOnce(found([junk, good]))
      .mockResolvedValue(found([]))
    await findVerifiedResearchSources(
      'q', 't', createByteBudget(), 'current_news', window48h(), DEADLINE, FILL_TARGET,
      {
        tavily,
        grok: vi.fn(),
        verify: vi.fn().mockResolvedValue({
          verified: [survivor(junk), survivor(good)], rejected: [], outage: false,
        }),
        judgeRelevance: vi.fn(async ({ excerpt }: { excerpt: string }): Promise<RelevanceOutcome> => (
          excerpt.includes('wa result') ? { verdict: 'off_topic', score: 0 } : { verdict: 'on_topic', score: 9 }
        )),
      },
    )
    // 48h opened on the 16th; the next rung is 7 days, which opens on the 11th.
    expect(tavily.mock.calls[0][2].startDate).toBe('2026-08-16')
    expect(tavily.mock.calls[1][2].startDate).toBe('2026-08-11')
  })

  it('no budget left → NO refill, but the drops are still reported', async () => {
    const [junk, good] = two('b')
    const budget = createByteBudget()
    const tavily = vi.fn().mockResolvedValue(found([junk, good]))
    // The FIRST round spends the whole batch budget, exactly as a real `verifySources` pass does when
    // its fetches are large. Pre-exhausting the budget instead would stop the ladder before it
    // verified anything, so nothing would be dropped and the test would prove the wrong thing.
    const verify = vi.fn(async () => {
      budget.used = MAX_BATCH_BYTES
      return { verified: [survivor(junk), survivor(good)], rejected: [], outage: false }
    })

    const result = await findVerifiedResearchSources(
      'q', 't', budget, 'evergreen', noWindow(), DEADLINE, FILL_TARGET,
      {
        tavily,
        grok: vi.fn(),
        verify,
        judgeRelevance: vi.fn(async ({ excerpt }: { excerpt: string }): Promise<RelevanceOutcome> => (
          excerpt.includes('ba result') ? { verdict: 'off_topic', score: 0 } : { verdict: 'on_topic', score: 9 }
        )),
      },
    )
    expect(result.quality.refillRan).toBe(false)
    expect(result.quality.refillSkippedNoBudget).toBe(true)
    expect(result.quality.dropped).toHaveLength(1)
  })

  it('a thin set with NO drops does not refill — ENG-335\'s ladder semantics are untouched', async () => {
    // A quiet news day is not a defect this gate should spend the deadline on. The trigger is R8's:
    // BLOCKING left the set short, not the world being small.
    const only = candidate('tavily')
    const tavily = vi.fn().mockResolvedValue(found([only]))
    const result = await findVerifiedResearchSources(
      'q', 't', createByteBudget(), 'evergreen', noWindow(), DEADLINE, FILL_TARGET,
      {
        tavily,
        grok: vi.fn(),
        verify: vi.fn().mockResolvedValue({ verified: [survivor(only)], rejected: [], outage: false }),
        judgeRelevance,
      },
    )
    expect(tavily).toHaveBeenCalledTimes(1)
    expect(result.quality.refillRan).toBe(false)
    expect(result.quality.refillSkippedNoBudget).toBe(false)
  })

  it('a FULL post-gate set does not refill even when the gate dropped something (AE6)', async () => {
    const kept = Array.from({ length: MAX_CITED_SOURCES }, (_, i) => candidate(`keep${i}`))
    const junk = candidate('junk')
    const tavily = vi.fn().mockResolvedValue(found([...kept, junk]))
    const result = await findVerifiedResearchSources(
      'q', 't', createByteBudget(), 'evergreen', noWindow(), DEADLINE, FILL_TARGET,
      {
        tavily,
        grok: vi.fn(),
        verify: vi.fn().mockResolvedValue({
          verified: [...kept, junk].map(survivor), rejected: [], outage: false,
        }),
        judgeRelevance: vi.fn(async ({ excerpt }: { excerpt: string }): Promise<RelevanceOutcome> => (
          excerpt.includes('junk result') ? { verdict: 'off_topic', score: 0 } : { verdict: 'on_topic', score: 9 }
        )),
      },
    )
    expect(tavily).toHaveBeenCalledTimes(1)
    expect(result.quality.refillRan).toBe(false)
    // The drop is still reported — that is R11's whole point.
    expect(result.quality.dropped).toHaveLength(1)
  })
})
