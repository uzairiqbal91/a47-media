import { describe, expect, it } from 'vitest'

import {
  contentOutputIdFromError,
  contentOutputIdFromValue,
  formatSavedPipelineFailureNotice,
  formatUnsavedPipelineFailureNotice,
  unwrapPipelineFailureReason,
  withSavedOutputMarker,
} from './pipeline-failure-notice'

describe('pipeline failure notices', () => {
  it('reads a top-level contentOutputId and ignores nested data envelopes', () => {
    expect(contentOutputIdFromValue({ runId: 'run-1', contentOutputId: 'output-1' })).toBe('output-1')
    expect(contentOutputIdFromValue({ runId: 'run-1' })).toBeNull()
    expect(contentOutputIdFromValue({ success: true, data: { contentOutputId: 'nested' } })).toBeNull()
  })

  it('stamps and recovers the saved-output marker through FatalError wrappers', () => {
    const marked = withSavedOutputMarker(
      'The effect outcome could not be reconciled with durable state.',
      'output-1',
    )
    expect(marked).toBe(
      'The effect outcome could not be reconciled with durable state. (content_output_id: output-1)',
    )
    expect(withSavedOutputMarker(marked, 'output-1')).toBe(marked)

    const exhausted = new Error(
      `Step "sendWorkflowEffectCommandFromStep" failed after 3 retries: ${marked}`,
    )
    exhausted.name = 'FatalError'
    expect(contentOutputIdFromError(exhausted)).toBe('output-1')
    expect(unwrapPipelineFailureReason(exhausted)).toBe(
      'The effect outcome could not be reconciled with durable state.',
    )
  })

  it('strips EXECUTION_FAILED so the current-turn notice matches the chat notice', () => {
    const error = new Error('EXECUTION_FAILED: Carousel render timed out')
    error.name = 'FatalError'
    expect(unwrapPipelineFailureReason(error)).toBe('Carousel render timed out')
  })

  it('peels an exhausted step wrapping EXECUTION_FAILED and a saved-output marker', () => {
    const error = new Error(
      'Step "sendWorkflowEffectCommandFromStep" failed after 3 retries: EXECUTION_FAILED: Carousel render timed out (content_output_id: output-1)',
    )
    error.name = 'FatalError'
    expect(contentOutputIdFromError(error)).toBe('output-1')
    expect(unwrapPipelineFailureReason(error)).toBe('Carousel render timed out')
  })

  it('keeps the saved and unsaved sentences byte-stable for FAILURE HONESTY', () => {
    expect(formatSavedPipelineFailureNotice('output-1', 'Carousel render timed out')).toBe(
      'Generation hit an error after the piece was saved. The draft is in your feed (content_output_id: output-1). Do NOT call generate_full_pipeline again for this request — that would create a duplicate. The pipeline reported: Carousel render timed out',
    )
    expect(formatUnsavedPipelineFailureNotice('prepare failed')).toBe(
      'Generation did not complete and nothing was saved. The pipeline reported: prepare failed',
    )
  })
})
