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
import { asksForOlderCoverage, clampWindowDays, guardWidenSearch, WINDOWED_THIN_WIDEN_CAP } from '@/lib/ai/recency-window'
import { createTurnRecencyState } from '../agent-tools'
import { guardTurnWidenSearch, recordIgnoredWiden, recordResearchThinness } from '../widen-guard'

beforeEach(() => appendTaskEventMock.mockClear())

describe('guardWidenSearch — the decision table', () => {
  const base = { widen: 'all' as const, olderCoverageAsked: false, operatorSetWindow: false, earlierSearchThin: false }
  const kept = { ignored: null, clampedTo: null, discloseLift: false }

  it('a first call with an unrequested widen is ignored', () => {
    expect(guardWidenSearch(base)).toEqual({ widen: undefined, ignored: 'all', clampedTo: null, discloseLift: false })
  })

  it('first call + operator window + "all" → ignored (nothing has come back thin yet)', () => {
    expect(guardWidenSearch({ ...base, operatorSetWindow: true })).toEqual({ widen: undefined, ignored: 'all', clampedTo: null, discloseLift: false })
  })

  it('the operator asking for older or background coverage keeps it, in full', () => {
    expect(guardWidenSearch({ ...base, olderCoverageAsked: true })).toEqual({ widen: 'all', ...kept })
    expect(guardWidenSearch({ ...base, olderCoverageAsked: true, operatorSetWindow: true, earlierSearchThin: true })).toEqual({ widen: 'all', ...kept })
  })

  it('no operator window + a thin search keeps it — unchanged, no cap', () => {
    expect(guardWidenSearch({ ...base, widen: 'month', earlierSearchThin: true })).toEqual({ widen: 'month', ...kept })
    expect(guardWidenSearch({ ...base, earlierSearchThin: true })).toEqual({ widen: 'all', ...kept })
  })

  it.each(['all', 'year', 'month'] as const)('thin + operator window + %j → clamped to a week, and disclosed', (widen) => {
    expect(guardWidenSearch({ ...base, widen, operatorSetWindow: true, earlierSearchThin: true }))
      .toEqual({ widen: 'week', ignored: widen, clampedTo: 'week', discloseLift: true })
  })

  it('thin + operator window + "week" → allowed as sent, and disclosed', () => {
    expect(guardWidenSearch({ ...base, widen: 'week', operatorSetWindow: true, earlierSearchThin: true }))
      .toEqual({ widen: 'week', ignored: null, clampedTo: null, discloseLift: true })
  })

  it('the cap is a week, and never more — the day count every clamp resolves to', () => {
    expect(WINDOWED_THIN_WIDEN_CAP).toBe('week')
    const clamped = guardWidenSearch({ ...base, operatorSetWindow: true, earlierSearchThin: true })
    // "latest" is a 2-day window; clamped, the search runs 7 days — never 30, 365 or unbounded.
    expect(clampWindowDays(2, clamped.widen)).toBe(7)
  })

  it('no widen asked → nothing to ignore', () => {
    expect(guardWidenSearch({ ...base, widen: undefined })).toEqual({ widen: undefined, ...kept })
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

describe('ENG-991 — a strict (scheduled) window is never lifted by the model', () => {
  const base = { widen: 'all' as const, olderCoverageAsked: false, operatorSetWindow: true, earlierSearchThin: true }

  it('ignores a widen even after a thin search, which a chat turn would honour up to a week', () => {
    expect(guardWidenSearch(base).widen).toBe('week')
    expect(guardWidenSearch({ ...base, strictWindow: true })).toEqual({
      widen: undefined, ignored: 'all', clampedTo: null, discloseLift: false,
    })
    expect(guardWidenSearch({ ...base, operatorSetWindow: false, strictWindow: true }).widen).toBeUndefined()
  })

  it('an instruction that asked for older coverage still gets its widen', () => {
    expect(guardWidenSearch({ ...base, olderCoverageAsked: true, strictWindow: true }).widen).toBe('all')
  })

  it('reaches the turn-state wrapper', () => {
    const state = { timeWordsPresent: true, olderCoverageAsked: false, thinSearchSeen: true }
    expect(guardTurnWidenSearch('month', state).widen).toBe('week')
    expect(guardTurnWidenSearch('month', state, true).widen).toBeUndefined()
  })
})

describe('guardTurnWidenSearch — reads only server-held turn state', () => {
  it('fails closed with no turn state: a widen nobody can vouch for is ignored', () => {
    expect(guardTurnWidenSearch('all', undefined)).toEqual({ widen: undefined, ignored: 'all', clampedTo: null, discloseLift: false })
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
    await recordIgnoredWiden({ ignored: 'all', clampedTo: null }, audit)
    expect(appendTaskEventMock).toHaveBeenCalledOnce()
    const event = (appendTaskEventMock.mock.calls[0] as unknown[])[0] as { eventType: string; eventKey: string; metadata: unknown }
    expect(event.eventType).toBe('research_widen_ignored')
    expect(event.eventKey).toBe(`${audit.taskId}:research-widen-ignored:call_1`)
    // The schema is strict and `.parse()`d on write — an undeclared key would be a lost record.
    expect(agentTaskEventMetadataSchema.parse(event.metadata)).toMatchObject({
      widenSearchIgnored: { requested: 'all', operatorSetWindow: true },
    })
  })

  it('a CLAMP is the same countable row, with clampedTo set', async () => {
    await recordIgnoredWiden({ ignored: 'all', clampedTo: 'week' }, audit)
    const event = (appendTaskEventMock.mock.calls[0] as unknown[])[0] as { eventType: string; metadata: unknown }
    expect(event.eventType).toBe('research_widen_ignored')
    expect(agentTaskEventMetadataSchema.parse(event.metadata)).toMatchObject({
      widenSearchIgnored: { requested: 'all', operatorSetWindow: true, clampedTo: 'week' },
    })
  })

  it('writes nothing when nothing was ignored', async () => {
    await recordIgnoredWiden({ ignored: null, clampedTo: null }, audit)
    expect(appendTaskEventMock).not.toHaveBeenCalled()
  })
})
