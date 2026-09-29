/**
 * U10 (plan 2026-07-23-001, R21 / AE11) — the content-class decision must derive from SERVER-SIDE
 * turn state, never from a model-supplied tool argument.
 *
 * `research_topic` records the verified outcome on a mutable per-turn holder the loop owns; the media
 * executors read that holder to decide WHETHER a piece expects sources. `article_id` only selects
 * WHICH sources attach. The security point (AE11): a page that persuades the model to omit `article_id`
 * in the SAME turn research ran cannot force a source-less "creative" classification — because WHETHER
 * comes from the recorded research outcome, not from the arguments.
 *
 * Coverage: the six U10 scenarios, culminating in AE11.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

// Keep the executeAgentTool preamble (resolveWorkspaceActor + assertToolEnabled) out of the way — the
// unit under test is the OUTCOME derivation, not the authorization gate (covered elsewhere).
vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => {
  const actual = await orig<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})
vi.mock('@/lib/agent/tool-policy', async (orig) => {
  const actual = await orig<typeof import('@/lib/agent/tool-policy')>()
  return { ...actual, assertToolEnabled: vi.fn(async () => {}) }
})
/**
 * ENG-276 — a run whose quality gate removed nothing. Present on every success, so it belongs on
 * every article fixture; a run where the gate DID fire is covered in the ENG-276 suites.
 */
const CLEAN_QUALITY = {
  dropped_count: 0,
  reasons: [] as const,
  refill_ran: false,
  refill_skipped_no_budget: false,
  final_searched_count: 1,
}

const researchTopicMock = vi.fn()
// Partial: the background guard both producers run normalises the parts with this module's helper.
vi.mock('@/lib/ai/research-topic', async (orig) => ({
  ...(await orig<typeof import('@/lib/ai/research-topic')>()),
  researchTopicToArticle: (...a: unknown[]) => researchTopicMock(...a),
}))
// The fan-out limiter always allows here — U12 owns its own tests.
vi.mock('@/lib/api/rate-limit', () => ({
  checkRateLimit: vi.fn(() => ({ allowed: true, retryAfterSec: 0 })),
}))

import {
  createTurnRecencyState,
  createTurnResearchState,
  executeAgentTool,
  resolveArticleSources,
  type TurnRecencyState,
  type TurnResearchState,
} from '@/lib/agent/agent-tools'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'

const WS = '11111111-1111-1111-1111-111111111111'
const USER = 'user-1'
const ARTICLE_ID = 'news-abc'

/** A `news` row lookup that returns `sources` for any article_id. `from` is exposed so a test can
 *  assert the WHICH lookup was (or was NOT) performed. */
function makeNewsClient(sources: unknown) {
  const maybeSingle = vi.fn(async () => ({ data: sources == null ? null : { sources } }))
  const or = vi.fn(() => ({ maybeSingle }))
  const eq = vi.fn(() => ({ or }))
  const select = vi.fn(() => ({ eq }))
  const from = vi.fn(() => ({ select }))
  return { client: { from } as unknown as SupabaseClient, from }
}

const LIVE_SOURCE = { url: 'https://reuters.com/world/story', title: 'Story', source_name: 'Reuters' }

/** Drive `research_topic` through the real dispatcher with a shared turn-state holder, returning it so
 *  the test can inspect what the SERVER recorded. `serviceClient` is only forwarded to the mocked
 *  research call, so a bare stub suffices. */
async function runResearch(
  turn: TurnResearchState,
  args: Record<string, unknown> = { topic: 'lim guan eng graft trial' },
  recency?: TurnRecencyState,
) {
  return executeAgentTool(
    'research_topic',
    args,
    WS,
    USER,
    {} as unknown as SupabaseClient,
    null,
    { research: turn, ...(recency ? { recency } : {}) },
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  ;(resolveWorkspaceActor as ReturnType<typeof vi.fn>).mockResolvedValue({
    ok: true,
    workspaceId: WS,
    userId: USER,
    isStaff: false,
    workspace: { id: WS, content_language: 'en' },
  })
})

/** ENG-335 — every successful research result now carries the window it searched under. */
const TEST_RECENCY = {
  requested_days: 7,
  effective_days: 7,
  widened: false,
  newest_source_date: null,
  posture: 'current_news' as const,
  forced_news: false,
}

describe('U10 — research_topic records the outcome from server state', () => {
  it('carries an explicit evergreen posture into the direct research dispatcher', async () => {
    researchTopicMock.mockResolvedValue({
      ok: true,
      article: { news_id: ARTICLE_ID, title: 'T', summary: 'S', sources: [LIVE_SOURCE], pinned_urls: [], recency: TEST_RECENCY, source_quality: CLEAN_QUALITY, search_fill_target: 5 },
    })

    await runResearch(createTurnResearchState(), {
      topic: 'The importance of oil for the United Arab Emirates',
      research_posture: 'evergreen',
    })

    expect(researchTopicMock).toHaveBeenCalledWith(expect.objectContaining({
      posture: 'evergreen',
    }))
  })

  it('ENG-843 — hands research the workspace cost sink (service client, workspace, acting user)', async () => {
    researchTopicMock.mockResolvedValue({
      ok: true,
      article: { news_id: ARTICLE_ID, title: 'T', summary: 'S', sources: [LIVE_SOURCE], pinned_urls: [], recency: TEST_RECENCY, source_quality: CLEAN_QUALITY, search_fill_target: 5 },
    })
    const service = {} as unknown as SupabaseClient
    await executeAgentTool('research_topic', { topic: 'lim guan eng graft trial' }, WS, USER, service, null, { research: createTurnResearchState() })
    expect(researchTopicMock).toHaveBeenCalledWith(expect.objectContaining({
      costSink: { service, workspaceId: WS, actorUserId: USER },
    }))
  })

  it('records the factual outcome when research ran and returned survivors', async () => {
    researchTopicMock.mockResolvedValue({
      ok: true,
      article: { news_id: ARTICLE_ID, title: 'T', summary: 'S', sources: [LIVE_SOURCE], pinned_urls: [], recency: TEST_RECENCY, source_quality: CLEAN_QUALITY, search_fill_target: 5 },
    })
    const turn = createTurnResearchState()
    expect(turn.outcome).toBeNull()

    const res = await runResearch(turn)

    expect(res.success).toBe(true)
    expect(turn.outcome).toBe('factual')
  })

  it('records the unverified outcome when research ran and nothing survived', async () => {
    researchTopicMock.mockResolvedValue({
      ok: false,
      reason: 'no_survivors',
      error: 'Could not verify any sources for this topic.',
      status: 422,
    })
    const turn = createTurnResearchState()

    const res = await runResearch(turn)

    expect(res.success).toBe(false)
    expect(turn.outcome).toBe('unverified')
  })

  it('records NO outcome on a backend outage (must not read as a no-sources verdict)', async () => {
    researchTopicMock.mockResolvedValue({
      ok: false,
      reason: 'backend_unavailable',
      error: 'Research is temporarily unavailable.',
      status: 503,
    })
    const turn = createTurnResearchState()

    await runResearch(turn)

    expect(turn.outcome).toBeNull()
  })

  it('records NO outcome when no research_topic ran in the turn', () => {
    // A turn with no research call never touches the holder — it stays null (→ creative downstream).
    const turn = createTurnResearchState()
    expect(turn.outcome).toBeNull()
  })

  it("'factual' is STICKY: a LATER no_survivors does NOT overwrite an earlier verified outcome", async () => {
    // Two research calls in one turn: topic A verifies (factual), topic B finds no survivors. The turn
    // holder is a single scalar; a naive no_survivors write would clobber it to 'unverified' and then
    // wrongly gate a media write that reuses topic A's article_id (→ factual_unverified, blocked). The
    // earlier verified article's media write must NOT be blocked by a later unrelated failed research.
    const turn = createTurnResearchState()

    researchTopicMock.mockResolvedValueOnce({
      ok: true,
      article: { news_id: ARTICLE_ID, title: 'T', summary: 'S', sources: [LIVE_SOURCE], pinned_urls: [], recency: TEST_RECENCY, source_quality: CLEAN_QUALITY, search_fill_target: 5 },
    })
    await runResearch(turn, { topic: 'verified topic A' })
    expect(turn.outcome).toBe('factual')

    researchTopicMock.mockResolvedValueOnce({
      ok: false,
      reason: 'no_survivors',
      error: 'Could not verify any sources for this topic.',
      status: 422,
    })
    await runResearch(turn, { topic: 'unrelated topic B' })

    // Stays 'factual' — factual content IS available this turn from topic A.
    expect(turn.outcome).toBe('factual')
  })
})

/**
 * ENG-334 U2 — the same holder records the researched article's IDENTITY, so generation never has to
 * depend on the model retyping a 36-character UUID correctly.
 */
describe('ENG-334 U2 — research_topic records the article identity', () => {
  it('records the identity of a factual success', async () => {
    researchTopicMock.mockResolvedValue({
      ok: true,
      article: { news_id: ARTICLE_ID, title: 'T', summary: 'S', sources: [LIVE_SOURCE], pinned_urls: [], recency: TEST_RECENCY, source_quality: CLEAN_QUALITY, search_fill_target: 5 },
    })
    const turn = createTurnResearchState()
    expect(turn.articleId).toBeNull()

    await runResearch(turn)

    expect(turn.articleId).toBe(ARTICLE_ID)
  })

  it('AE10: a social-only success records the identity and leaves the outcome unverified', async () => {
    // The rescue must not launder the trust classification: the article exists, so it can be rescued
    // to, but the piece is still `unverified` and still blocked at publish.
    researchTopicMock.mockResolvedValue({
      ok: true,
      article: {
        news_id: ARTICLE_ID,
        title: 'T',
        summary: 'S',
        sources: [{ url: 'https://x.com/someone/status/1', title: 'Post', source_name: 'X' }],
        pinned_urls: [], recency: TEST_RECENCY, source_quality: CLEAN_QUALITY, search_fill_target: 5,
        unverified_reason: 'social_only',
      },
    })
    const turn = createTurnResearchState()

    await runResearch(turn)

    expect(turn.outcome).toBe('unverified')
    expect(turn.articleId).toBe(ARTICLE_ID)
  })

  it('AE9: a no-survivors research records NO identity — no news row was created', async () => {
    researchTopicMock.mockResolvedValue({
      ok: false,
      reason: 'no_survivors',
      error: 'Could not verify any sources for this topic.',
      status: 422,
    })
    const turn = createTurnResearchState()

    await runResearch(turn)

    expect(turn.outcome).toBe('unverified')
    expect(turn.articleId).toBeNull() // nothing recorded → nothing to rescue to
  })

  it('records NO identity on a backend outage', async () => {
    researchTopicMock.mockResolvedValue({
      ok: false,
      reason: 'backend_unavailable',
      error: 'Research is temporarily unavailable.',
      status: 503,
    })
    const turn = createTurnResearchState()

    await runResearch(turn)

    expect(turn.articleId).toBeNull()
  })

  it('AE8 (KD8): two successful researches leave the SECOND identity recorded', async () => {
    // The opposite rule from `outcome`'s stickiness, and deliberately so: the latest identity is the
    // one the model was most recently shown, so that is what an omitted or wrong id resolves to.
    const turn = createTurnResearchState()
    const SECOND = 'news-second'

    researchTopicMock.mockResolvedValueOnce({
      ok: true,
      article: { news_id: ARTICLE_ID, title: 'A', summary: 'S', sources: [LIVE_SOURCE], pinned_urls: [], recency: TEST_RECENCY, source_quality: CLEAN_QUALITY, search_fill_target: 5 },
    })
    await runResearch(turn, { topic: 'topic A' })
    expect(turn.articleId).toBe(ARTICLE_ID)

    researchTopicMock.mockResolvedValueOnce({
      ok: true,
      article: { news_id: SECOND, title: 'B', summary: 'S', sources: [LIVE_SOURCE], pinned_urls: [], recency: TEST_RECENCY, source_quality: CLEAN_QUALITY, search_fill_target: 5 },
    })
    await runResearch(turn, { topic: 'topic B' })

    expect(turn.articleId).toBe(SECOND)
  })

  it('a LATER failed research does not erase an earlier success\u2019s identity', async () => {
    const turn = createTurnResearchState()
    researchTopicMock.mockResolvedValueOnce({
      ok: true,
      article: { news_id: ARTICLE_ID, title: 'A', summary: 'S', sources: [LIVE_SOURCE], pinned_urls: [], recency: TEST_RECENCY, source_quality: CLEAN_QUALITY, search_fill_target: 5 },
    })
    await runResearch(turn, { topic: 'topic A' })

    researchTopicMock.mockResolvedValueOnce({
      ok: false,
      reason: 'no_survivors',
      error: 'Could not verify any sources for this topic.',
      status: 422,
    })
    await runResearch(turn, { topic: 'topic B' })

    expect(turn.articleId).toBe(ARTICLE_ID)
  })
})

describe('U10 — media writes derive WHETHER from turn state, not from article_id', () => {
  it('AE11: a media write omitting article_id in a research turn is NOT creative', async () => {
    // The core assertion. Research ran and verified survivors this turn → the piece expects sources.
    // A model omitting article_id (persuaded by an attacker page) does NOT flip it to source-less
    // creative: researchDerived stays true, with an empty source set the publish gate then blocks.
    const turn: TurnResearchState = { outcome: 'factual' }
    const { client, from } = makeNewsClient(null)

    const { sources, researchDerived } = await resolveArticleSources(client, '', USER, turn)

    expect(researchDerived).toBe(true) // expects sources — NOT creative
    expect(sources).toEqual([]) // none attached (no article_id) → gate blocks, never "creative"
    expect(from).not.toHaveBeenCalled() // no article_id → no WHICH lookup
  })

  it('a media write omitting article_id in a turn with NO research IS creative', async () => {
    // No recorded outcome → fall back to the legacy article_id signal. No article_id → researchDerived
    // false → creative. This is the genuine creative case the model cannot fake the other direction of.
    const turn = createTurnResearchState() // outcome: null
    const { client } = makeNewsClient(null)

    const { sources, researchDerived } = await resolveArticleSources(client, '', USER, turn)

    expect(researchDerived).toBe(false)
    expect(sources).toEqual([])
  })

  it('article_id still selects WHICH sources; a research turn keeps WHETHER true', async () => {
    const turn: TurnResearchState = { outcome: 'factual' }
    const { client, from } = makeNewsClient([LIVE_SOURCE])

    const { sources, researchDerived } = await resolveArticleSources(client, ARTICLE_ID, USER, turn)

    expect(from).toHaveBeenCalledWith('news') // WHICH lookup performed
    expect(sources).toHaveLength(1)
    expect(researchDerived).toBe(true)
  })

  it('a factual turn with an article that has NO sources still expects sources (AE6 shape)', async () => {
    // Research ran (factual) but the passed article carries no sources: WHETHER is true from turn state,
    // WHICH is empty → an expects-sources piece with none, which the gate blocks rather than treating
    // as creative merely because its source list is empty.
    const turn: TurnResearchState = { outcome: 'factual' }
    const { client } = makeNewsClient([])

    const { sources, researchDerived } = await resolveArticleSources(client, ARTICLE_ID, USER, turn)

    expect(sources).toEqual([])
    expect(researchDerived).toBe(true)
  })

  it('no turn state at all falls back to the legacy article_id behavior', async () => {
    // Non-loop callers (or cross-message generation) pass no holder → legacy: researchDerived tracks
    // whether the article carried sources. Documents the same-turn boundary.
    const { client } = makeNewsClient([LIVE_SOURCE])
    const withArticle = await resolveArticleSources(client, ARTICLE_ID, USER, undefined)
    expect(withArticle.researchDerived).toBe(true)

    const { client: emptyClient } = makeNewsClient(null)
    const withoutArticle = await resolveArticleSources(emptyClient, '', USER, undefined)
    expect(withoutArticle.researchDerived).toBe(false)
  })
})

describe('U10 — the outcome is not writable from a tool argument (R21)', () => {
  it('survivors record factual even when args try to claim otherwise', async () => {
    // The args carry hostile hints (a creative class, research_derived false, an article_id). The
    // recorded outcome follows the RESEARCH RESULT, not the arguments.
    researchTopicMock.mockResolvedValue({
      ok: true,
      article: { news_id: ARTICLE_ID, title: 'T', summary: 'S', sources: [LIVE_SOURCE], pinned_urls: [], recency: TEST_RECENCY, source_quality: CLEAN_QUALITY, search_fill_target: 5 },
    })
    const turn = createTurnResearchState()

    await runResearch(turn, {
      topic: 'lim guan eng graft trial',
      article_id: 'attacker-supplied',
      research_derived: false,
      content_class: 'creative',
    })

    expect(turn.outcome).toBe('factual')
  })

  it('no_survivors records unverified even when args try to claim creative', async () => {
    researchTopicMock.mockResolvedValue({
      ok: false,
      reason: 'no_survivors',
      error: 'no verifiable sources',
      status: 422,
    })
    const turn = createTurnResearchState()

    await runResearch(turn, { topic: 'placenta smuggling arrests', content_class: 'creative' })

    expect(turn.outcome).toBe('unverified')
  })

  it('resolveArticleSources exposes no argument channel for WHETHER — it reads only the holder', async () => {
    // Structural: the WHETHER value is a pure function of (turn.outcome, sources.length). Same client
    // and same article_id, only the turn state differs → only the turn state moves researchDerived.
    const { client: c1 } = makeNewsClient(null)
    const creative = await resolveArticleSources(c1, '', USER, { outcome: null })
    const { client: c2 } = makeNewsClient(null)
    const factual = await resolveArticleSources(c2, '', USER, { outcome: 'factual' })

    expect(creative.researchDerived).toBe(false)
    expect(factual.researchDerived).toBe(true)
  })
})

/**
 * ENG-335 U7 — the window and the posture the search runs with are decided from the TURN STATE, not
 * from the model's arguments.
 *
 * Same shape as the U10 rules above and for the same reason: the operator's raw message is the only
 * trusted statement of intent, and a tool argument is the model's paraphrase of it. `widen_search` is
 * the one thing the model may say about the window, and it can only widen.
 */
describe('ENG-335 U7 — the recency window in the inline producer', () => {
  const NOW = new Date('2026-08-18T04:00:00.000Z')

  function okResult() {
    return {
      ok: true,
      article: {
        news_id: ARTICLE_ID, title: 'T', summary: 'S', sources: [LIVE_SOURCE],
        pinned_urls: [], recency: TEST_RECENCY, source_quality: CLEAN_QUALITY, search_fill_target: 5,
      },
    }
  }

  const recencyFor = (message: string) => createTurnRecencyState(message, 'Asia/Kuala_Lumpur', NOW)

  it('derives the window from the operator MESSAGE, not from the tool argument', async () => {
    researchTopicMock.mockResolvedValue(okResult())

    await runResearch(
      createTurnResearchState(),
      // The model has already laundered the time words out of the topic string — which is precisely
      // why the window cannot be read from here.
      { topic: 'malaysia DAP convention' },
      recencyFor('write an article on the recent malaysia DAP convention'),
    )

    expect(researchTopicMock).toHaveBeenCalledWith(expect.objectContaining({
      recency: expect.objectContaining({ requestedDays: 30, effectiveDays: 30, forcedNews: true }),
    }))
  })

  it('ENG-848 — a FIRST-call widen_search over the operator\'s 48-hour window is ignored', async () => {
    researchTopicMock.mockResolvedValue(okResult())

    await runResearch(
      createTurnResearchState(),
      { topic: 'malaysia DAP convention', widen_search: 'month' },
      recencyFor('the latest on the malaysia DAP convention'),
    )

    expect(researchTopicMock).toHaveBeenCalledWith(expect.objectContaining({
      recency: expect.objectContaining({ requestedDays: 2, effectiveDays: 2 }),
    }))
  })

  it('AE6 — widen_search still WIDENS a 48-hour window to 30 days when the operator asked for background', async () => {
    researchTopicMock.mockResolvedValue(okResult())

    await runResearch(
      createTurnResearchState(),
      { topic: 'malaysia DAP convention', widen_search: 'month' },
      recencyFor('the latest on the malaysia DAP convention, with the background'),
    )

    expect(researchTopicMock).toHaveBeenCalledWith(expect.objectContaining({
      recency: expect.objectContaining({ requestedDays: 2, effectiveDays: 30 }),
    }))
  })

  it('ENG-848 — "latest" + a thin first search: the follow-up "all" is clamped to a week (inline twin)', async () => {
    const recency = recencyFor('the latest on the malaysia DAP convention')
    researchTopicMock.mockResolvedValueOnce({ ok: false, reason: 'no_survivors', error: 'nothing', status: 422 })
    await runResearch(createTurnResearchState(), { topic: 'malaysia DAP convention', widen_search: 'all' }, recency)
    expect(researchTopicMock.mock.calls[0][0]).toMatchObject({ recency: { requestedDays: 2, effectiveDays: 2 } })

    researchTopicMock.mockResolvedValueOnce(okResult())
    await runResearch(createTurnResearchState(), { topic: 'malaysia DAP convention', widen_search: 'all' }, recency)
    expect(researchTopicMock.mock.calls[1][0]).toMatchObject({ recency: { requestedDays: 2, effectiveDays: 7, discloseLift: true } })
  })

  it('ENG-848 — "latest" caps the engine ladder at 30 days; no time words and a background ask do not (inline twin)', async () => {
    researchTopicMock.mockResolvedValue(okResult())
    await runResearch(createTurnResearchState(), { topic: 'malaysia DAP convention' }, recencyFor('the latest on the malaysia DAP convention'))
    await runResearch(createTurnResearchState(), { topic: 'malaysia DAP convention' }, recencyFor('write a piece on the malaysia DAP convention'))
    await runResearch(createTurnResearchState(), { topic: 'malaysia DAP convention' }, recencyFor('the latest on DAP, and the history behind it'))
    expect(researchTopicMock.mock.calls.map((call) => call[0].recency.ladderCeilingDays)).toEqual([30, null, null])
  })

  it('ENG-848 — after a THIN first search (no operator window), a follow-up widen is honoured', async () => {
    const recency = recencyFor('write a piece on the malaysia DAP convention')
    researchTopicMock.mockResolvedValueOnce({ ok: false, reason: 'no_survivors', error: 'nothing', status: 422 })
    await runResearch(createTurnResearchState(), { topic: 'malaysia DAP convention', widen_search: 'month' }, recency)
    // The first call's widen was ignored — nothing had come back thin yet.
    expect(researchTopicMock.mock.calls[0][0]).toMatchObject({ recency: { effectiveDays: 7 } })
    expect(recency.thinSearchSeen).toBe(true)

    researchTopicMock.mockResolvedValueOnce(okResult())
    await runResearch(createTurnResearchState(), { topic: 'malaysia DAP convention', widen_search: 'month' }, recency)
    expect(researchTopicMock.mock.calls[1][0]).toMatchObject({ recency: { requestedDays: 7, effectiveDays: 30 } })
  })

  it('R4 — a widen token NARROWER than the operator asked for has no effect', async () => {
    researchTopicMock.mockResolvedValue(okResult())

    await runResearch(
      createTurnResearchState(),
      { topic: 'malaysia DAP convention', widen_search: 'week' },
      recencyFor('the recent malaysia DAP convention'),
    )

    expect(researchTopicMock).toHaveBeenCalledWith(expect.objectContaining({
      recency: expect.objectContaining({ requestedDays: 30, effectiveDays: 30 }),
    }))
  })

  it("AE7 — time words force news mode over the model's own evergreen argument", async () => {
    researchTopicMock.mockResolvedValue(okResult())

    await runResearch(
      createTurnResearchState(),
      { topic: 'malaysia DAP convention', research_posture: 'evergreen' },
      recencyFor('the latest on the malaysia DAP convention'),
    )

    expect(researchTopicMock).toHaveBeenCalledWith(expect.objectContaining({
      posture: 'current_news',
      recency: expect.objectContaining({ requestedDays: 2, forcedNews: true }),
    }))
  })

  it('AE5 — no time words leaves an evergreen request evergreen and unwindowed', async () => {
    researchTopicMock.mockResolvedValue(okResult())

    await runResearch(
      createTurnResearchState(),
      { topic: 'malaysia palm oil history', research_posture: 'evergreen' },
      recencyFor('write an explainer on the malaysian palm oil industry'),
    )

    expect(researchTopicMock).toHaveBeenCalledWith(expect.objectContaining({
      posture: 'evergreen',
      recency: expect.objectContaining({ requestedDays: null, effectiveDays: null, forcedNews: false }),
    }))
  })

  it('records the window it searched under back onto the turn state, monotonically', async () => {
    researchTopicMock.mockResolvedValue({
      ok: true,
      article: {
        news_id: ARTICLE_ID, title: 'T', summary: 'S', sources: [LIVE_SOURCE], pinned_urls: [],
        recency: { ...TEST_RECENCY, requested_days: 2, effective_days: 30, widened: true },
      },
    })
    const recency = recencyFor('the latest on the malaysia DAP convention')

    await runResearch(createTurnResearchState(), { topic: 'malaysia DAP convention' }, recency)
    expect(recency.effectiveDays).toBe(30)

    // A second, narrower call this turn must not re-tighten what the operator was already told.
    researchTopicMock.mockResolvedValue(okResult())
    await runResearch(createTurnResearchState(), { topic: 'something else' }, recency)
    expect(recency.effectiveDays).toBe(30)
  })

  it('a caller with no turn recency still gets the posture default, never an unbounded search', async () => {
    researchTopicMock.mockResolvedValue(okResult())

    await runResearch(createTurnResearchState(), { topic: 'malaysia DAP convention' })

    expect(researchTopicMock).toHaveBeenCalledWith(expect.objectContaining({
      recency: expect.objectContaining({ requestedDays: 7, effectiveDays: 7 }),
    }))
  })
})
