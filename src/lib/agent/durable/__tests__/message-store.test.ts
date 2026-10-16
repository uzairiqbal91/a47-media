import { describe, expect, it, vi } from 'vitest'

import { createMessageStore, type AgentMessageStoreClient } from '../message-store'
import { createTaskEventStore, type AgentTaskEventStoreClient } from '../task-event-store'

const taskId = '11111111-1111-4111-8111-111111111111'
const workspaceId = '22222222-2222-4222-8222-222222222222'
const conversationId = '33333333-3333-4333-8333-333333333333'
const toolCallId = 'call-1'

function successfulInsert(from: ReturnType<typeof vi.fn>) {
  const single = vi.fn().mockResolvedValue({ data: { id: 'stored-1' }, error: null })
  const select = vi.fn().mockReturnValue({ single })
  const insert = vi.fn().mockReturnValue({ select })
  from.mockReturnValue({ insert })
  return { insert }
}

describe('durable message and event stores', () => {
  it('replaces a Done tool chip when the same event key later records a failure', async () => {
    const existing = {
      id: 'message-1',
      event_key: `${taskId}:tool-call:${toolCallId}`,
      content: 'watch_video: Done',
      metadata: { taskId, toolName: 'watch_video', toolCallId, done: true },
    }
    const stored = {
      ...existing,
      content: 'watch_video: Failed',
      metadata: { ...existing.metadata, success: false },
    }
    const insertSingle = vi.fn().mockResolvedValue({ data: null, error: { code: '23505', message: 'duplicate' } })
    const selectSingle = vi.fn().mockResolvedValue({ data: existing, error: null })
    const updateSingle = vi.fn().mockResolvedValue({ data: stored, error: null })
    const update = vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({ single: updateSingle }) }),
      }),
    })
    const from = vi.fn().mockReturnValue({
      insert: vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({ single: insertSingle }) }),
      select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({ single: selectSingle }),
      }) }),
      update,
    })
    const store = createMessageStore({ from } as unknown as AgentMessageStoreClient)

    await expect(store.upsertTaskMessage({
      taskId, workspaceId, conversationId, eventKey: `${taskId}:tool-call:${toolCallId}`,
      role: 'agent', messageType: 'tool_call', toolCallId, content: 'watch_video: Failed',
      metadata: { taskId, toolName: 'watch_video', toolCallId, done: true, success: false },
    })).resolves.toEqual(stored)
    expect(update).toHaveBeenCalledWith({
      content: 'watch_video: Failed',
      metadata: { taskId, toolName: 'watch_video', toolCallId, done: true, success: false },
    })
  })

  it('keeps the sources a Done chip showed when the Failed rewrite adds its error (ENG-1336)', async () => {
    const sources = [{ url: 'https://example.com/a', title: 'A' }]
    const existing = {
      id: 'message-1',
      content: 'research_topic: Done',
      metadata: { taskId, toolName: 'research_topic', toolCallId, done: true, result: { sources } },
    }
    const insertSingle = vi.fn().mockResolvedValue({ data: null, error: { code: '23505', message: 'duplicate' } })
    const selectSingle = vi.fn().mockResolvedValue({ data: existing, error: null })
    const updateSingle = vi.fn().mockResolvedValue({ data: existing, error: null })
    const update = vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({ single: updateSingle }) }),
      }),
    })
    const from = vi.fn().mockReturnValue({
      insert: vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({ single: insertSingle }) }),
      select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({ single: selectSingle }),
      }) }),
      update,
    })
    const store = createMessageStore({ from } as unknown as AgentMessageStoreClient)

    await store.upsertTaskMessage({
      taskId, workspaceId, conversationId, eventKey: `${taskId}:tool-call:${toolCallId}`,
      role: 'agent', messageType: 'tool_call', toolCallId, content: 'research_topic: Failed',
      metadata: { taskId, toolName: 'research_topic', toolCallId, done: true, success: false, result: { error: 'No sources found.' } },
    })
    expect(update).toHaveBeenCalledWith(expect.objectContaining({
      metadata: expect.objectContaining({ success: false, result: { sources, error: 'No sources found.' } }),
    }))
  })

  it('does not rewrite a tool chip that is already Failed', async () => {
    const existing = {
      id: 'message-1',
      content: 'watch_video: Failed',
      metadata: { taskId, toolName: 'watch_video', toolCallId, done: true, success: false },
    }
    const insertSingle = vi.fn().mockResolvedValue({ data: null, error: { code: '23505', message: 'duplicate' } })
    const selectSingle = vi.fn().mockResolvedValue({ data: existing, error: null })
    const update = vi.fn()
    const from = vi.fn().mockReturnValue({
      insert: vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({ single: insertSingle }) }),
      select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({ single: selectSingle }),
      }) }),
      update,
    })
    const store = createMessageStore({ from } as unknown as AgentMessageStoreClient)

    await expect(store.upsertTaskMessage({
      taskId, workspaceId, conversationId, eventKey: `${taskId}:tool-call:${toolCallId}`,
      role: 'agent', messageType: 'tool_call', toolCallId, content: 'watch_video: Failed',
      metadata: { taskId, toolName: 'watch_video', toolCallId, done: true, success: false },
    })).resolves.toEqual(existing)
    expect(update).not.toHaveBeenCalled()
  })

  it('returns the existing message when a stable event key replays', async () => {
    const existing = { id: 'message-1', event_key: 'assistant:1', content: 'already saved' }
    const single = vi.fn()
      .mockResolvedValueOnce({ data: null, error: { code: '23505', message: 'duplicate' } })
      .mockResolvedValueOnce({ data: existing, error: null })
    const from = vi.fn().mockReturnValue({
      insert: vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({ single }) }),
      select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({ single }),
      }) }),
    })
    const store = createMessageStore({ from } as unknown as AgentMessageStoreClient)

    await expect(store.upsertTaskMessage({
      taskId, workspaceId, conversationId, eventKey: 'assistant:1', role: 'agent',
      content: 'new attempt', metadata: { loop: 1 },
    })).resolves.toEqual(existing)
  })

  it('rejects invalid message payloads before database writes', async () => {
    const from = vi.fn()
    const store = createMessageStore({ from } as unknown as AgentMessageStoreClient)

    await expect(store.upsertTaskMessage({
      taskId, workspaceId, conversationId, eventKey: 'assistant:1', role: 'attacker' as never,
      content: 'hello', metadata: {},
    })).rejects.toThrow('role')
    expect(from).not.toHaveBeenCalled()
  })

  it.each([
    ['oversized content', {
      taskId, workspaceId, conversationId, eventKey: 'assistant:1', role: 'agent' as const,
      content: 'x'.repeat(100_001), metadata: {},
    }],
    ['oversized metadata', {
      taskId, workspaceId, conversationId, eventKey: 'assistant:1', role: 'agent' as const,
      content: 'hello', metadata: { message: 'x'.repeat(16 * 1024) },
    }],
    ['unknown metadata key', {
      taskId, workspaceId, conversationId, eventKey: 'assistant:1', role: 'agent' as const,
      content: 'hello', metadata: { privateArgs: { apiKey: 'secret' } },
    }],
  ])('rejects %s before obtaining a database client', async (_name, input) => {
    const from = vi.fn()
    const store = createMessageStore({ from } as unknown as AgentMessageStoreClient)

    await expect(store.upsertTaskMessage(input)).rejects.toThrow()
    expect(from).not.toHaveBeenCalled()
  })

  it('forwards a stable tool call id and allowlisted metadata to message persistence', async () => {
    const from = vi.fn()
    const { insert } = successfulInsert(from)
    const store = createMessageStore({ from } as unknown as AgentMessageStoreClient)

    await store.upsertTaskMessage({
      taskId,
      workspaceId,
      conversationId,
      eventKey: 'tool:call-1',
      role: 'agent',
      messageType: 'tool_call',
      content: 'Calling research',
      toolCallId,
      metadata: { toolName: 'research_topic', toolCallId, iteration: 1 },
    })

    expect(insert).toHaveBeenCalledWith(expect.objectContaining({
      tool_call_id: toolCallId,
      metadata: { toolName: 'research_topic', toolCallId, iteration: 1 },
    }))
  })

  it('returns the existing event when a stable task event key replays', async () => {
    const existing = { id: 'event-1', event_key: 'tool:call-1:submitted' }
    const single = vi.fn()
      .mockResolvedValueOnce({ data: null, error: { code: '23505', message: 'duplicate' } })
      .mockResolvedValueOnce({ data: existing, error: null })
    const from = vi.fn().mockReturnValue({
      insert: vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({ single }) }),
      select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({ single }),
      }) }),
    })
    const store = createTaskEventStore({ from } as unknown as AgentTaskEventStoreClient)

    await expect(store.appendTaskEvent({
      taskId, workspaceId, eventKey: 'tool:call-1:submitted', eventType: 'effect_submitted',
      metadata: { provider: 'test' },
    })).resolves.toEqual(existing)
  })

  it.each([
    ['oversized event metadata', { message: 'x'.repeat(16 * 1024) }],
    ['unknown event metadata key', { providerCredential: 'secret' }],
  ])('rejects %s before database writes', async (_name, metadata) => {
    const from = vi.fn()
    const store = createTaskEventStore({ from } as unknown as AgentTaskEventStoreClient)

    await expect(store.appendTaskEvent({
      taskId,
      workspaceId,
      eventKey: 'tool:call-1:submitted',
      eventType: 'effect_submitted',
      metadata,
    })).rejects.toThrow()
    expect(from).not.toHaveBeenCalled()
  })

  it('forwards the stable tool call id through event persistence', async () => {
    const from = vi.fn()
    const { insert } = successfulInsert(from)
    const store = createTaskEventStore({ from } as unknown as AgentTaskEventStoreClient)

    await store.appendTaskEvent({
      taskId,
      workspaceId,
      eventKey: 'tool:call-1:submitted',
      eventType: 'effect_submitted',
      toolCallId,
      metadata: { toolName: 'research_topic', provider: 'openrouter' },
    })

    expect(insert).toHaveBeenCalledWith(expect.objectContaining({
      tool_call_id: toolCallId,
      metadata: { toolName: 'research_topic', provider: 'openrouter' },
    }))
  })

  it('accepts bounded carousel QA event metadata without exposing render internals', async () => {
    const from = vi.fn()
    const { insert } = successfulInsert(from)
    const store = createTaskEventStore({ from } as unknown as AgentTaskEventStoreClient)

    await store.appendTaskEvent({
      taskId,
      workspaceId,
      eventKey: 'carousel-render:effect-1',
      eventType: 'carousel_render_completed',
      toolCallId,
      metadata: {
        toolName: 'generate_full_pipeline',
        toolCallId,
        stage: 'render-carousel',
        status: 'needs_review',
        outcome: 'succeeded',
        success: true,
        runId: 'run-1',
        contentOutputId: 'content-1',
        renderedCount: 3,
        expectedCount: 3,
        qaStatus: 'needs_review',
        reasonCodes: ['ai_fallback_used'],
        safeSummary: 'Rendered 3/3 slides; review required for: ai_fallback_used.',
      },
    })

    expect(insert).toHaveBeenCalledWith(expect.objectContaining({
      event_type: 'carousel_render_completed',
      metadata: expect.objectContaining({
        qaStatus: 'needs_review',
        reasonCodes: ['ai_fallback_used'],
      }),
    }))
  })
})
