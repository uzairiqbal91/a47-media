/**
 * ENG-276 U5 — the block the model reads, and the audit row a gate firing leaves behind.
 *
 * The cross-layer survival of these fields is asserted in `tool-registry.test.ts` (both output
 * contracts) and `step-metadata-contract.test.ts` (both metadata schemas), exactly as the recency
 * block's is. What is left is the module's own behaviour: what the note actually says, and the two
 * properties the audit write has to hold — idempotent under durable replay, and never able to fail a
 * research result that already succeeded.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const appendTaskEventMock = vi.fn()

vi.mock('@/lib/agent/durable/task-event-store', () => ({
  appendTaskEvent: (...args: unknown[]) => appendTaskEventMock(...args),
}))

import {
  parseSourceQualityReport,
  recordSourceQualityDrops,
  sourceQualityFailureNote,
  sourceQualityFields,
  type SourceQualityReport,
} from '../source-quality-fields'

const TASK_ID = '10000000-0000-4000-8000-000000000001'
const WORKSPACE_ID = '50000000-0000-4000-8000-000000000005'
const FILL_TARGET = 5

const report = (over: Partial<SourceQualityReport> = {}): SourceQualityReport => ({
  dropped_count: 2,
  reasons: ['off_topic'],
  refill_ran: false,
  refill_skipped_no_budget: false,
  final_searched_count: 5,
  ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  // The real `appendTaskEvent` returns a promise the module `.catch`es; a bare `vi.fn()` returns
  // undefined, which would fail every write for a reason that has nothing to do with this module.
  appendTaskEventMock.mockResolvedValue(undefined)
})

describe('sourceQualityFields — the note (R11)', () => {
  it('AE6 — drops with a FULL cited set still produce a note naming the count and the reason', () => {
    // The case the intuitive design misses. Nothing about this run looks unusual from the outside, so
    // without a note the operator never learns what their sourcing was protected from — and "did the
    // gate run on this piece?" has no answer at all.
    const { source_quality: q } = sourceQualityFields(report(), FILL_TARGET)
    expect(q.dropped_count).toBe(2)
    expect(q.note).toContain('removed 2 sources')
    expect(q.note).toContain('not actually about the topic')
    expect(q.note).toContain('full set of sources')
    expect(q.note).toContain('TELL THE OPERATOR')
  })

  it('AE5 — a THIN set leads with the thinness and forbids calling the piece well sourced', () => {
    const { source_quality: q } = sourceQualityFields(
      report({ dropped_count: 4, final_searched_count: 2, refill_ran: true }),
      6,
    )
    expect(q.note).toContain('A broader second search ran and could not fill the gap')
    expect(q.note).toContain('written from 2 sources rather than the 6')
    expect(q.note).toContain('evidence is thin')
    expect(q.note).toContain('do NOT present the piece as comprehensively sourced')
  })

  it('distinguishes "we tried and it did not help" from "we could not try"', () => {
    // Collapsing these into one flag is how a budget problem gets reported as a coverage problem.
    const tried = sourceQualityFields(
      report({ dropped_count: 3, final_searched_count: 1, refill_ran: true }),
      FILL_TARGET,
    ).source_quality.note
    const couldNot = sourceQualityFields(
      report({ dropped_count: 3, final_searched_count: 1, refill_skipped_no_budget: true }),
      FILL_TARGET,
    ).source_quality.note
    expect(tried).toContain('broader second search ran')
    expect(couldNot).toContain('no time or fetch budget left')
    expect(couldNot).not.toContain('broader second search ran')
  })

  it('ZERO drops → the facts are present and the note is EMPTY', () => {
    // The block is always present (the model must be able to answer "did you filter anything?"), but
    // narrating "we removed nothing" every turn trains the operator to skip the sentence that
    // matters when it finally appears.
    const { source_quality: q } = sourceQualityFields(
      report({ dropped_count: 0, reasons: [] }),
      FILL_TARGET,
    )
    expect(q.note).toBe('')
    expect(q.dropped_count).toBe(0)
    expect(q.final_searched_count).toBe(5)
  })

  it('a thin set with NO drops gets no note — thinness alone is the recency block\'s story', () => {
    const { source_quality: q } = sourceQualityFields(
      report({ dropped_count: 0, reasons: [], final_searched_count: 1 }),
      FILL_TARGET,
    )
    expect(q.note).toBe('')
  })

  it('names EVERY reason a run hit, not just the first', () => {
    const { source_quality: q } = sourceQualityFields(
      report({ dropped_count: 3, reasons: ['off_topic', 'paid_placement'] }),
      FILL_TARGET,
    )
    expect(q.note).toContain('not actually about the topic')
    expect(q.note).toContain('a paid placement')
  })

  it('sizes "thin" against the RUN\'s target, not a hardcoded five', () => {
    // An operator who pasted four URLs needs one searched source to be full. Told they fell short of
    // five, they would go looking for a problem that does not exist.
    const { source_quality: q } = sourceQualityFields(
      report({ dropped_count: 1, final_searched_count: 1 }),
      1,
    )
    expect(q.note).toContain('full set of sources')
    expect(q.note).not.toContain('evidence is thin')
  })

  it('singularises one source rather than printing "1 sources"', () => {
    const { source_quality: q } = sourceQualityFields(report({ dropped_count: 1 }), FILL_TARGET)
    expect(q.note).toContain('removed 1 source ')
  })
})

describe('sourceQualityFailureNote — the HUMAN-readable line', () => {
  it('carries no agent-directed imperatives, because a human reads it verbatim', () => {
    const note = sourceQualityFailureNote(report())
    expect(note).toContain('2 sources were excluded')
    expect(note).not.toContain('TELL THE OPERATOR')
  })

  it('is empty when nothing was dropped', () => {
    expect(sourceQualityFailureNote(report({ dropped_count: 0, reasons: [] }))).toBe('')
  })
})

describe('parseSourceQualityReport — replay tolerance', () => {
  it('reads a well-formed report back', () => {
    expect(parseSourceQualityReport(report())).toEqual(report())
  })

  it('returns undefined for a checkpoint written BEFORE the field existed', () => {
    // A throw here would kill an in-flight turn on a field it never wrote. The article was real and
    // persisting it is the whole point of the operation.
    expect(parseSourceQualityReport(undefined)).toBeUndefined()
    expect(parseSourceQualityReport({})).toBeUndefined()
  })

  it('rejects an off-enum reason rather than passing it through to a prompt', () => {
    expect(parseSourceQualityReport({ ...report(), reasons: ['because_i_said_so'] })).toBeUndefined()
  })

  it('rejects an unknown key — the schema is strict, like the checkpoint that holds it', () => {
    expect(parseSourceQualityReport({ ...report(), dropped_urls: ['https://x.example'] })).toBeUndefined()
  })
})

describe('recordSourceQualityDrops — the audit row (R6)', () => {
  const audit = { taskId: TASK_ID, workspaceId: WORKSPACE_ID, toolCallId: 'call_1' }

  it('writes one row carrying the counts and the reasons', async () => {
    await recordSourceQualityDrops(report(), audit)
    expect(appendTaskEventMock).toHaveBeenCalledTimes(1)
    expect(appendTaskEventMock.mock.calls[0][0]).toMatchObject({
      taskId: TASK_ID,
      workspaceId: WORKSPACE_ID,
      eventType: 'source_quality_drops',
      metadata: { sourceQuality: { droppedCount: 2, reasons: ['off_topic'] } },
    })
  })

  it('never writes a row for a CLEAN run — a row per normal case is a table nobody can query', async () => {
    await recordSourceQualityDrops(report({ dropped_count: 0, reasons: [] }), audit)
    expect(appendTaskEventMock).not.toHaveBeenCalled()
  })

  it('is IDEMPOTENT under durable replay — the key is task + tool-call id', async () => {
    await recordSourceQualityDrops(report(), audit)
    await recordSourceQualityDrops(report(), audit)
    const keys = appendTaskEventMock.mock.calls.map((call) => call[0].eventKey)
    expect(new Set(keys).size).toBe(1)
    expect(keys[0]).toContain(TASK_ID)
    expect(keys[0]).toContain('call_1')
  })

  it('a telemetry failure NEVER fails research that already produced an article', async () => {
    appendTaskEventMock.mockRejectedValueOnce(new Error('table is gone'))
    await expect(recordSourceQualityDrops(report(), audit)).resolves.toBeUndefined()
  })

  it('SAYS SO when there is no task to hang the record on, rather than counting it silently', async () => {
    // An uncounted gate firing that looks counted is how "how often does this happen?" gets the
    // wrong answer — and U7's measurement would inherit it.
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await recordSourceQualityDrops(report(), { taskId: null, workspaceId: null })
    expect(appendTaskEventMock).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('no record written'))
    warn.mockRestore()
  })
})

describe('ENG-775 — the pasted links count', () => {
  it('a thin run that cited pinned sources says so, and never "written from 0 sources"', () => {
    const { source_quality } = sourceQualityFields(report({ final_searched_count: 0 }), 3, 2)
    expect(source_quality.note).toContain('written from 2 sources the operator pasted plus 0 sources found by search')
    expect(source_quality.note).toContain('the web search added nothing')
    expect(source_quality.note).toContain('do NOT call the piece unsourced or the link unreadable')
    expect(source_quality.note).not.toMatch(/written from 0 sources rather than/)
  })

  it('with no pinned sources the wording is byte-identical to before', () => {
    const before = sourceQualityFields(report({ final_searched_count: 1 }), FILL_TARGET)
    const after = sourceQualityFields(report({ final_searched_count: 1 }), FILL_TARGET, 0)
    expect(after).toEqual(before)
    expect(before.source_quality.note).toContain('written from 1 source rather than the 5 it aims for')
  })

  it('a full run is unchanged whatever was pinned', () => {
    const { source_quality } = sourceQualityFields(report({ final_searched_count: 5 }), FILL_TARGET, 2)
    expect(source_quality.note).toContain('still has its full set of sources')
  })
})
