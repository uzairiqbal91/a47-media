import { describe, expect, it } from 'vitest'

import { formatSavedPipelineFailureNotice, formatUnsavedPipelineFailureNotice } from '../pipeline-failure-notice'
import {
  operatorVisibleMessages,
  SAVED_FAILURE_STATUS,
  UNSAVED_FAILURE_STATUS,
} from '../operator-visible-messages'

const TASK = '6c64cd08-7453-4ca4-965e-b10888ef96c3'
// The reason the staging repro stored (chat f72e5cd0) — written for the model.
const REASON = 'No article_id was supplied and no research ran in this message, so there is no article to '
  + 'generate from. Call research_topic first, then generate. Do NOT tell the operator this is a backend '
  + 'fault or that the error has no details — the cause is stated here and the fix is yours to make.'

const user = { role: 'user', message_type: 'text', content: 'write a post', metadata: {}, task_id: TASK }
const notice = (content: string, extra: Record<string, unknown> = {}) => ({
  role: 'agent',
  message_type: 'text',
  content,
  metadata: { generation_failure: { tool: 'generate_full_pipeline', run_id: null, ...extra } },
  task_id: TASK,
})
const chip = (content: string) => ({ role: 'agent', message_type: 'tool_call', content, metadata: { done: true }, task_id: TASK })
const reply = (content: string, taskId = TASK) => ({ role: 'agent', message_type: 'text', content, metadata: {}, task_id: taskId })

describe('ENG-1020 operatorVisibleMessages', () => {
  it('drops the failure notice when the same turn went on to reply (staging repro f72e5cd0)', () => {
    const rows = [
      user,
      notice(formatUnsavedPipelineFailureNotice(REASON)),
      chip('generate_full_pipeline: Done'),
      chip('research_topic: Done'),
      chip('generate_full_pipeline: Done'),
      reply('The short LinkedIn post is saved as a draft pending review.'),
    ]
    const shown = operatorVisibleMessages(rows)
    expect(shown).toHaveLength(5)
    expect(shown.map((r) => r.content).join('\n')).not.toMatch(/nothing was saved|Do NOT|operator/i)
  })

  it('shows a plain status, never the model text, when the turn ended on the failure', () => {
    const shown = operatorVisibleMessages([user, notice(formatUnsavedPipelineFailureNotice(REASON))])
    expect(shown[1].content).toBe(UNSAVED_FAILURE_STATUS)
    expect(shown[1].content).not.toMatch(/nothing was saved/i)
  })

  it('says the draft is in the feed for the saved shape, without the model-directed instruction', () => {
    const saved = notice(formatSavedPipelineFailureNotice('co-1', REASON), { content_output_id: 'co-1' })
    const shown = operatorVisibleMessages([user, saved])
    expect(shown[1].content).toBe(SAVED_FAILURE_STATUS)
    expect(shown[1].content).not.toMatch(/Do NOT|generate_full_pipeline/)
  })

  it('a reply in a DIFFERENT turn does not hide this turn’s notice', () => {
    const shown = operatorVisibleMessages([
      user,
      notice(formatUnsavedPipelineFailureNotice(REASON)),
      reply('another turn', '11111111-1111-4111-8111-111111111111'),
    ])
    expect(shown[1].content).toBe(UNSAVED_FAILURE_STATUS)
  })

  it('a second notice later in the turn does not count as the reply', () => {
    const shown = operatorVisibleMessages([
      notice(formatUnsavedPipelineFailureNotice(REASON)),
      notice(formatUnsavedPipelineFailureNotice(REASON)),
    ])
    expect(shown.map((r) => r.content)).toEqual([UNSAVED_FAILURE_STATUS, UNSAVED_FAILURE_STATUS])
  })

  it('narration written beside the failing call (done: false) does not count as the reply', () => {
    const narration = { ...reply('Generating the post now.'), metadata: { done: false, iteration: 0 } }
    const shown = operatorVisibleMessages([user, notice(formatUnsavedPipelineFailureNotice(REASON)), narration])
    expect(shown[1].content).toBe(UNSAVED_FAILURE_STATUS)
  })

  it('leaves ordinary rows untouched, including agent text that only mentions a failure', () => {
    const rows = [user, reply('Generation did not complete and nothing was saved.'), chip('x: Failed')]
    expect(operatorVisibleMessages(rows)).toEqual(rows)
  })
})
