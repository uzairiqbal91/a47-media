import { describe, expect, it, vi } from 'vitest'

import { createMessageStore, type AgentMessageStoreClient } from '../message-store'
import { createTaskEventStore, type AgentTaskEventStoreClient } from '../task-event-store'

const taskId = '11111111-1111-4111-8111-111111111111'
const workspaceId = '22222222-2222-4222-8222-222222222222'
const conversationId = '33333333-3333-4333-8333-333333333333'

describe('durable message and event stores', () => {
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
})
