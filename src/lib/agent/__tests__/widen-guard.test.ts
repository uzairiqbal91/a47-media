/**
 * ENG-848 — the server decides whether a model's `widen_search` is honoured.
 *
 * GPT-6 Sol sent `widen_search: "all"` / `"month"` on every first research call of the chat replay,
 * unasked. These pin the decision table, the operator-words detector it reads, what counts as a thin
 * search, and the countable record of every ignored widen. Both producers are driven end to end in
 * `research-outcome-state.test.ts` (inline) and `content-research-identity.test.ts` (durable).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const appendTaskEventMock = vi.hoisted(() => vi.fn(async () => undefined))
vi.mock('@/lib/agent/durable/task-event-store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/agent/durable/task-event-store')>()),
  appendTaskEvent: appendTaskEventMock,
}))

import { agentTaskEventMetadataSchema } from '@/lib/agent/durable/task-event-store'
import { asksForOlderCoverage, guardWidenSearch } from '@/lib/ai/recency-window'
import { createTurnRecencyState } from '../agent-tools'
import { guardTurnWidenSearch, recordIgnoredWiden, recordResearchThinness } from '../widen-guard'

beforeEach(() => appendTaskEventMock.mockClear())

describe('guardWidenSearch — the decision table', () => {
  const base = { widen: 'all' as const, olderCoverageAsked: false, operatorSetWindow: false, earlierSearchThin: false }

  it('a first call with an unrequested widen is ignored', () => {
    expect(guardWidenSearch(base)).toEqual({ widen: undefined, ignored: 'all' })
  })

  it('the operator asking for older or background coverage keeps it', () => {
    expect(guardWidenSearch({ ...base, olderCoverageAsked: true })).toEqual({ widen: 'all', ignored: null })
    expect(guardWidenSearch({ ...base, olderCoverageAsked: true, operatorSetWindow: true })).toEqual({ widen: 'all', ignored: null })
  })

  it('a follow-up after a thin search keeps it — today\'s behaviour for a legitimate widen', () => {
    expect(guardWidenSearch({ ...base, widen: 'month', earlierSearchThin: true })).toEqual({ widen: 'month', ignored: null })
  })

  it('a window the operator\'s own words set is never lifted by the model, even after a thin search', () => {
    expect(guardWidenSearch({ ...base, operatorSetWindow: true, earlierSearchThin: true })).toEqual({ widen: undefined, ignored: 'all' })
  })

  it('no widen asked → nothing to ignore', () => {
    expect(guardWidenSearch({ ...base, widen: undefined })).toEqual({ widen: undefined, ignored: null })
  })
})

describe('asksForOlderCoverage — read from the operator\'s own words', () => {
  it.each([
    'Give me the background on the Akamai deal',
    'write a history of Malaysian palm oil',
    'a timeline of the DAP convention',
    'look further back, the last search was too thin',
    'what is the backstory here?',
    'include older coverage too',
    'how it all started',
  ])('yes: %j', (message) => expect(asksForOlderCoverage(message)).toBe(true))

  it.each([
    'Write one short LinkedIn text post based on this X thread: https://x.com/NASA/status/1',
    'Make a 3-slide Instagram carousel about Akamai\'s $11.6 billion cloud deal with Anthropic.',
    'the latest on the malaysia DAP convention',
    'research and then write an article about the top 30 AI leaders to watch in Malaysia in 2027',
    'instead of illustrations, can you use real images instead',
    // From the replay: the operator's own copy, in quotes, is not an ask about the search.
    'I want to use this opening hook: "If I could go back, I\'d do one thing differently.."',
    'Use this line: “A look back at the decades of struggle”',
    'go back to the previous version of slide 2',
  ])('no: %j', (message) => expect(asksForOlderCoverage(message)).toBe(false))

  it('is fixed onto the turn at creation, beside the time words', () => {
    expect(createTurnRecencyState('the latest on DAP, with the background', 'UTC')).toMatchObject({
      timeWordsPresent: true, olderCoverageAsked: true,
    })
    expect(createTurnRecencyState('make a carousel about DAP', 'UTC').olderCoverageAsked).toBe(false)
  })
})

describe('guardTurnWidenSearch — reads only server-held turn state', () => {
  it('fails closed with no turn state: a widen nobody can vouch for is ignored', () => {
    expect(guardTurnWidenSearch('all', undefined)).toEqual({ widen: undefined, ignored: 'all' })
  })
})

describe('recordResearchThinness', () => {
  const quality = { dropped_count: 0, reasons: [], refill_ran: false, refill_skipped_no_budget: false, final_searched_count: 5 }
  const recency = { requested_days: 7, effective_days: 7, widened: false, newest_source_date: null, posture: 'current_news' as const, forced_news: false }

  it.each([
    ['nothing survived', { ok: false as const, reason: 'no_survivors' as const }],
    ['the synthesiser reported an empty search', { ok: false as const, reason: 'absence_report' as const }],
    ['the ladder had to climb', { ok: true as const, recency: { ...recency, widened: true }, sourceQuality: quality }],
    ['the gate left the set thin and refilled', { ok: true as const, recency, sourceQuality: { ...quality, refill_ran: true } }],
  ])('thin: %s', (_label, outcome) => {
    const state = { timeWordsPresent: false }
    recordResearchThinness(state, outcome)
    expect(state).toMatchObject({ thinSearchSeen: true })
  })

  it.each([
    ['an outage (widening would not help)', { ok: false as const, reason: 'backend_unavailable' as const }],
    ['a refused pasted link', { ok: false as const, reason: 'pinned_read_failed' as const }],
    ['a full, clean result', { ok: true as const, recency, sourceQuality: quality }],
    ['a legacy result with neither report', { ok: true as const }],
  ])('not thin: %s', (_label, outcome) => {
    const state: { timeWordsPresent: boolean; thinSearchSeen?: boolean } = { timeWordsPresent: false }
    recordResearchThinness(state, outcome)
    expect(state.thinSearchSeen).toBeUndefined()
  })
})

describe('recordIgnoredWiden — one countable event per ignored widen', () => {
  const audit = {
    taskId: '10000000-0000-4000-8000-000000000001',
    workspaceId: '50000000-0000-4000-8000-000000000005',
    toolCallId: 'call_1',
    timeWordsPresent: true,
  }

  it('writes research_widen_ignored with metadata the strict event schema accepts', async () => {
    await recordIgnoredWiden('all', audit)
    expect(appendTaskEventMock).toHaveBeenCalledOnce()
    const event = (appendTaskEventMock.mock.calls[0] as unknown[])[0] as { eventType: string; eventKey: string; metadata: unknown }
    expect(event.eventType).toBe('research_widen_ignored')
    expect(event.eventKey).toBe(`${audit.taskId}:research-widen-ignored:call_1`)
    // The schema is strict and `.parse()`d on write — an undeclared key would be a lost record.
    expect(agentTaskEventMetadataSchema.parse(event.metadata)).toMatchObject({
      widenSearchIgnored: { requested: 'all', operatorSetWindow: true },
    })
  })

  it('writes nothing when nothing was ignored', async () => {
    await recordIgnoredWiden(null, audit)
    expect(appendTaskEventMock).not.toHaveBeenCalled()
  })
})
