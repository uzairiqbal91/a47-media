import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPreviewSessionState, applyPreviewPatch } from '../state'
import { PREVIEW_AGENT_TOOL_NAMES, PREVIEW_AGENT_TOOL_REGISTRATIONS } from '../agent-tool-registrations'
import { executePreviewAgentTool, validatePreviewTask } from '../agent-tools'
import { AGENT_TOOL_REGISTRY } from '@/lib/agent/tool-registry'

const mocks = vi.hoisted(() => ({ service: vi.fn(), resolve: vi.fn(), commit: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: mocks.service }))
vi.mock('../session-store', () => ({ resolvePreviewSession: mocks.resolve, commitPreviewPatch: mocks.commit }))
const task = { id: 'task-1', executionProfile: 'mission_control_preview' as const, previewSessionId: 'session-1', previewClientSlug: 'meranti-coffee' as const, workspaceId: 'workspace-1', actorUserId: 'actor-1', conversationId: 'conversation-1' }
let rows: Record<string, Record<string, unknown>>
let snapshot: { id: string; workspaceId: string; state: ReturnType<typeof createPreviewSessionState>; revision: number; expiresAt: string }
beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('MISSION_CONTROL_PREVIEW_AGENT_ENABLED', 'true')
  snapshot = { id: 'session-1', workspaceId: 'workspace-1', state: createPreviewSessionState(new Date()), revision: 0, expiresAt: '2099-01-01T00:00:00Z' }
  rows = {
    agent_tasks: { id: task.id, execution_profile: task.executionProfile, preview_session_id: task.previewSessionId, preview_client_slug: task.previewClientSlug, workspace_id: task.workspaceId, triggered_by: task.actorUserId, conversation_id: task.conversationId, status: 'running' },
    client_workspaces: { id: task.workspaceId, created_by: task.actorUserId, workspace_kind: 'mission_control_preview', archived_at: null },
    agent_conversations: { id: task.conversationId, workspace_id: task.workspaceId, started_by: task.actorUserId, execution_profile: task.executionProfile, preview_session_id: task.previewSessionId, preview_client_slug: task.previewClientSlug },
  }
  mocks.service.mockResolvedValue({ from: (table: string) => { const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: rows[table], error: null }) }; return query } })
  mocks.resolve.mockImplementation(async () => snapshot)
  const receipts = new Map()
  mocks.commit.mockImplementation(async (input) => {
    if (!receipts.has(input.mutationKey)) { snapshot.state = applyPreviewPatch(snapshot.state, input.patch); snapshot.revision++; receipts.set(input.mutationKey, input.patch) }
    return { snapshot, appliedPatch: receipts.get(input.mutationKey), created: true }
  })
})

describe('isolated preview tools', () => {
  it('offers exactly nine tools disjoint from production', () => {
    expect(PREVIEW_AGENT_TOOL_NAMES).toHaveLength(9)
    expect(PREVIEW_AGENT_TOOL_REGISTRATIONS.map((tool) => tool.name)).toEqual(PREVIEW_AGENT_TOOL_NAMES)
    expect(AGENT_TOOL_REGISTRY.some((tool) => (PREVIEW_AGENT_TOOL_NAMES as readonly string[]).includes(tool.name))).toBe(false)
  })
  it.each(['preview_get_status', 'preview_get_brand', 'preview_list_content', 'preview_get_calendar', 'preview_list_operations'] as const)('reads %s without leaking other clients', async (toolName) => {
    const result = await executePreviewAgentTool(task, toolName, {}, 'call-read')
    expect(result.success).toBe(true)
    expect(JSON.stringify(result)).not.toMatch(/lumen-health|northbank-homes|arc-and-stone/)
    expect(mocks.commit).not.toHaveBeenCalled()
  })
  it.each([
    ['preview_save_content', { id: 'meranti-coffee-content-new', title: 'New draft', body: 'Coffee notes', channel: 'instagram', status: 'draft' }, 'content.saved'],
    ['preview_move_content', { contentId: 'meranti-coffee-content-1', status: 'ready_for_review' }, 'content.status.set'],
    ['preview_set_automation', { automationId: 'meranti-coffee-automation-1', enabled: false }, 'automation.enabled.set'],
    ['preview_set_connector', { platform: 'instagram', connected: true, accountName: '@meranticoffee' }, 'connector.connection.set'],
  ] as const)('commits %s once with a stable receipt on retry', async (toolName, args, type) => {
    const result = await executePreviewAgentTool(task, toolName, args, 'call-write')
    expect(result).toMatchObject({ success: true, sessionUpdate: { revision: 1, patch: { type, clientSlug: 'meranti-coffee' } } })
    await executePreviewAgentTool(task, toolName, args, 'call-write')
    expect(snapshot.revision).toBe(1)
    expect(mocks.commit).toHaveBeenLastCalledWith(expect.objectContaining({ mutationKey: 'task-1:call-write' }))
  })
  it.each([
    ['preview_get_brand', { clientSlug: 'lumen-health' }],
    ['preview_move_content', { contentId: 'lumen-health-content-1', status: 'draft' }],
    ['preview_move_content', { contentId: 'meranti-coffee-content-1', status: 'scheduled' }],
    ['preview_set_connector', { platform: 'linkedin', connected: true, accountName: 'Real account' }],
    ['publish_content', {}],
  ])('rejects forged or unsafe tool input for %s', async (name, args) => {
    await expect(executePreviewAgentTool(task, name, args as Record<string, unknown>, 'call')).rejects.toThrow()
    expect(mocks.commit).not.toHaveBeenCalled()
  })
  it.each([
    ['agent_tasks', 'execution_profile', 'workspace'], ['agent_tasks', 'triggered_by', 'other'],
    ['agent_tasks', 'preview_session_id', 'other'], ['agent_tasks', 'preview_client_slug', 'lumen-health'],
    ['client_workspaces', 'workspace_kind', 'standard'], ['client_workspaces', 'created_by', 'other'],
    ['agent_conversations', 'preview_client_slug', 'lumen-health'], ['agent_conversations', 'workspace_id', 'other'],
  ])('rejects mismatched persisted %s.%s', async (table, key, value) => {
    rows[table][key] = value
    await expect(validatePreviewTask(task)).rejects.toThrow()
    expect(mocks.commit).not.toHaveBeenCalled()
  })
})
