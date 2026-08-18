/**
 * ENG-335 U6 — the block the model reads, and the audit row a widening leaves behind.
 *
 * The cross-layer survival of these fields is asserted in `tool-registry.test.ts` (both output
 * contracts) and `step-metadata-contract.test.ts` (both metadata schemas). What is left is the
 * module's own behaviour: what the note actually says, and the two properties the audit write has to
 * hold — idempotent under durable replay, and never able to fail a research result that already
 * succeeded.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const appendTaskEventMock = vi.fn()

vi.mock('@/lib/agent/durable/task-event-store', () => ({
  appendTaskEvent: (...args: unknown[]) => appendTaskEventMock(...args),
}))

import {
  parseRecencyWindowReport,
  recencyWindowFailureNote,
  recencyWindowFields,
  recordRecencyWidening,
  type RecencyWindowReport,
} from '../recency-window-fields'

const TASK_ID = '10000000-0000-4000-8000-000000000001'
const WORKSPACE_ID = '50000000-0000-4000-8000-000000000005'

const report = (over: Partial<RecencyWindowReport> = {}): RecencyWindowReport => ({
  requested_days: 2,
  effective_days: 30,
  widened: true,
  newest_source_date: '2026-08-01',
  posture: 'current_news',
  forced_news: true,
  ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  appendTaskEventMock.mockResolvedValue({})
})

describe('the model-facing block (R12)', () => {
  it('a WIDENED run instructs the agent to say so, with both windows and the newest date', () => {
    const { recency } = recencyWindowFields(report())

    expect(recency.widened).toBe(true)
    expect(recency.note).toContain('over the last 48 hours')
    expect(recency.note).toContain('over the last 30 days')
    expect(recency.note).toContain('2026-08-01')
    expect(recency.note).toMatch(/TELL THE OPERATOR THIS/)
    expect(recency.note).toMatch(/Do NOT describe these sources as recent/)
  })

  it('an unwidened run states the window and points at widen_search, without demanding an announcement', () => {
    const { recency } = recencyWindowFields(report({ requested_days: 7, effective_days: 7, widened: false }))

    expect(recency.note).toContain('over the last 7 days')
    expect(recency.note).toContain('widen_search')
    // Narrating an unremarkable window every turn trains the operator to skip the sentence that
    // matters when it finally does.
    expect(recency.note).not.toMatch(/TELL THE OPERATOR THIS/)
  })

  it('describes an unbounded window in words, not as a null', () => {
    const { recency } = recencyWindowFields(report({ effective_days: null }))

    expect(recency.note).toContain('with no date limit')
    expect(recency.note).not.toContain('null')
  })

  it('the failure note carries the fact and none of the agent-directed instructions', () => {
    // It is copied verbatim into a chat notice a HUMAN reads; "call research_topic again with
    // widen_search" reads to them as gibberish.
    const note = recencyWindowFailureNote(report())

    expect(note).toContain('over the last 30 days')
    expect(note).toContain('2026-08-01')
    expect(note).not.toContain('widen_search')
    expect(note).not.toMatch(/TELL THE OPERATOR/)
  })

  it('parses a checkpoint report and tolerates one written before the field existed', () => {
    expect(parseRecencyWindowReport(report())).toEqual(report())
    expect(parseRecencyWindowReport(undefined)).toBeUndefined()
    expect(parseRecencyWindowReport({ requested_days: 2 })).toBeUndefined()
    // Strict: an undeclared sibling key is a reject, not a silent carry.
    expect(parseRecencyWindowReport({ ...report(), operatorMessage: 'hi' })).toBeUndefined()
  })
})

describe('the widening audit row (R5, R12)', () => {
  it('writes ONE row, keyed on the task and the model’s own tool-call id', async () => {
    await recordRecencyWidening(report(), {
      taskId: TASK_ID, workspaceId: WORKSPACE_ID, toolCallId: 'toolu_01',
    })

    expect(appendTaskEventMock).toHaveBeenCalledTimes(1)
    const [input] = appendTaskEventMock.mock.calls[0]
    expect(input).toMatchObject({
      taskId: TASK_ID,
      workspaceId: WORKSPACE_ID,
      eventType: 'research_recency_widened',
      eventKey: `${TASK_ID}:research-recency-widened:toolu_01`,
      metadata: {
        researchRecency: {
          requestedDays: 2,
          effectiveDays: 30,
          newestSourceDate: '2026-08-01',
          posture: 'current_news',
          forcedNews: true,
        },
      },
    })
  })

  it('is idempotent under replay — the same tool call produces the same event key', async () => {
    const audit = { taskId: TASK_ID, workspaceId: WORKSPACE_ID, toolCallId: 'toolu_01' }
    await recordRecencyWidening(report(), audit)
    await recordRecencyWidening(report(), audit)

    const keys = appendTaskEventMock.mock.calls.map(([input]) => input.eventKey)
    expect(new Set(keys).size).toBe(1)
  })

  it('writes NOTHING for a run that found what it asked for', async () => {
    await recordRecencyWidening(report({ widened: false }), {
      taskId: TASK_ID, workspaceId: WORKSPACE_ID, toolCallId: 'toolu_01',
    })

    expect(appendTaskEventMock).not.toHaveBeenCalled()
  })

  it('never fails the research result when the audit write fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    appendTaskEventMock.mockRejectedValue(new Error('agent_task_events unreachable'))

    await expect(recordRecencyWidening(report(), {
      taskId: TASK_ID, workspaceId: WORKSPACE_ID, toolCallId: 'toolu_01',
    })).resolves.toBeUndefined()

    expect(error).toHaveBeenCalled()
    error.mockRestore()
  })

  it('says so out loud when there is no task to hang the record on', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    await recordRecencyWidening(report(), { taskId: null, workspaceId: null })

    // An uncounted widening that looks counted is how "how often does this happen?" gets the wrong
    // answer — so the gap is logged rather than passed over.
    expect(appendTaskEventMock).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('no record written'))
    warn.mockRestore()
  })
})
