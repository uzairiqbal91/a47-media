import { describe, expect, it } from 'vitest'
import { assistantTextFromModelMessages, historyToModelMessages } from '../workflow-messages'

describe('historyToModelMessages', () => {
  it('keeps user and agent text in chronological model history', () => {
    expect(historyToModelMessages([
      { role: 'user', message_type: 'text', content: 'one' },
      { role: 'agent', message_type: 'tool_call', content: 'Calling inspect' },
      { role: 'agent', message_type: 'text', content: 'two' },
    ])).toEqual([
      { role: 'user', content: 'one' },
      { role: 'assistant', content: 'two' },
    ])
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
