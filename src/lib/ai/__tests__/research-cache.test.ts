/**
 * ENG-442 — the research-reuse rule.
 *
 * The classifier cases below are REAL PRODUCTION TOPIC STRINGS, taken from the run that measured this
 * rule (`scripts/eng442-research-dedupe-measure.ts`, 781 rows / 294 judged pairs). They are the
 * fixtures the 97%-correct number was computed over, so a change that breaks one of them is a change
 * that invalidates the measurement — which is exactly what this file exists to catch.
 *
 * Each `notCacheable` string was judged NOT reusable in that run despite scoring 0.94–1.00 similarity
 * against its own repeat. That is the whole finding: similarity does not decide this, and a future
 * "simplification" that drops the sweep or beat test would score 43–48% correct, not 97%.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  isGenericSweep,
  isStandingBeat,
  isResearchCacheable,
  findReusableResearch,
  claimResearchServe,
  RESEARCH_REUSE_MIN_SIMILARITY,
  RESEARCH_REUSE_WINDOW_HOURS,
} from '../research-cache'

vi.mock('../embeddings', () => ({
  generateEmbedding: vi.fn(async () => new Array(1536).fill(0.1)),
}))
const { generateEmbedding } = await import('../embeddings')

describe('the measured classifier', () => {
  const sweeps = [
    'biggest news today August 30 2026',
    'major tech business news August 2026',
    'top breaking news stories August 2026',
    'biggest business and tech news today',
    'trending entertainment industry news social media',
  ]
  const beats = [
    'MENA fintech news funding investment regulatory developments',
    'South Asia diplomatic relations regional developments',
    'US blue chip stock market movements Dow Jones S&P 500 recent trading',
    'Pakistan cricket team upcoming matches schedule',
  ]
  // Every one of these was judged REUSABLE against its own repeat in the measured run.
  const events = [
    'Loke resignation as Negri Sembilan DAP chief',
    'US Federal Reserve interest rate decision August 2026',
    'Tesla vehicle recall in China',
    'Morgan Rogers £117m transfer from Aston Villa to Chelsea British record',
    'Elliot Anderson £116m Manchester City transfer Nottingham Forest Newcastle PSR financial rules',
    'Etched AI chip startup $21 billion valuation funding round Jane Street',
    'How Dubai Became One of the World\'s Largest Gold Trading Hubs',
  ]

  it.each(sweeps)('treats %j as a sweep, never reusable', (topic) => {
    expect(isGenericSweep(topic)).toBe(true)
    expect(isResearchCacheable(topic)).toBe(false)
  })

  it.each(beats)('treats %j as a standing beat, never reusable', (topic) => {
    expect(isStandingBeat(topic)).toBe(true)
    expect(isResearchCacheable(topic)).toBe(false)
  })

  it.each(events)('treats %j as an event, reusable', (topic) => {
    expect(isResearchCacheable(topic)).toBe(true)
  })

  it('an event word rescues an ask that also carries a beat noun', () => {
    // The pair that shows the two lists are doing different jobs, not the same job twice.
    expect(isResearchCacheable('Federal Reserve interest rate decision August 2026')).toBe(true)
    expect(isResearchCacheable('Federal Reserve interest rate policy developments')).toBe(false)
  })

  it('an empty topic is not reusable — there is nothing to match on', () => {
    expect(isResearchCacheable('')).toBe(false)
    expect(isResearchCacheable('   ')).toBe(false)
  })
})

/** A `SupabaseClient` stub carrying only what the module actually calls. */
function stubClient(over: {
  rpc?: unknown
  newsRow?: unknown
  serveResult?: { data: unknown; error: unknown }
} = {}) {
  return {
    rpc: vi.fn(async () => over.rpc ?? { data: [], error: null }),
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({ maybeSingle: vi.fn(async () => over.newsRow ?? { data: null, error: null }) })),
      })),
      upsert: vi.fn(() => ({
        select: vi.fn(async () => over.serveResult ?? { data: [{ news_id: 'n1' }], error: null }),
      })),
    })),
  } as never
}

describe('findReusableResearch fails toward a fresh search', () => {
  beforeEach(() => vi.mocked(generateEmbedding).mockResolvedValue(new Array(1536).fill(0.1)))

  it('never queries at all for a sweep or a beat', async () => {
    const client = stubClient()
    const got = await findReusableResearch({
      topic: 'biggest news today',
      posture: 'current_news',
      actorUserId: 'u1',
      serviceClient: client,
    })
    expect(got).toBeNull()
    // The point is not just the null — it is that an uncacheable ask costs nothing. A version that
    // embedded first and filtered after would pay for an embedding on 43% of all research calls.
    expect(generateEmbedding).not.toHaveBeenCalled()
    expect((client as unknown as { rpc: ReturnType<typeof vi.fn> }).rpc).not.toHaveBeenCalled()
  })

  it('returns null when the embedding call throws', async () => {
    vi.mocked(generateEmbedding).mockRejectedValueOnce(new Error('openrouter down'))
    const got = await findReusableResearch({
      topic: 'Tesla vehicle recall in China',
      posture: 'current_news',
      actorUserId: 'u1',
      serviceClient: stubClient(),
    })
    expect(got).toBeNull()
  })

  it('returns null when the lookup RPC errors', async () => {
    const got = await findReusableResearch({
      topic: 'Tesla vehicle recall in China',
      posture: 'current_news',
      actorUserId: 'u1',
      serviceClient: stubClient({ rpc: { data: null, error: { message: 'boom' } } }),
    })
    expect(got).toBeNull()
  })

  it('sends the posture-specific window and the measured threshold', async () => {
    const client = stubClient()
    const now = new Date('2026-08-31T12:00:00Z')
    await findReusableResearch({
      topic: 'Tesla vehicle recall in China',
      posture: 'evergreen',
      actorUserId: 'u1',
      workspaceId: 'w1',
      serviceClient: client,
      now,
    })
    const args = (client as unknown as { rpc: ReturnType<typeof vi.fn> }).rpc.mock.calls[0][1]
    expect(args.p_min_similarity).toBe(RESEARCH_REUSE_MIN_SIMILARITY)
    expect(args.p_workspace_id).toBe('w1')
    const expected = new Date(now.getTime() - RESEARCH_REUSE_WINDOW_HOURS.evergreen * 3600_000)
    expect(args.p_since).toBe(expected.toISOString())
  })

  it('a workspace-less caller sends null, never the actor id, as the workspace', async () => {
    // The RPC only matches on workspace when the argument is non-null. Passing the user id here
    // would match every workspace-less row of every other operator.
    const client = stubClient()
    await findReusableResearch({
      topic: 'Tesla vehicle recall in China',
      posture: 'current_news',
      actorUserId: 'u1',
      serviceClient: client,
    })
    expect((client as unknown as { rpc: ReturnType<typeof vi.fn> }).rpc.mock.calls[0][1].p_workspace_id).toBeNull()
  })

  it('rejects a candidate that does not already cite every pasted URL', async () => {
    // The ticket's headline case: the operator pastes a link, and only a row that actually read that
    // link answers the ask. A row that merely discusses the same subject does not.
    const client = stubClient({
      rpc: { data: [{ news_id: 'n1', publisher_id: 'u1', similarity: 0.99, date: 'x' }], error: null },
      newsRow: { data: { sources: [{ url: 'https://other.example/a' }] }, error: null },
    })
    const got = await findReusableResearch({
      topic: 'Loke resignation as Negri Sembilan DAP chief',
      posture: 'current_news',
      actorUserId: 'u1',
      serviceClient: client,
      sourceUrls: ['https://www.straitstimes.com/asia/se-asia/loke-announces-resignation'],
    })
    expect(got).toBeNull()
  })

  it('accepts a candidate that cites the pasted URL', async () => {
    const url = 'https://www.straitstimes.com/asia/se-asia/loke-announces-resignation'
    const client = stubClient({
      rpc: { data: [{ news_id: 'n1', publisher_id: 'u1', similarity: 0.99, date: 'x' }], error: null },
      newsRow: { data: { sources: [{ url }] }, error: null },
    })
    const got = await findReusableResearch({
      topic: 'Loke resignation as Negri Sembilan DAP chief',
      posture: 'current_news',
      actorUserId: 'u1',
      serviceClient: client,
      sourceUrls: [url],
    })
    expect(got?.newsId).toBe('n1')
  })

  it('matches a pasted URL that the row recorded only as its post-redirect final_url', async () => {
    const pasted = 'https://nst.com.my/amp/news/nation/loke-resigns'
    const client = stubClient({
      rpc: { data: [{ news_id: 'n1', publisher_id: 'u1', similarity: 0.99, date: 'x' }], error: null },
      newsRow: { data: { sources: [{ url: 'https://nst.com.my/canonical', final_url: pasted }] }, error: null },
    })
    const got = await findReusableResearch({
      topic: 'Loke resignation as Negri Sembilan DAP chief',
      posture: 'current_news',
      actorUserId: 'u1',
      serviceClient: client,
      sourceUrls: [pasted],
    })
    expect(got?.newsId).toBe('n1')
  })
})

describe('claimResearchServe — the escape hatch', () => {
  it('is true on the first serve and false once the row is already recorded', async () => {
    const first = await claimResearchServe(stubClient({ serveResult: { data: [{ news_id: 'n1' }], error: null } }), 'n1', 'u1')
    expect(first).toBe(true)
    // ON CONFLICT DO NOTHING returns no row for a skipped insert — that empty result IS the signal
    // that this actor has had this article, and their re-ask must get a real search.
    const second = await claimResearchServe(stubClient({ serveResult: { data: [], error: null } }), 'n1', 'u1')
    expect(second).toBe(false)
  })

  it('is false when the bookkeeping write fails', async () => {
    // Serving without being able to record the serve would reopen the trap silently: the operator
    // could be handed the same article forever. Failing to a fresh search is the safe direction.
    const got = await claimResearchServe(stubClient({ serveResult: { data: null, error: { message: 'down' } } }), 'n1', 'u1')
    expect(got).toBe(false)
  })
})
