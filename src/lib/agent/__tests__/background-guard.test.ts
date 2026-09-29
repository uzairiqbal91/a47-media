/**
 * ENG-890 follow-up (PR #1247 review, round 2 finding 2, round 3 findings 4, 6, 12 and 15) — GPT-6 Sol
 * fills every optional research field, so `background_topics` is honoured only when the operator's own
 * words asked for background — not negated, not in quoted copy — and what the guard drops is reported.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const appendTaskEventMock = vi.hoisted(() => vi.fn(async () => ({})))
const requestWordsMock = vi.hoisted(() => vi.fn())

vi.mock('@/lib/agent/durable/task-event-store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/agent/durable/task-event-store')>()),
  appendTaskEvent: appendTaskEventMock,
}))
vi.mock('@/lib/content/operator-brief', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/content/operator-brief')>()),
  loadOperatorRequestWords: requestWordsMock,
}))

import {
  guardBackgroundTopics,
  loadBackgroundGuardWords,
  operatorAsksForBackground,
  partIsInOperatorWords,
  recordIgnoredBackground,
  runBackgroundGuard,
} from '@/lib/agent/background-guard'
import { agentTaskEventMetadataSchema } from '@/lib/agent/durable/task-event-store'

const TOP_GLOVE_ASK = 'Make a 6-slide carousel highlighting one Bursa Malaysia listed company: Top Glove. Give its origin story and its business outlook, supplemented with the key numbers. Don\'t ask me any questions, go ahead and make it now.'
const PLAIN_NEWS_ASK = 'Make a carousel on Top Glove\'s latest quarterly results.'
const MAIN = 'Top Glove latest results and business outlook'
const TASK_ID = '10000000-0000-4000-8000-000000000001'

const words = (over: Partial<Record<string, unknown>> = {}) => ({
  brief: null, context: null, plannedHeadline: null, message: '', requestMessages: [], earlierMessages: [],
  requestAnswers: [], conversationAnswers: [], readFailed: false, ...over,
})

beforeEach(() => {
  appendTaskEventMock.mockClear()
  requestWordsMock.mockReset()
})

describe('the operator asks for background', () => {
  it.each([
    TOP_GLOVE_ASK,
    'A profile of Maybank and where it goes next',
    'Tell the history of Petronas, and also the latest results',
    'How Oiltek started and what it sells today',
    'Carousel tentang sejarah Top Glove dan keputusan terkini',
    '做一个关于丰田历史和最新业绩的轮播',
  ])('%s → yes', (text) => {
    expect(operatorAsksForBackground(text)).toBe(true)
  })

  it.each([
    PLAIN_NEWS_ASK,
    'Use a dark background and our logo',
    'End with link in profile',
    'Post it on our Instagram profile',
    'Match the audience profile',
    'Latest results, key numbers only',
    // Round 3, finding 6 — negated, or only inside quoted copy.
    'Top Glove results only — no history or background',
    'The latest numbers, without the backstory',
    'Skip the history, just the results',
    'Use our tagline "a history of quality since 1991" on the cover',
    'Caption: \'our origins in Klang\' — then the results',
  ])('%s → no', (text) => {
    expect(operatorAsksForBackground(text)).toBe(false)
  })
})

describe('guardBackgroundTopics', () => {
  it('a plain news ask drops a Sol-style "Company background" and says which part', () => {
    expect(guardBackgroundTopics(['Company background'], PLAIN_NEWS_ASK, MAIN)).toEqual({
      kept: [],
      dropped: ['Company background'],
      ignored: { count: 1, reason: 'not_asked' },
    })
  })

  it('the Top Glove origin + outlook ask keeps its origin part', () => {
    expect(guardBackgroundTopics(['Top Glove founding history and origin story'], TOP_GLOVE_ASK, MAIN)).toEqual({
      kept: ['Top Glove founding history and origin story'],
      dropped: [],
      ignored: null,
    })
  })

  it('a part in the operator\'s own words is kept even with no background cue — unless they negated it', () => {
    const ask = 'Top Glove results, plus its labour record'
    expect(partIsInOperatorWords('Top Glove labour record', ask, MAIN)).toBe(true)
    expect(partIsInOperatorWords('Company background', 'Top Glove results, no company background', MAIN)).toBe(false)
    expect(guardBackgroundTopics(['Top Glove labour record', 'Company background'], ask, MAIN).kept).toEqual(['Top Glove labour record'])
  })

  it('no operator words at all (no such turn): nothing is shown to be asked for', () => {
    expect(guardBackgroundTopics(['Top Glove founding history'], null, MAIN)).toEqual({
      kept: [],
      dropped: ['Top Glove founding history'],
      ignored: { count: 1, reason: 'unverifiable' },
    })
  })
})

describe('runBackgroundGuard — what both producers run', () => {
  const input = { topic: MAIN, taskId: TASK_ID, workspaceId: 'w1', conversationId: 'c1', toolCallId: 'call_1' }

  it('round 3, finding 12 — filler only ("none", "N/A — none"): no part, and no read of the operator\'s words at all', async () => {
    expect(await runBackgroundGuard({} as never, ['none', 'N/A — none', ' '], input)).toEqual({ kept: [], notResearched: [], readFailed: false })
    expect(await runBackgroundGuard({} as never, undefined, input)).toEqual({ kept: [], notResearched: [], readFailed: false })
    expect(requestWordsMock).not.toHaveBeenCalled()
  })

  it('round 3, finding 4 — the parts it drops come back as not-researched entries with their reason', async () => {
    requestWordsMock.mockResolvedValue(words({ message: PLAIN_NEWS_ASK }))
    const guarded = await runBackgroundGuard({} as never, ['Company background', 'none'], input)
    expect(guarded).toEqual({ kept: [], notResearched: [{ part: 'Company background', reason: 'not_asked' }], readFailed: false })
    expect(requestWordsMock).toHaveBeenCalledWith({}, { taskId: TASK_ID, workspaceId: 'w1', conversationId: 'c1' })
  })

  it('reads this request\'s own words: the message, its earlier turns and its answers — the two-turn "origin story" → "go ahead" case', async () => {
    requestWordsMock.mockResolvedValue(words({ message: 'yes go ahead', requestMessages: ['Top Glove carousel: its origin story and outlook'], requestAnswers: ['6 slides'] }))
    expect(await loadBackgroundGuardWords({} as never, input)).toEqual({
      words: 'yes go ahead\nTop Glove carousel: its origin story and outlook\n6 slides',
      readFailed: false,
    })
    expect((await runBackgroundGuard({} as never, ['Top Glove founding history'], input)).kept).toEqual(['Top Glove founding history'])
  })

  it('a failed read is reported for the caller to retry, never read as "they did not ask"; no turn → unverifiable', async () => {
    requestWordsMock.mockResolvedValue(words({ readFailed: true }))
    expect(await runBackgroundGuard({} as never, ['Top Glove founding history'], input)).toEqual({ kept: [], notResearched: [], readFailed: true })
    requestWordsMock.mockResolvedValue(null)
    expect(await runBackgroundGuard({} as never, ['Top Glove founding history'], input)).toEqual({
      kept: [],
      notResearched: [{ part: 'Top Glove founding history', reason: 'unverifiable' }],
      readFailed: false,
    })
  })

  it('a drop is recorded as a count and a reason only, and the metadata passes the strict event schema', async () => {
    await recordIgnoredBackground({ ignored: { count: 2, reason: 'not_asked' } }, { taskId: TASK_ID, workspaceId: 'w1', toolCallId: 'call_1' })
    expect(appendTaskEventMock).toHaveBeenCalledWith(expect.objectContaining({
      eventType: 'research_background_ignored',
      metadata: { taskId: TASK_ID, toolCallId: 'call_1', backgroundIgnored: { count: 2, reason: 'not_asked' } },
    }))
    const [{ metadata }] = appendTaskEventMock.mock.calls[0] as unknown as [{ metadata: unknown }]
    expect(agentTaskEventMetadataSchema.safeParse(metadata).success).toBe(true)
  })
})
