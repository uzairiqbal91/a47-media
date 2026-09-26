import { describe, expect, it } from 'vitest'

import {
  automationDraftFromToolResult,
  automationDraftSummary,
  createAutomationFinishLine,
} from '../automation-finish-line'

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
