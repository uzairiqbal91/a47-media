import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  HOOK_NOT_FOUND_RETRIES,
  isHookNotFoundError,
  postAgentTaskInput,
} from './post-task-input'

describe('postAgentTaskInput', () => {
  afterEach(() => vi.useRealTimers())

  it('treats Hook not found as the retryable resume miss', () => {
    expect(isHookNotFoundError('Hook not found')).toBe(true)
    expect(isHookNotFoundError('Task is not waiting for this input')).toBe(false)
  })

  it('retries a 409 Hook not found on the same clientRequestId, then succeeds', async () => {
    vi.useFakeTimers()
    const bodies: unknown[] = []
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)))
      if (fetchImpl.mock.calls.length < 3) {
        return new Response(JSON.stringify({ error: 'Hook not found' }), { status: 409 })
      }
      return new Response(JSON.stringify({ success: true }), { status: 200 })
    })

    const pending = postAgentTaskInput({
      workspaceId: 'ws-1',
      taskId: 'task-1',
      waitSequence: 2,
      message: 'Reporters and editors using AI on the desk',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })
    await vi.runAllTimersAsync()
    await pending

    expect(fetchImpl).toHaveBeenCalledTimes(3)
    const ids = bodies.map((body) => (body as { clientRequestId: string }).clientRequestId)
    expect(new Set(ids).size).toBe(1)
  })

  it('does not retry a 409 that is not Hook not found', async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ error: 'Task is not waiting for this input' }), { status: 409 }),
    )
    await expect(postAgentTaskInput({
      workspaceId: 'ws-1',
      taskId: 'task-1',
      waitSequence: 1,
      message: 'hello',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })).rejects.toThrow('Task is not waiting for this input')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('gives up after the Hook not found retry budget', async () => {
    vi.useFakeTimers()
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ error: 'Hook not found' }), { status: 409 }),
    )
    const pending = postAgentTaskInput({
      workspaceId: 'ws-1',
      taskId: 'task-1',
      waitSequence: 1,
      message: 'hello',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })
    const expectation = expect(pending).rejects.toThrow('Hook not found')
    await vi.runAllTimersAsync()
    await expectation
    expect(fetchImpl).toHaveBeenCalledTimes(HOOK_NOT_FOUND_RETRIES + 1)
  })
})
