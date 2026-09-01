import { describe, expect, it } from 'vitest'
import {
  assistantTextFromModelMessages,
  historyToModelMessages,
  workflowAssistantEventKey,
  workflowInterviewEventKey,
  workflowStepEventKey,
  workflowToolCallMessageEventKey,
  workflowToolResultEventKey,
} from '../workflow-messages'

describe('historyToModelMessages', () => {
  it('keeps user and agent text in chronological model history', () => {
    expect(historyToModelMessages([
      { role: 'user', message_type: 'text', content: 'one' },
      { role: 'agent', message_type: 'tool_call', content: 'Calling inspect' },
      { role: 'agent', message_type: 'structured_choice', content: 'Asked and answered:\n- format → Article' },
      { role: 'agent', message_type: 'text', content: 'two' },
    ])).toEqual([
      { role: 'user', content: 'one' },
      { role: 'assistant', content: 'two' },
    ])
  })
})

describe('workflowAssistantEventKey', () => {
  it('derives stable replay-safe assistant message keys by task and output index', () => {
    expect(workflowAssistantEventKey(
      '11111111-1111-4111-8111-111111111111',
      2,
    )).toBe('11111111-1111-4111-8111-111111111111:assistant:2')
  })

  it('derives stable step and tool result keys by task, step, and tool call id', () => {
    const taskId = '11111111-1111-4111-8111-111111111111'

    expect(workflowStepEventKey(taskId, 3)).toBe(
      '11111111-1111-4111-8111-111111111111:step:3:end',
    )
    expect(workflowToolResultEventKey(taskId, 3, 'call-abc')).toBe(
      '11111111-1111-4111-8111-111111111111:step:3:end:tool:call-abc',
    )
    expect(workflowToolCallMessageEventKey(taskId, 'call-abc')).toBe(
      '11111111-1111-4111-8111-111111111111:tool-call:call-abc',
    )
    expect(workflowInterviewEventKey(taskId, 2)).toBe(
      '11111111-1111-4111-8111-111111111111:interview:2',
    )
  })
})

describe('assistantTextFromModelMessages', () => {
  it('extracts only new assistant text after the input history', () => {
    expect(assistantTextFromModelMessages([
      { role: 'user', content: 'question' },
      { role: 'assistant', content: [{ type: 'text', text: 'answer' }] },
      { role: 'tool', content: [] },
    ], 1)).toEqual(['answer'])
  })
})
