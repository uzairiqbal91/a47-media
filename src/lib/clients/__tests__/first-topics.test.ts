import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const callOpenRouter = vi.fn()
const tavilySearchWithStatus = vi.fn()
const getCurrentInterview = vi.fn()
const readConfirmedSourceMinimum = vi.fn()
const readWorkspaceResearchPosture = vi.fn()

vi.mock('@/lib/ai', () => ({
  callOpenRouter: (...args: unknown[]) => callOpenRouter(...args),
  parseAIResponse: (raw: string) => {
    try {
      return JSON.parse(raw)
    } catch {
      return null
    }
  },
  wrapUserContent: (tag: string, content: string) => `<${tag}>${content}</${tag}>`,
}))

// ENG-513 — only the network call is mocked. The rung itself (`@/lib/ai/writer-search-rung`: index,
// floor, window, timeout) is the real one the writer runs, so a drift there fails these tests.
vi.mock('@/lib/ai/research-topic', () => ({
  tavilySearchWithStatus: (...args: unknown[]) => tavilySearchWithStatus(...args),
}))

vi.mock('../interview-persistence', () => ({
  getCurrentInterview: (...args: unknown[]) => getCurrentInterview(...args),
}))

// ENG-513 — the writer's posture and the client's confirmed minimum, read the way the writer does.
vi.mock('@/lib/brand/guideline-source-minimum', () => ({
  readConfirmedSourceMinimum: (...args: unknown[]) => readConfirmedSourceMinimum(...args),
}))
vi.mock('../lens-writer-constraints', () => ({
  readWorkspaceResearchPosture: (...args: unknown[]) => readWorkspaceResearchPosture(...args),
}))

const { suggestFirstTopics } = await import('../first-topics')
const { detectRecency } = await import('@/lib/ai/recency-window')
const { composeFirstArticleInstruction } = await import('../first-article-instruction')

/**
 * ENG-477 U6 — the topic suggester.
 *
 * The unit under test is really one decision: **an angle that cannot be sourced is never offered.**
 * "Relevant to the client" has two halves, and doing only the first — on-beat but with no live
 * story behind it — relocates the ENG-176 no-sources failure to the worst possible moment: the
 * operator picks it in front of the client, at the end of onboarding.
 *
 * The other half of the file is the `empty` / `unavailable` split. Collapsing those would tell an
 * operator "this client has no stories" when the truth is "our search is down".
 */

const WS = 'ws-1'
/** The operator's `publishers.timezone` read — the only table the picker itself queries. */
const publisherTimezone = vi.fn<() => Promise<{ data: { timezone: string | null } | null }>>()
const db = {
  from: (table: string) => {
    if (table !== 'publishers') throw new Error(`unexpected table ${table}`)
    const builder = { select: () => builder, eq: () => builder, maybeSingle: () => publisherTimezone() }
    return builder
  },
} as unknown as SupabaseClient
const TURN = { workspaceName: 'Acme News', actorUserId: 'user-1', deadlineAt: Number.MAX_SAFE_INTEGER }
const suggest = (turn: Partial<typeof TURN> = {}) => suggestFirstTopics(db, WS, { ...TURN, ...turn })

/** `n` results on `n` DISTINCT sites — the writer counts independent sources, not hits. */
function sources(n: number) {
  return Array.from({ length: n }, (_, i) => ({ url: `https://site${i}.example/${i}`, title: `s${i}` }))
}

function modelReturns(topics: Array<{ topic: string; reason: string }>) {
  callOpenRouter.mockResolvedValue(JSON.stringify({ topics }))
}

/** The writer's posture for this workspace, as the shared reader resolves it. */
function workspacePosture(posture: 'evergreen' | 'current_news') {
  readWorkspaceResearchPosture.mockResolvedValue({ ok: true, posture })
}

beforeEach(() => {
  callOpenRouter.mockReset()
  tavilySearchWithStatus.mockReset()
  getCurrentInterview.mockReset()
  readConfirmedSourceMinimum.mockReset()
  readWorkspaceResearchPosture.mockReset()
  publisherTimezone.mockReset()
  getCurrentInterview.mockResolvedValue({
    captured_answers: { topics_covered: 'UAE banking, fintech regulation, sovereign funds' },
  })
  // The common case: no confirmed §9 number, a workspace with no master lens yet (news), an
  // operator whose publisher row names no timezone (UTC).
  readConfirmedSourceMinimum.mockResolvedValue(null)
  readWorkspaceResearchPosture.mockResolvedValue({ ok: true, posture: 'current_news' })
  publisherTimezone.mockResolvedValue({ data: { timezone: null } })
})

describe('suggestFirstTopics — an angle that cannot be sourced is never offered', () => {
  it('drops the angles the search answered for and found nothing on', async () => {
    modelReturns([
      { topic: 'Fintech licensing under the new CMA rules', reason: 'Their strongest subject.' },
      { topic: 'A subject with no live story', reason: 'On their beat.' },
    ])
    tavilySearchWithStatus.mockImplementation(async (query: string) =>
      query.startsWith('Fintech')
        ? { sources: sources(9), status: 'ok' }
        : { sources: [], status: 'empty' },
    )

    const result = await suggest()

    expect(result.status).toBe('ok')
    if (result.status !== 'ok') return
    expect(result.topics).toHaveLength(1)
    expect(result.topics[0].topic).toContain('Fintech')
    expect(result.topics[0].sourceCount).toBe(9)
    expect(result.verified).toBe(true)
  })

  it('drops an angle with too few sources to be worth a client call', async () => {
    modelReturns([{ topic: 'Thin story', reason: 'On their beat.' }])
    tavilySearchWithStatus.mockResolvedValue({ sources: sources(1), status: 'ok' })

    expect((await suggest()).status).toBe('beat_is_quiet')
  })

  it('says the beat is quiet rather than widening the search (R15 / ENG-176)', async () => {
    modelReturns([
      { topic: 'One', reason: 'r' },
      { topic: 'Two', reason: 'r' },
    ])
    tavilySearchWithStatus.mockResolvedValue({ sources: [], status: 'empty' })

    const result = await suggest()

    expect(result.status).toBe('beat_is_quiet')
    // ENG-513 — the check walks the writer's date ladder (7 → 30 → 365 → open) while a rung is
    // EMPTY, so an empty beat costs four searches per candidate. Every one of them asks the SAME
    // question: a retry with a broadened QUERY would be the silent fallback ENG-176 forbids.
    expect(tavilySearchWithStatus).toHaveBeenCalledTimes(8)
    const queries = new Set(tavilySearchWithStatus.mock.calls.map((call) => call[0]))
    expect(queries).toEqual(new Set(['One', 'Two']))
  })

  // ENG-513 — the check is the writer's search.
  describe('checks each angle the way the writer will (ENG-513)', () => {
    it('passes the writer\'s score floor and a date window, and stops at the first rung that answers', async () => {
      modelReturns([{ topic: 'Live story', reason: 'r' }])
      tavilySearchWithStatus
        .mockResolvedValueOnce({ sources: [], status: 'empty' })
        .mockResolvedValueOnce({ sources: sources(3), status: 'ok' })

      const result = await suggest()

      expect(result).toMatchObject({ status: 'ok', verified: true, topics: [{ topic: 'Live story', sourceCount: 3 }] })
      expect(tavilySearchWithStatus).toHaveBeenCalledTimes(2)
      const [, kind, first] = tavilySearchWithStatus.mock.calls[0] as [string, string, { scoreFloor?: number; startDate?: string | null; timeoutMs?: number; retryOnTimeout?: boolean }]
      const [, , second] = tavilySearchWithStatus.mock.calls[1] as [string, string, { startDate?: string | null }]
      expect(kind).toBe('news')
      expect(first.scoreFloor).toBe(0.3)
      // ENG-704's ceiling and single retry — the writer's, not the shared 8 s.
      expect(first).toMatchObject({ timeoutMs: 20_000, retryOnTimeout: true })
      // 7 days, then 30: a real date bound each time, widening only because the first was empty.
      expect(first.startDate).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(second.startDate).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(second.startDate! < first.startDate!).toBe(true)
    })

    it('counts INDEPENDENT sites, not hits — eight results on one site is one source', async () => {
      modelReturns([{ topic: 'Echo chamber', reason: 'r' }])
      tavilySearchWithStatus.mockResolvedValue({
        sources: Array.from({ length: 8 }, (_, i) => ({ url: `https://one-site.example/${i}`, title: `s${i}` })),
        status: 'ok',
      })

      expect((await suggest()).status).toBe('beat_is_quiet')
    })

    it('does not count a social host as a source', async () => {
      modelReturns([{ topic: 'Reddit thread', reason: 'r' }])
      tavilySearchWithStatus.mockResolvedValue({
        sources: [
          { url: 'https://www.reddit.com/r/x/1', title: 'a' },
          { url: 'https://x.com/someone/status/1', title: 'b' },
          { url: 'https://news.example/1', title: 'c' },
        ],
        status: 'ok',
      })

      expect((await suggest()).status).toBe('beat_is_quiet')
    })

    it('a rung that does not answer is "unavailable", not an empty beat', async () => {
      modelReturns([{ topic: 'One', reason: 'r' }])
      tavilySearchWithStatus
        .mockResolvedValueOnce({ sources: [], status: 'empty' })
        .mockResolvedValueOnce({ sources: null, status: 'unavailable' })

      const result = await suggest()

      expect(result).toMatchObject({ status: 'ok', verified: false })
      // The ladder stops at the failure; it does not keep widening past a provider that is down.
      expect(tavilySearchWithStatus).toHaveBeenCalledTimes(2)
    })

    it('climbs past a rung that answered with social posts only — the writer\'s verifier would reject them', async () => {
      modelReturns([{ topic: 'Threaded story', reason: 'r' }])
      tavilySearchWithStatus
        .mockResolvedValueOnce({ sources: [{ url: 'https://www.reddit.com/r/x/1', title: 'a' }], status: 'ok' })
        .mockResolvedValueOnce({ sources: sources(2), status: 'ok' })

      const result = await suggest()

      expect(result).toMatchObject({ status: 'ok', verified: true, topics: [{ sourceCount: 2 }] })
      expect(tavilySearchWithStatus).toHaveBeenCalledTimes(2)
    })

    it('starts at the window the topic\'s own time words ask for, as the writer will', async () => {
      // "latest" is a two-day window (`LATEST_WINDOW_DAYS`); the ladder then climbs 7 → 30 → 365 → open.
      modelReturns([{ topic: 'The latest cabinet reshuffle', reason: 'r' }])
      tavilySearchWithStatus.mockResolvedValue({ sources: [], status: 'empty' })

      expect((await suggest()).status).toBe('beat_is_quiet')

      const starts = tavilySearchWithStatus.mock.calls.map((call) => (call[2] as { startDate: string | null }).startDate)
      expect(starts).toHaveLength(5)
      expect(starts[starts.length - 1]).toBeNull()
      // Each rung starts earlier than the last: the same query, a wider window every time.
      for (let i = 1; i < starts.length - 1; i += 1) expect(starts[i]! < starts[i - 1]!).toBe(true)
    })

    it('checks an evergreen workspace on the general index, no floor, no window, once', async () => {
      workspacePosture('evergreen')
      modelReturns([{ topic: 'How the CMA licenses a fintech', reason: 'r' }])
      tavilySearchWithStatus.mockResolvedValue({ sources: [], status: 'empty' })

      expect((await suggest()).status).toBe('beat_is_quiet')

      expect(tavilySearchWithStatus).toHaveBeenCalledTimes(1)
      const [, kind, options] = tavilySearchWithStatus.mock.calls[0] as [string, string, { scoreFloor?: number; startDate: string | null }]
      expect(kind).toBe('general')
      expect(options.scoreFloor).toBeUndefined()
      expect(options.startDate).toBeNull()
    })

    it('a posture that cannot be read offers the angles UNCHECKED — not checked on a guessed index', async () => {
      // Guessing "news" for an evergreen client would run a search the writer never runs and could
      // end in a confident "nothing on their beat" built on a lens outage.
      readWorkspaceResearchPosture.mockResolvedValue({ ok: false, step: 'master_lens' })
      modelReturns([{ topic: 'How the CMA licenses a fintech', reason: 'r' }])

      const result = await suggest()

      expect(result).toMatchObject({ status: 'ok', verified: false, topics: [{ sourceCount: 0 }] })
      expect(tavilySearchWithStatus).not.toHaveBeenCalled()
    })

    it('holds a candidate to the client\'s CONFIRMED source minimum when a person set one', async () => {
      readConfirmedSourceMinimum.mockResolvedValue(3)
      modelReturns([
        { topic: 'Two outlets', reason: 'r' },
        { topic: 'Three outlets', reason: 'r' },
      ])
      tavilySearchWithStatus.mockImplementation(async (query: string) => ({
        sources: sources(query.startsWith('Two') ? 2 : 3),
        status: 'ok',
      }))

      const result = await suggest()

      expect(result.status).toBe('ok')
      if (result.status !== 'ok') return
      expect(result.topics.map((t) => t.topic)).toEqual(['Three outlets'])
      expect(readConfirmedSourceMinimum).toHaveBeenCalledWith(WS, db)
    })

    it('reads time words off the message the pick becomes — a workspace NAME can carry one', async () => {
      // "Berita Terkini": "terkini" is "latest", a two-day window, and the writer detects it on the
      // composed chat message for EVERY topic in that workspace. The picker must start there too.
      const now = new Date('2026-09-18T00:00:00Z')
      vi.useFakeTimers({ now })
      try {
        const topic = 'Fintech licensing under the new CMA rules'
        const message = composeFirstArticleInstruction({ topic, workspaceName: 'Berita Terkini' })
        expect(detectRecency(topic, now).timeWordsPresent).toBe(false)
        expect(detectRecency(message, now)).toMatchObject({ timeWordsPresent: true, requestedDays: 2 })

        modelReturns([{ topic, reason: 'r' }])
        tavilySearchWithStatus.mockResolvedValue({ sources: [], status: 'empty' })
        await suggest({ workspaceName: 'Berita Terkini' })

        // 2 → 7 → 30 → 365 → open: five rungs, the first two days wide.
        expect(tavilySearchWithStatus).toHaveBeenCalledTimes(5)
        const first = (tavilySearchWithStatus.mock.calls[0][2] as { startDate: string | null }).startDate
        expect(first).toBe('2026-09-16')
      } finally {
        vi.useRealTimers()
      }
    })

    it('anchors the window on the operator\'s publisher timezone, as the writer\'s turn does', async () => {
      // 2026-09-17 18:00 UTC is already 2026-09-18 in Kuala Lumpur: a 7-day floor of 09-11, not 09-10.
      vi.useFakeTimers({ now: new Date('2026-09-17T18:00:00Z') })
      try {
        publisherTimezone.mockResolvedValue({ data: { timezone: 'Asia/Kuala_Lumpur' } })
        modelReturns([{ topic: 'Live story', reason: 'r' }])
        tavilySearchWithStatus.mockResolvedValue({ sources: sources(3), status: 'ok' })
        await suggest()
        expect((tavilySearchWithStatus.mock.calls[0][2] as { startDate: string | null }).startDate).toBe('2026-09-11')
      } finally {
        vi.useRealTimers()
      }
    })

    it('stops climbing when the route cannot afford another rung, and reports "not checked"', async () => {
      // A deadline exactly one rung's worst case (20 s + one retry) away: the first rung is
      // affordable and runs (taking a second); the second is not started.
      vi.useFakeTimers({ now: new Date('2026-09-18T00:00:00Z') })
      try {
        modelReturns([{ topic: 'Slow beat', reason: 'r' }])
        tavilySearchWithStatus.mockImplementation(async () => {
          vi.advanceTimersByTime(1_000)
          return { sources: [], status: 'empty' }
        })
        const result = await suggest({ deadlineAt: Date.now() + 2 * 20_000 })

        expect(tavilySearchWithStatus).toHaveBeenCalledTimes(1)
        expect(result).toMatchObject({ status: 'ok', verified: false })
      } finally {
        vi.useRealTimers()
      }
    })

    it('does not climb past the rung the writer would stop at, even below the minimum', async () => {
      // One outlet at 7 days: the writer stops there and writes (its report flags the piece); the
      // picker stops there too and holds the candidate to the minimum. It does NOT ask the 30-day
      // rung the writer will never ask.
      modelReturns([{ topic: 'One outlet', reason: 'r' }])
      tavilySearchWithStatus.mockResolvedValue({
        sources: Array.from({ length: 3 }, (_, i) => ({ url: `https://thestar.com.my/${i}`, title: `s${i}` })),
        status: 'ok',
      })
      expect((await suggest()).status).toBe('beat_is_quiet')
      expect(tavilySearchWithStatus).toHaveBeenCalledTimes(1)
    })

    it('runs at most five ladders however many angles the model offers', async () => {
      modelReturns(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((topic) => ({ topic, reason: 'r' })))
      tavilySearchWithStatus.mockResolvedValue({ sources: sources(2), status: 'ok' })

      await suggest()

      expect(new Set(tavilySearchWithStatus.mock.calls.map((call) => call[0]))).toEqual(new Set(['a', 'b', 'c', 'd', 'e']))
    })
  })

  it('never pads up to three — two good stories beat three with a filler', async () => {
    modelReturns([
      { topic: 'One', reason: 'r' },
      { topic: 'Two', reason: 'r' },
      { topic: 'Three', reason: 'r' },
    ])
    tavilySearchWithStatus.mockImplementation(async (query: string) =>
      query === 'Three' ? { sources: [], status: 'empty' } : { sources: sources(4), status: 'ok' },
    )

    const result = await suggest()

    expect(result.status).toBe('ok')
    if (result.status !== 'ok') return
    expect(result.topics).toHaveLength(2)
  })

  it('caps at three even when more survive', async () => {
    modelReturns(
      ['One', 'Two', 'Three', 'Four', 'Five'].map((topic) => ({ topic, reason: 'r' })),
    )
    tavilySearchWithStatus.mockResolvedValue({ sources: sources(5), status: 'ok' })

    const result = await suggest()

    expect(result.status).toBe('ok')
    if (result.status !== 'ok') return
    expect(result.topics).toHaveLength(3)
  })
})

describe('suggestFirstTopics — "we could not check" is not "there is nothing"', () => {
  it('offers only the angles it could NOT check as unverified — a dry ladder is a checked one', async () => {
    modelReturns([
      { topic: 'Dry', reason: 'r' },
      { topic: 'Down', reason: 'r' },
    ])
    tavilySearchWithStatus.mockImplementation(async (query: string) =>
      query === 'Dry' ? { sources: [], status: 'empty' } : { sources: null, status: 'unavailable' },
    )

    const result = await suggest()

    expect(result.status).toBe('ok')
    if (result.status !== 'ok') return
    expect(result.verified).toBe(false)
    // "Dry" answered empty at every rung up to the open one — "not checked yet" would be false.
    expect(result.topics.map((t) => t.topic)).toEqual(['Down'])
  })

  it('offers the angles UNVERIFIED when every search was unavailable', async () => {
    modelReturns([
      { topic: 'One', reason: 'r' },
      { topic: 'Two', reason: 'r' },
    ])
    tavilySearchWithStatus.mockResolvedValue({ sources: null, status: 'unavailable' })

    const result = await suggest()

    // NOT `beat_is_quiet` — that would be a confident claim built on a provider outage, made on a
    // sales call. The screen says the check could not run.
    expect(result.status).toBe('ok')
    if (result.status !== 'ok') return
    expect(result.verified).toBe(false)
    expect(result.topics.length).toBeGreaterThan(0)
    expect(result.topics[0].sourceCount).toBe(0)
  })

  it('still filters normally when only SOME searches were unavailable', async () => {
    modelReturns([
      { topic: 'Good', reason: 'r' },
      { topic: 'Down', reason: 'r' },
    ])
    tavilySearchWithStatus.mockImplementation(async (query: string) =>
      query === 'Good'
        ? { sources: sources(6), status: 'ok' }
        : { sources: null, status: 'unavailable' },
    )

    const result = await suggest()

    expect(result.status).toBe('ok')
    if (result.status !== 'ok') return
    expect(result.verified).toBe(true)
    expect(result.topics.map((t) => t.topic)).toEqual(['Good'])
  })

  it('will not call the beat quiet when a search that failed might have answered', async () => {
    // The gap this closes: the admission of uncertainty used to require EVERY check to fail. Here
    // one search ANSWERED and found too little, and the other never ran — `survivors` is empty and
    // "every check failed" is false, so the screen used to tell the operator, in front of the
    // client, that nothing was running on their beat. It does not know that.
    modelReturns([
      { topic: 'Thin', reason: 'r' },
      { topic: 'Down', reason: 'r' },
    ])
    tavilySearchWithStatus.mockImplementation(async (query: string) =>
      query === 'Thin'
        ? { sources: sources(1), status: 'ok' }
        : { sources: null, status: 'unavailable' },
    )

    const result = await suggest()

    expect(result.status).toBe('ok')
    if (result.status !== 'ok') return
    expect(result.verified).toBe(false)
    expect(result.topics.length).toBeGreaterThan(0)
  })

  it('treats a thrown search as unavailable rather than as an empty result', async () => {
    modelReturns([{ topic: 'One', reason: 'r' }])
    tavilySearchWithStatus.mockRejectedValue(new Error('network down'))

    const result = await suggest()

    expect(result.status).toBe('ok')
    if (result.status !== 'ok') return
    expect(result.verified).toBe(false)
  })
})

describe('suggestFirstTopics — it never throws, and never 500s the last screen of onboarding', () => {
  it('reports the empty cupboard when the interview never captured what they cover', async () => {
    getCurrentInterview.mockResolvedValue({ captured_answers: {} })

    expect((await suggest()).status).toBe('no_topics_covered')
    // And it does not guess from the workspace name, which would be the generic suggestion KD9
    // exists to forbid.
    expect(callOpenRouter).not.toHaveBeenCalled()
  })

  it('reports the empty cupboard when there is no interview at all', async () => {
    getCurrentInterview.mockResolvedValue(null)

    expect((await suggest()).status).toBe('no_topics_covered')
  })

  it('falls through silently when the model throws', async () => {
    callOpenRouter.mockRejectedValue(new Error('provider exploded'))

    expect((await suggest()).status).toBe('unavailable')
  })

  it('falls through silently when the model returns unparseable output', async () => {
    callOpenRouter.mockResolvedValue('I am not JSON')

    expect((await suggest()).status).toBe('unavailable')
  })

  it('falls through silently when the model returns the wrong shape', async () => {
    callOpenRouter.mockResolvedValue(JSON.stringify({ suggestions: ['nope'] }))

    expect((await suggest()).status).toBe('unavailable')
  })

  it('discards malformed entries rather than rendering a card with a missing half', async () => {
    callOpenRouter.mockResolvedValue(
      JSON.stringify({
        topics: [
          { topic: 'Good one', reason: 'A real reason.' },
          { topic: 'No reason' },
          { reason: 'No topic' },
          { topic: '   ', reason: '   ' },
        ],
      }),
    )
    tavilySearchWithStatus.mockResolvedValue({ sources: sources(4), status: 'ok' })

    const result = await suggest()

    expect(result.status).toBe('ok')
    if (result.status !== 'ok') return
    expect(result.topics).toHaveLength(1)
    expect(result.topics[0].topic).toBe('Good one')
  })

  it('survives an interview read that throws', async () => {
    getCurrentInterview.mockRejectedValue(new Error('db gone'))

    expect((await suggest()).status).toBe('no_topics_covered')
  })
})

describe('suggestFirstTopics — the injection wrap', () => {
  it('wraps the client answer in the REGISTERED tag, not a bare string', async () => {
    modelReturns([{ topic: 'One', reason: 'r' }])
    tavilySearchWithStatus.mockResolvedValue({ sources: sources(4), status: 'ok' })

    await suggest()

    // The tag has to be `topics_covered` because that is the name registered in
    // STRIPPED_TAG_NAMES. An unregistered tag can be closed and escaped from by the client's own
    // pasted text, and the wrap would be decoration.
    const userPrompt = callOpenRouter.mock.calls[0][1] as string
    expect(userPrompt).toContain('<topics_covered>')
    expect(userPrompt).toContain('</topics_covered>')
  })
})
