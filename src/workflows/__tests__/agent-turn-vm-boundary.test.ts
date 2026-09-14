import { describe, expect, it, vi } from 'vitest'

vi.mock('next/server', () => {
  throw new Error('Workflow bundle must not import next/server')
})

vi.mock('next/headers', () => {
  throw new Error('Workflow bundle must not import next/headers')
})
vi.mock('@/lib/mission-control/preview/agent-tools', () => {
  throw new Error('Preview executor must stay behind a dynamic step import')
})

describe('agent turn workflow VM boundary', () => {
  it('loads pure preview registrations and constructs its adapters without the server executor', async () => {
    const registrations = await import('@/lib/mission-control/preview/agent-tool-registrations')
    const { createPreviewWorkflowToolAdapters } = await import('../agent-tool-adapters')
    const tools = createPreviewWorkflowToolAdapters({ id: 'task', executionProfile: 'mission_control_preview', workspaceId: 'workspace', actorUserId: 'actor', conversationId: 'conversation', previewSessionId: 'session', previewClientSlug: 'meranti-coffee' })
    expect(Object.keys(tools)).toEqual(registrations.PREVIEW_AGENT_TOOL_NAMES)
    expect(registrations.PREVIEW_AGENT_TOOL_REGISTRATIONS.every((tool) => tool.jsonSchema.type === 'object')).toBe(true)
  })
  it('loads without importing Next.js request-runtime modules', async () => {
    await expect(import('../agent-turn')).resolves.toMatchObject({
      agentTurnWorkflow: expect.any(Function),
    })
  })
})
