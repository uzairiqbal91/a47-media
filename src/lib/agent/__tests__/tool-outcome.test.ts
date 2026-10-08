import { describe, expect, it } from 'vitest'

import { failedToolCallsFromMessages, toolSuccessFromOutput } from '@/lib/agent/tool-outcome'

describe('toolSuccessFromOutput', () => {
  it('reads a top-level success flag and a json-wrapped one', () => {
    expect(toolSuccessFromOutput({ success: false, error: 'no' })).toBe(false)
    expect(toolSuccessFromOutput({ success: true, data: {} })).toBe(true)
    expect(toolSuccessFromOutput({ type: 'json', value: { success: false, error: 'unset' } })).toBe(false)
    expect(toolSuccessFromOutput({ type: 'error-text', value: 'The usage was refunded.' })).toBe(false)
    expect(toolSuccessFromOutput({ type: 'error-json', value: { reason: 'x' } })).toBe(false)
    expect(toolSuccessFromOutput({ sources: [] })).toBeUndefined()
    expect(toolSuccessFromOutput('ok')).toBeUndefined()
  })
})

describe('failedToolCallsFromMessages', () => {
  it('collects a wrapped watch failure and an X read failure, and skips a success', () => {
    const failed = failedToolCallsFromMessages([
      {
        role: 'assistant',
        content: [
          { type: 'tool-call', toolCallId: 'tiktok', toolName: 'watch_video', input: {} },
          { type: 'tool-call', toolCallId: 'ig', toolName: 'watch_video', input: {} },
          { type: 'tool-call', toolCallId: 'x', toolName: 'read_social_post', input: {} },
          { type: 'tool-call', toolCallId: 'yt', toolName: 'watch_video', input: {} },
        ],
      },
      {
        role: 'tool',
        content: [
          {
            type: 'tool-result',
            toolCallId: 'tiktok',
            toolName: 'watch_video',
            output: { type: 'json', value: { success: false, error: 'not configured. The usage was refunded.' } },
          },
          {
            type: 'tool-result',
            toolCallId: 'ig',
            toolName: 'watch_video',
            output: { type: 'error-text', value: 'Instagram lookup failed. The usage was refunded.' },
          },
          {
            type: 'tool-result',
            toolCallId: 'x',
            toolName: 'read_social_post',
            output: { success: false, error: 'Social post reading is not configured.' },
          },
          {
            type: 'tool-result',
            toolCallId: 'yt',
            toolName: 'watch_video',
            output: { type: 'json', value: { success: true, data: { transcript: 'elephants' } } },
          },
        ],
      },
    ])

    expect(failed).toEqual([
      { toolCallId: 'tiktok', toolName: 'watch_video' },
      { toolCallId: 'ig', toolName: 'watch_video' },
      { toolCallId: 'x', toolName: 'read_social_post' },
    ])
  })
})
