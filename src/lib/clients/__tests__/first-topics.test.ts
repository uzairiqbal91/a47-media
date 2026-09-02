import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const callOpenRouter = vi.fn()
const tavilySearchWithStatus = vi.fn()
const getCurrentInterview = vi.fn()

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

vi.mock('@/lib/ai/research-topic', () => ({
  tavilySearchWithStatus: (...args: unknown[]) => tavilySearchWithStatus(...args),
}))

vi.mock('../interview-persistence', () => ({
  getCurrentInterview: (...args: unknown[]) => getCurrentInterview(...args),
}))

const { suggestFirstTopics } = await import('../first-topics')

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
const db = {} as SupabaseClient

function sources(n: number) {
  return Array.from({ length: n }, (_, i) => ({ url: `https://example.com/${i}`, title: `s${i}` }))
}

function modelReturns(topics: Array<{ topic: string; reason: string }>) {
  callOpenRouter.mockResolvedValue(JSON.stringify({ topics }))
}

beforeEach(() => {
  callOpenRouter.mockReset()
  tavilySearchWithStatus.mockReset()
  getCurrentInterview.mockReset()
  getCurrentInterview.mockResolvedValue({
    captured_answers: { topics_covered: 'UAE banking, fintech regulation, sovereign funds' },
  })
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

    const result = await suggestFirstTopics(db, WS)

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

    expect((await suggestFirstTopics(db, WS)).status).toBe('beat_is_quiet')
  })

  it('says the beat is quiet rather than widening the search (R15 / ENG-176)', async () => {
    modelReturns([
      { topic: 'One', reason: 'r' },
      { topic: 'Two', reason: 'r' },
    ])
    tavilySearchWithStatus.mockResolvedValue({ sources: [], status: 'empty' })

    const result = await suggestFirstTopics(db, WS)

    expect(result.status).toBe('beat_is_quiet')
    // Exactly one search per candidate. A retry with a broadened query would be the silent
    // fallback ENG-176 exists to forbid.
    expect(tavilySearchWithStatus).toHaveBeenCalledTimes(2)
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

    const result = await suggestFirstTopics(db, WS)

    expect(result.status).toBe('ok')
    if (result.status !== 'ok') return
    expect(result.topics).toHaveLength(2)
  })

  it('caps at three even when more survive', async () => {
    modelReturns(
      ['One', 'Two', 'Three', 'Four', 'Five'].map((topic) => ({ topic, reason: 'r' })),
    )
    tavilySearchWithStatus.mockResolvedValue({ sources: sources(5), status: 'ok' })

    const result = await suggestFirstTopics(db, WS)

    expect(result.status).toBe('ok')
    if (result.status !== 'ok') return
    expect(result.topics).toHaveLength(3)
  })
})

describe('suggestFirstTopics — "we could not check" is not "there is nothing"', () => {
  it('offers the angles UNVERIFIED when every search was unavailable', async () => {
    modelReturns([
      { topic: 'One', reason: 'r' },
      { topic: 'Two', reason: 'r' },
    ])
    tavilySearchWithStatus.mockResolvedValue({ sources: null, status: 'unavailable' })

    const result = await suggestFirstTopics(db, WS)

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

    const result = await suggestFirstTopics(db, WS)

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

    const result = await suggestFirstTopics(db, WS)

    expect(result.status).toBe('ok')
    if (result.status !== 'ok') return
    expect(result.verified).toBe(false)
    expect(result.topics.length).toBeGreaterThan(0)
  })

  it('treats a thrown search as unavailable rather than as an empty result', async () => {
    modelReturns([{ topic: 'One', reason: 'r' }])
    tavilySearchWithStatus.mockRejectedValue(new Error('network down'))

    const result = await suggestFirstTopics(db, WS)

    expect(result.status).toBe('ok')
    if (result.status !== 'ok') return
    expect(result.verified).toBe(false)
  })
})

describe('suggestFirstTopics — it never throws, and never 500s the last screen of onboarding', () => {
  it('reports the empty cupboard when the interview never captured what they cover', async () => {
    getCurrentInterview.mockResolvedValue({ captured_answers: {} })

    expect((await suggestFirstTopics(db, WS)).status).toBe('no_topics_covered')
    // And it does not guess from the workspace name, which would be the generic suggestion KD9
    // exists to forbid.
    expect(callOpenRouter).not.toHaveBeenCalled()
  })

  it('reports the empty cupboard when there is no interview at all', async () => {
    getCurrentInterview.mockResolvedValue(null)

    expect((await suggestFirstTopics(db, WS)).status).toBe('no_topics_covered')
  })

  it('falls through silently when the model throws', async () => {
    callOpenRouter.mockRejectedValue(new Error('provider exploded'))

    expect((await suggestFirstTopics(db, WS)).status).toBe('unavailable')
  })

  it('falls through silently when the model returns unparseable output', async () => {
    callOpenRouter.mockResolvedValue('I am not JSON')

    expect((await suggestFirstTopics(db, WS)).status).toBe('unavailable')
  })

  it('falls through silently when the model returns the wrong shape', async () => {
    callOpenRouter.mockResolvedValue(JSON.stringify({ suggestions: ['nope'] }))

    expect((await suggestFirstTopics(db, WS)).status).toBe('unavailable')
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

    const result = await suggestFirstTopics(db, WS)

    expect(result.status).toBe('ok')
    if (result.status !== 'ok') return
    expect(result.topics).toHaveLength(1)
    expect(result.topics[0].topic).toBe('Good one')
  })

  it('survives an interview read that throws', async () => {
    getCurrentInterview.mockRejectedValue(new Error('db gone'))

    expect((await suggestFirstTopics(db, WS)).status).toBe('no_topics_covered')
  })
})

describe('suggestFirstTopics — the injection wrap', () => {
  it('wraps the client answer in the REGISTERED tag, not a bare string', async () => {
    modelReturns([{ topic: 'One', reason: 'r' }])
    tavilySearchWithStatus.mockResolvedValue({ sources: sources(4), status: 'ok' })

    await suggestFirstTopics(db, WS)

    // The tag has to be `topics_covered` because that is the name registered in
    // STRIPPED_TAG_NAMES. An unregistered tag can be closed and escaped from by the client's own
    // pasted text, and the wrap would be decoration.
    const userPrompt = callOpenRouter.mock.calls[0][1] as string
    expect(userPrompt).toContain('<topics_covered>')
    expect(userPrompt).toContain('</topics_covered>')
  })
})
