import { describe, expect, it } from 'vitest'

import {
  createRepeatedFailureGuard,
  failedToolCallsFromMessages,
  noReplyFallbackText,
  toolErrorFromOutput,
  toolSuccessFromOutput,
} from '@/lib/agent/tool-outcome'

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
      { toolCallId: 'tiktok', toolName: 'watch_video', error: 'not configured. The usage was refunded.' },
      { toolCallId: 'ig', toolName: 'watch_video', error: 'Instagram lookup failed. The usage was refunded.' },
      { toolCallId: 'x', toolName: 'read_social_post', error: 'Social post reading is not configured.' },
    ])
  })

  it('keeps a thrown tool error\'s text (ENG-1336)', () => {
    const failed = failedToolCallsFromMessages([
      { role: 'tool', content: [{ type: 'tool-error', toolCallId: 'c1', toolName: 'make_reel', error: new Error('boom') }] },
    ])
    expect(failed).toEqual([{ toolCallId: 'c1', toolName: 'make_reel', error: 'boom' }])
  })
})

describe('toolErrorFromOutput (ENG-1336)', () => {
  it('reads the error of every failure shape, capped, and nothing from a success', () => {
    expect(toolErrorFromOutput({ success: false, error: ' Say what the video is about. ' })).toBe('Say what the video is about.')
    expect(toolErrorFromOutput({ type: 'json', value: { success: false, error: 'wrapped' } })).toBe('wrapped')
    expect(toolErrorFromOutput({ type: 'error-text', value: 'thrown' })).toBe('thrown')
    expect(toolErrorFromOutput({ success: true, data: { error: 'not a failure' } })).toBeUndefined()
    expect(toolErrorFromOutput({ success: false, error: 'x'.repeat(5_000) })).toHaveLength(1_000)
  })
})

describe('createRepeatedFailureGuard (ENG-1336)', () => {
  // Production, 16 Oct, task e65cb226: the same refusal 14 times, then the step limit, no reply.
  const refusal = { success: false, error: 'Slides from one video are a video carousel: call make_reel with format "carousel".' }

  const input = { story: 'Verstappen wins the US Grand Prix', slides_from_video: 2 }

  it('tells the model to stop on the second identical failure and trips on the third', () => {
    const guard = createRepeatedFailureGuard()
    expect(guard.observe('make_reel', input, refusal)).toBe(refusal)
    expect(guard.tripped()).toBe(false)
    // Same input in another key order is the same call.
    const second = guard.observe('make_reel', { slides_from_video: 2, story: input.story }, refusal) as { success: boolean; error: string }
    expect(second.success).toBe(false)
    expect(second.error).toMatch(/^Slides from one video/)
    expect(second.error).toMatch(/same input will not help/)
    expect(guard.tripped()).toBe(false)
    guard.observe('make_reel', input, refusal)
    expect(guard.tripped()).toBe(true)
    expect(guard.worst()).toEqual({ toolName: 'make_reel', error: refusal.error, count: 3 })
  })

  it('never counts a success, and counts different errors, tools or inputs apart', () => {
    const guard = createRepeatedFailureGuard()
    const ok = { success: true, data: { reelId: 'r' } }
    expect(guard.observe('make_reel', input, ok)).toBe(ok)
    guard.observe('make_reel', input, { success: false, error: 'a' })
    guard.observe('make_reel', input, { success: false, error: 'b' })
    guard.observe('watch_video', input, { success: false, error: 'a' })
    expect(guard.tripped()).toBe(false)
    expect(guard.worst()?.count).toBe(1)
  })

  it('three different links failing the same way in one step is not a repeat (review of #1778)', () => {
    const guard = createRepeatedFailureGuard()
    const notConfigured = { success: false, error: 'Watching is not configured. The usage was refunded.' }
    for (const url of ['https://x.com/a/status/1', 'https://x.com/b/status/2', 'https://x.com/c/status/3']) {
      expect(guard.observe('watch_video', { url }, notConfigured)).toBe(notConfigured)
    }
    expect(guard.tripped()).toBe(false)
  })
})

describe('noReplyFallbackText (ENG-1336)', () => {
  it('names the step that kept failing and points at Show details', () => {
    const text = noReplyFallbackText({ repeated: { toolName: 'make_reel', error: 'x', count: 3 }, failedSteps: 3, stepLabel: 'Making the reel' })
    expect(text).toMatch(/"Making the reel" failed 3 times with the same problem/)
    expect(text).toMatch(/Show details/)
    expect(text).not.toMatch(/make_reel|carousel/)
  })

  it('still says something when nothing failed', () => {
    expect(noReplyFallbackText({ repeated: null, failedSteps: 0 })).toMatch(/ask again/)
    expect(noReplyFallbackText({ repeated: { toolName: 't', error: 'x', count: 1 }, failedSteps: 2 })).toMatch(/Some steps didn.t finish/)
  })
})
