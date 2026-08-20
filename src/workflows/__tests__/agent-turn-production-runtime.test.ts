import { describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  resolveWorkspaceActor: vi.fn(),
  createServiceClient: vi.fn(),
}))

vi.mock('workflow', () => ({
  getWorkflowMetadata: vi.fn(() => ({ workflowRunId: 'run-1' })),
  getWritable: vi.fn(),
  sleep: vi.fn(async () => undefined),
  RetryableError: class RetryableError extends Error {},
  FatalError: class FatalError extends Error {},
}))
vi.mock('workflow/api', () => ({
  start: vi.fn(async () => ({ runId: 'nap-run-1' })),
}))
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: mocks.createServiceClient,
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: mocks.resolveWorkspaceActor,
}))

import { createProductionAgentRuntime } from '../agent-turn'

describe('production workflow step serialization', () => {
  it('returns only serializable authorization state from the actor step', async () => {
    const serviceClient = { nonSerializableClient: true }
    mocks.createServiceClient.mockResolvedValue(serviceClient)
    mocks.resolveWorkspaceActor.mockResolvedValue({
      ok: true,
      client: serviceClient,
      workspace: { id: 'workspace-1' },
      workspaceId: 'workspace-1',
      actorUserId: 'actor-1',
      via: 'staff',
    })

    const result = await createProductionAgentRuntime().resolveActor('workspace-1', 'actor-1')

    expect(result).toEqual({ ok: true })
  })
})
