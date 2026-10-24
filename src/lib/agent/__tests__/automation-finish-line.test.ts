import { describe, expect, it } from 'vitest'

import {
  automationDraftFromToolResult,
  automationDraftSummary,
  automationNothingNewSummary,
  createAutomationFinishLine,
  nothingNewFromToolResult,
} from '../automation-finish-line'
import { buildNothingNewMessage } from '@/lib/ai/recency-window'

/**
 * ENG-848 (A6a) — an unattended turn stops once its one draft exists, and a fixed summary stands in
 * for the closing model reply nobody reads. These pin WHEN it stops, because stopping on the wrong
 * result would end a run that still had a chance to recover.
 */

const pipelineSuccess = (data: Record<string, unknown> = {}) => ({
  success: true,
  data: {
    runId: 'run-1',
    contentOutputId: 'co-1',
    format: 'Carousel 10',
    reviewStatus: 'pending_review',
    article: 'Fed holds rates at 4.25%',
    gatedForApproval: false,
    ...data,
  },
})

describe('automationDraftFromToolResult', () => {
  it('reads a saved draft from a successful pipeline result', () => {
    expect(automationDraftFromToolResult('generate_full_pipeline', pipelineSuccess())).toEqual({
      contentOutputId: 'co-1',
      format: 'Carousel 10',
      article: 'Fed holds rates at 4.25%',
      imageQueued: false,
      reviewNote: null,
    })
  })

  it('does not stop on a failed pipeline — the model may still recover', () => {
    expect(automationDraftFromToolResult('generate_full_pipeline', {
      success: false,
      error: 'Research first.',
    })).toBeNull()
  })

  it('does not stop on a pipeline result without a saved draft id', () => {
    expect(automationDraftFromToolResult('generate_full_pipeline', pipelineSuccess({ contentOutputId: undefined })))
      .toBeNull()
  })

  it('ignores every other tool, including complete_task and research', () => {
    for (const tool of ['research_topic', 'complete_task', 'generate_video', 'search_articles']) {
      expect(automationDraftFromToolResult(tool, pipelineSuccess())).toBeNull()
    }
  })

  it('carries the carousel check only when it asks for a human look', () => {
    const flagged = automationDraftFromToolResult('generate_full_pipeline', pipelineSuccess({
      carouselQa: { status: 'needs_review', renderedCount: 5, expectedCount: 5, reasonCodes: [], safeSummary: 'Slide 3 text is close to the edge.' },
    }))
    expect(flagged?.reviewNote).toBe('Slide 3 text is close to the edge.')
    const passed = automationDraftFromToolResult('generate_full_pipeline', pipelineSuccess({
      carouselQa: { status: 'pass', renderedCount: 5, expectedCount: 5, reasonCodes: [], safeSummary: 'All good.' },
    }))
    expect(passed?.reviewNote).toBeNull()
  })

  it('drops the placeholder headline the finalize step writes when it has none', () => {
    expect(automationDraftFromToolResult('generate_full_pipeline', pipelineSuccess({ article: 'Article' }))?.article)
      .toBeNull()
  })
})

describe('automationDraftSummary', () => {
  it('says what was made and that nothing was published', () => {
    const text = automationDraftSummary({
      contentOutputId: 'co-1',
      format: 'Carousel 10',
      article: 'Fed holds rates',
      imageQueued: false,
      reviewNote: null,
    })
    expect(text).toBe('Done. I made one Carousel 10 draft about “Fed holds rates” and saved it for review. Nothing was published.')
  })

  it('adds the queued-picture and review lines only when they apply', () => {
    const text = automationDraftSummary({
      contentOutputId: 'co-1',
      format: null,
      article: null,
      imageQueued: true,
      reviewNote: 'Slide 2 needs a look.',
    })
    expect(text).toContain('Done. I made one draft and saved it for review.')
    expect(text).toContain('The picture is still being drawn')
    expect(text).toContain('Check before approving: Slide 2 needs a look.')
  })
})

describe('createAutomationFinishLine', () => {
  it('is reached by the first saved draft and keeps it', () => {
    const line = createAutomationFinishLine()
    line.observe('research_topic', { success: true, data: {} })
    expect(line.reached()).toBe(false)
    line.observe('generate_full_pipeline', { success: false, error: 'boom' })
    expect(line.reached()).toBe(false)
    line.observe('generate_full_pipeline', pipelineSuccess())
    expect(line.reached()).toBe(true)
    line.observe('generate_full_pipeline', pipelineSuccess({ contentOutputId: 'co-2' }))
    expect(line.draft()?.contentOutputId).toBe('co-1')
  })
})

describe('ENG-991 — an unattended turn whose strict window had nothing new', () => {
  const nothingNew = (topic = 'MENA fintech news') => ({
    success: false,
    error: buildNothingNewMessage({ topic, days: 1, newestSourceDate: 'Wed, 30 Sep 2026 18:01:24 GMT' }),
  })

  it('reads the finding from the research refusal the strict window produces', () => {
    expect(nothingNewFromToolResult('research_topic', nothingNew())).toBe(
      'Nothing on "MENA fintech news" published in the last 24 hours could be verified.'
      + ' The newest coverage found anywhere is dated Wed, 30 Sep 2026 18:01:24 GMT.',
    )
  })

  it('ignores every other failure, success and tool', () => {
    expect(nothingNewFromToolResult('research_topic', { success: false, error: 'I searched going back 30 days and could not verify…' })).toBeNull()
    expect(nothingNewFromToolResult('research_topic', { success: true, data: { error: nothingNew().error } })).toBeNull()
    expect(nothingNewFromToolResult('generate_full_pipeline', nothingNew())).toBeNull()
  })

  it('allows ONE more story: the first "nothing new" does not end the turn, the second does', () => {
    const line = createAutomationFinishLine()
    line.observe('research_topic', nothingNew('Botim GCash partnership'))
    expect(line.reached()).toBe(false)
    expect(line.nothingNew()).toContain('Botim GCash partnership')
    line.observe('research_topic', nothingNew('UAE fintech funding this week'))
    expect(line.reached()).toBe(true)
    expect(line.draft()).toBeNull()
    expect(line.nothingNew()).toContain('UAE fintech funding this week')
  })

  it('a second story that WAS found clears the "nothing new" — a later pipeline failure is not a quiet day', () => {
    const line = createAutomationFinishLine()
    line.observe('research_topic', nothingNew())
    line.observe('research_topic', { success: true, data: { articleId: 'a-1' } })
    line.observe('generate_full_pipeline', { success: false, error: 'Generation failed.' })
    expect(line.reached()).toBe(false)
    expect(line.nothingNew()).toBeNull()
  })

  it('a fresh story found on the second try still ends on its draft', () => {
    const line = createAutomationFinishLine()
    line.observe('research_topic', nothingNew())
    line.observe('research_topic', { success: true, data: { articleId: 'a-1' } })
    line.observe('generate_full_pipeline', pipelineSuccess())
    expect(line.reached()).toBe(true)
    expect(line.draft()?.contentOutputId).toBe('co-1')
  })

  it('closes with a plain "nothing new today" note that says nothing was published', () => {
    const summary = automationNothingNewSummary('Nothing on "X" published in the last 24 hours could be verified.')
    expect(summary).toMatch(/^Nothing new today/)
    expect(summary).toContain('Nothing was published.')
    expect(summary).toContain('in the last 24 hours')
  })
})

describe('ENG-1580 — automationStopReason', () => {
  it('is the last reply as one plain line, clipped at a word; null with no words', async () => {
    const { automationStopReason, AUTOMATION_STOP_REASON_MAX_CHARS } = await import('@/lib/agent/automation-finish-line')
    expect(automationStopReason(['First try.', '  ', 'I stopped: see [the source](https://hmetro.com.my/x).\n\n**No piece** was made.'])).toBe('I stopped: see the source. No piece was made.')
    expect(automationStopReason([])).toBeNull()
    expect(automationStopReason(['   '])).toBeNull()
    const long = automationStopReason([`${'word '.repeat(100)}end`])!
    expect(long.length).toBeLessThanOrEqual(AUTOMATION_STOP_REASON_MAX_CHARS)
    expect(long.endsWith('word…')).toBe(true)
  })
})
