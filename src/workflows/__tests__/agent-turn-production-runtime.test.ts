import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  resolveWorkspaceActor: vi.fn(),
  createServiceClient: vi.fn(),
  model: vi.fn(() => ({})),
  agent: vi.fn(),
  stream: vi.fn(async (_config: any): Promise<unknown> => ({ messages: [], steps: [] })),
}))
vi.mock('@/lib/ai/openrouter-workflow-model', () => ({ createOpenRouterWorkflowModel: mocks.model }))
vi.mock('@ai-sdk/workflow', () => ({ WorkflowAgent: class {
  constructor(private config: unknown) { mocks.agent(config) }
  async stream() { return mocks.stream(this.config) }
} }))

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

import { createProductionAgentRuntime, GREETING_FAST_PATH_INSTRUCTION } from '../agent-turn'
import { createPreviewSessionState } from '@/lib/mission-control/preview/state'
import { PREVIEW_SEED_VERSION } from '@/lib/mission-control/preview/types'
import { createWorkflowToolAdapters } from '../agent-tool-adapters'

const previewTask = {
  id: '10000000-0000-4000-8000-000000000001', workspaceId: '20000000-0000-4000-8000-000000000001',
  actorUserId: '30000000-0000-4000-8000-000000000001', conversationId: '40000000-0000-4000-8000-000000000001',
  previewSessionId: '50000000-0000-4000-8000-000000000001', previewClientSlug: 'meranti-coffee',
  executionProfile: 'mission_control_preview' as const, triggerType: 'chat', input: { message: 'Help with a draft' }, status: 'running',
}
function previewDatabase() {
  const rows: Record<string, Record<string, unknown>> = {
    agent_tasks: { id: previewTask.id, workspace_id: previewTask.workspaceId, triggered_by: previewTask.actorUserId, conversation_id: previewTask.conversationId, execution_profile: previewTask.executionProfile, preview_session_id: previewTask.previewSessionId, preview_client_slug: previewTask.previewClientSlug, status: 'running', trigger_type: 'chat', input: previewTask.input },
    client_workspaces: { id: previewTask.workspaceId, created_by: previewTask.actorUserId, workspace_kind: 'mission_control_preview', archived_at: null },
    agent_conversations: { id: previewTask.conversationId, workspace_id: previewTask.workspaceId, started_by: previewTask.actorUserId, execution_profile: previewTask.executionProfile, preview_session_id: previewTask.previewSessionId, preview_client_slug: previewTask.previewClientSlug },
    mission_control_preview_sessions: { id: previewTask.previewSessionId, actor_user_id: previewTask.actorUserId, workspace_id: previewTask.workspaceId, seed_version: PREVIEW_SEED_VERSION, state: createPreviewSessionState(new Date()), revision: 0, expires_at: '2099-01-01T00:00:00Z' },
  }
  mocks.createServiceClient.mockResolvedValue({ from: (table: string) => { const query = { select: () => query, eq: () => query, is: () => query, single: async () => ({ data: rows[table], error: null }), maybeSingle: async () => ({ data: rows[table], error: null }) }; return query } })
  return rows
}
beforeEach(() => { vi.clearAllMocks(); vi.stubEnv('MISSION_CONTROL_PREVIEW_AGENT_ENABLED', 'true') })
afterEach(() => { vi.unstubAllEnvs(); vi.doUnmock('@/lib/mission-control/preview/agent-model') })

describe('persisted preview runtime boundary', () => {
  it('loads persisted profile and linkage with the evaluated preview model', async () => {
    previewDatabase()
    const runtime = createProductionAgentRuntime()
    expect(await runtime.loadTask(previewTask.id)).toMatchObject(previewTask)
    await expect(runtime.buildPreviewPrompt(previewTask)).resolves.toContain('Meranti Coffee')
    expect(mocks.model).not.toHaveBeenCalled()
    expect(mocks.agent).not.toHaveBeenCalled()
  })
  it.each([
    ['agent_tasks', 'triggered_by', 'other', 'INVALID_PREVIEW_TASK'],
    ['agent_tasks', 'preview_session_id', 'other', 'INVALID_PREVIEW_TASK'],
    ['agent_tasks', 'workspace_id', 'other', 'INVALID_PREVIEW_TASK'],
    ['agent_tasks', 'preview_client_slug', 'lumen-health', 'INVALID_PREVIEW_TASK'],
    ['mission_control_preview_sessions', 'seed_version', 'old-seed', 'PREVIEW_SESSION_RESET_REQUIRED'],
    ['mission_control_preview_sessions', 'actor_user_id', '30000000-0000-4000-8000-000000000002', 'Preview session is unavailable'],
  ])('rejects %s.%s before any model construction', async (table, key, value, reason) => {
    previewDatabase()[table][key] = value
    await expect(createProductionAgentRuntime().buildPreviewPrompt(previewTask)).rejects.toThrow(reason)
    expect(mocks.model).not.toHaveBeenCalled()
  })
  it('honors the kill switch before session or model access', async () => {
    vi.stubEnv('MISSION_CONTROL_PREVIEW_AGENT_ENABLED', 'false')
    await expect(createProductionAgentRuntime().buildPreviewPrompt(previewTask)).rejects.toThrow('PREVIEW_AGENT_DISABLED')
    expect(mocks.createServiceClient).not.toHaveBeenCalled()
    expect(mocks.model).not.toHaveBeenCalled()
  })
  it('rejects a forged production adapter dispatch using the persisted profile', async () => {
    previewDatabase()
    const executeLocalTool = vi.fn()
    const tools = createWorkflowToolAdapters({ task: { ...previewTask, executionProfile: 'workspace' }, executeLocalTool })
    await expect(tools.get_workspace_status.execute({}, { toolCallId: 'call' })).rejects.toThrow('PREVIEW_PRODUCTION_DISPATCH_FORBIDDEN')
    expect(executeLocalTool).not.toHaveBeenCalled()
  })
  it('rejects a preview task in the local executor before loading turn state', async () => {
    previewDatabase()
    await expect(createProductionAgentRuntime().executeLocalTool({ taskId: previewTask.id, toolCallId: 'call', toolName: 'get_workspace_status', args: {}, workspaceId: previewTask.workspaceId, actorUserId: previewTask.actorUserId, conversationId: previewTask.conversationId })).rejects.toThrow('PREVIEW_PRODUCTION_DISPATCH_FORBIDDEN')
  })
  it('rejects preview tasks in the direct local and effect tool dispatchers', async () => {
    previewDatabase()
    const { executeAgentTool, executeAgentEffectTool } = await import('@/lib/agent/agent-tools')
    const service = await mocks.createServiceClient()
    await expect(executeAgentTool('get_workspace_status', {}, previewTask.workspaceId, previewTask.actorUserId, service, previewTask.conversationId, { agentTaskId: previewTask.id })).rejects.toThrow('PREVIEW_PRODUCTION_DISPATCH_FORBIDDEN')
    await expect(executeAgentEffectTool('publish_content', {}, previewTask.workspaceId, previewTask.actorUserId, service, previewTask.conversationId, { agentTaskId: previewTask.id })).rejects.toThrow('PREVIEW_PRODUCTION_DISPATCH_FORBIDDEN')
  })
  it('rejects a workspace profile targeting a preview workspace before model creation', async () => {
    const rows = previewDatabase()
    rows.agent_tasks.execution_profile = 'workspace'
    const { resolveWorkspaceActor } = await vi.importActual<typeof import('@/lib/workspace/resolve-workspace-actor')>('@/lib/workspace/resolve-workspace-actor')
    mocks.resolveWorkspaceActor.mockImplementationOnce(resolveWorkspaceActor)
    const { runProductionAgent } = await import('../agent-turn')
    await expect(runProductionAgent({ taskId: previewTask.id, runtime: { ...createProductionAgentRuntime(), markTaskTerminal: vi.fn(async () => true) } })).rejects.toThrow('Workspace access denied')
    expect(mocks.model).not.toHaveBeenCalled()
  })
  it('keeps production model settings and metering unchanged', async () => {
    await createProductionAgentRuntime().runAgentStream({ task: { ...previewTask, executionProfile: 'workspace', triggerType: 'automation' }, systemPrompt: 'Production', enabledTools: [], messages: [], inputMessageCount: 0, userInstruction: 'Help' })
    expect(mocks.model).toHaveBeenCalledWith('anthropic/claude-sonnet-4.5', expect.objectContaining({ cachePrompt: true, meter: { tag: 'agent.automation', workspaceId: previewTask.workspaceId, taskId: previewTask.id } }))
    // ENG-848 — the morning routine stays on Sonnet and sends no reasoning field at all.
    expect((mocks.model.mock.calls[0] as unknown[])[1]).not.toHaveProperty('reasoning')
    const config = mocks.agent.mock.calls[0][0]
    expect(config.maxOutputTokens).toBe(4096)
    expect(config.prepareStep).toBeUndefined()
    const stops = (steps: unknown[]) => (config.stopWhen as Array<(input: { steps: unknown[] }) => boolean>)
      .some((condition) => condition({ steps }))
    expect(stops(Array(14))).toBe(false)
    expect(stops(Array(15))).toBe(true)
  })
  it('ENG-848 — a workspace chat turn runs on GPT-6 Sol with thinking off, same cache flag, meter and limits', async () => {
    await createProductionAgentRuntime().runAgentStream({ task: { ...previewTask, executionProfile: 'workspace', triggerType: 'chat' }, systemPrompt: 'Production', enabledTools: ['complete_task'], messages: [], inputMessageCount: 0, userInstruction: 'Help' })
    expect(mocks.model).toHaveBeenCalledWith('openai/gpt-6-sol', expect.objectContaining({ cachePrompt: true, reasoning: { effort: 'none' }, meter: { tag: 'agent.chat', workspaceId: previewTask.workspaceId, taskId: previewTask.id } }))
    const config = mocks.agent.mock.calls[0][0]
    expect(config.maxOutputTokens).toBe(4096)
    const conditions = config.stopWhen as Array<(input: { steps: unknown[] }) => boolean>
    expect(conditions.some((condition) => condition({ steps: Array(15) }))).toBe(true)
    // ENG-924 — a step that wrote the reply and called only complete_task ends the loop there.
    const call = { type: 'tool-call', toolCallId: 'c-1', toolName: 'complete_task' }
    const replied = { text: 'The carousel is in the feed for review.', finishReason: 'tool-calls', toolCalls: [call] }
    expect(conditions.some((condition) => condition({ steps: [replied] }))).toBe(false)
    expect(Object.keys(config.tools)).toContain('complete_task')
    await config.tools.complete_task.execute({ summary: 'Made the carousel' }, {
      toolCallId: 'c-1',
      messages: [{ role: 'assistant', content: [{ type: 'text', text: replied.text }, call] }],
    }).catch(() => undefined)
    expect(conditions.some((condition) => condition({ steps: [replied] }))).toBe(true)
    expect(conditions.some((condition) => condition({ steps: [{ ...replied, text: '' }] }))).toBe(false)
    expect(conditions.every((condition) => typeof condition({ steps: [replied] }) === 'boolean')).toBe(true)
  })
  it('ENG-2185 — hands back the reply of a step that replied and completed, and only that', async () => {
    const call = { type: 'tool-call', toolCallId: 'c-1', toolName: 'complete_task' }
    const replied = { text: 'I made nothing: no new story.', finishReason: 'tool-calls', toolCalls: [call] }
    const run = async (last: Record<string, unknown>, executed: boolean) => {
      mocks.stream.mockImplementationOnce(async (config: any) => {
        // A call the SDK refused for bad input never reaches execute, so it is not a completion.
        if (executed) {
          await config.tools.complete_task.execute({ summary: 'none' }, {
            toolCallId: 'c-1',
            messages: [{ role: 'assistant', content: [{ type: 'text', text: replied.text }, call] }],
          }).catch(() => undefined)
        }
        return { messages: [], steps: [last] }
      })
      return await createProductionAgentRuntime().runAgentStream({ task: { ...previewTask, executionProfile: 'workspace', triggerType: 'automation' }, systemPrompt: 'Production', enabledTools: ['complete_task'], messages: [], inputMessageCount: 0, userInstruction: 'Help' })
    }
    expect(await run(replied, true)).toMatchObject({ completedReply: replied.text })
    expect((await run(replied, false)).completedReply).toBeNull()
    expect((await run({ ...replied, text: '' }, true)).completedReply).toBeNull()
    expect((await run({ ...replied, toolCalls: [{ ...call, toolName: 'make_reel' }] }, true)).completedReply).toBeNull()
  })
  it('ENG-1004 — a chat turn that asks for questions first holds the pipeline; one that does not, and a cron, do not', async () => {
    const enabledTools = ['generate_full_pipeline', 'ask_operator', 'complete_task'] as never
    const run = async (triggerType: string, userInstruction: string) => {
      mocks.agent.mockClear()
      await createProductionAgentRuntime().runAgentStream({ task: { ...previewTask, executionProfile: 'workspace', triggerType }, systemPrompt: 'Production', enabledTools, messages: [], inputMessageCount: 0, userInstruction })
      const tools = mocks.agent.mock.calls[0][0].tools
      return await tools.generate_full_pipeline.execute({ modality: 'carousel', format_description: 'carousel' }, { toolCallId: 'gen-1' })
        .catch((error: unknown) => error)
    }
    const { QUESTIONS_FIRST_HOLD, FORMAT_MISSING_HOLD } = await import('../agent-turn')
    const hold = { success: false, error: QUESTIONS_FIRST_HOLD }
    expect(await run('chat', 'Ask me questions first, then make a carousel about the metro line.')).toEqual(hold)
    // Unarmed: the call goes on to the real adapter (which fails here for want of a database).
    expect(await run('chat', 'Make a carousel about the metro line.')).not.toEqual(hold)
    expect(await run('automation', 'Ask me questions first, then make a carousel about the metro line.')).not.toEqual(hold)
    const formatHold = { success: false, error: FORMAT_MISSING_HOLD }
    expect(await run('chat', "Need something on Kenya's coffee harvest this week for the desk.")).toEqual(formatHold)
    expect(await run('chat', 'Cover the writers-vs-AI-drafts debate for Asad. Keep it useful for editors.')).toEqual(formatHold)
    expect(await run('chat', 'Kenya coffee prices and also the writers editing AI drafts thing. Go with whichever is stronger.')).toEqual(formatHold)
    expect(await run('chat', 'Carousel on Kenya coffee farmers. I have not decided on photos yet.')).toEqual(formatHold)
    expect(await run('chat', 'Write about whether publishers should ban raw AI copy. Make it punchy.')).toEqual(formatHold)
    expect(await run('chat', 'Write an article about whether publishers should ban raw AI copy. Make it punchy.')).toEqual(formatHold)
    expect(await run('chat', 'Something short on voice and originality when editing AI drafts.')).toEqual(formatHold)
    expect(await run('chat', 'Write an article, start now, no photos.')).not.toEqual(formatHold)
    expect(await run('automation', "Need something on Kenya's coffee harvest this week for the desk.")).not.toEqual(formatHold)
  })
  it('ENG-1260 — a greeting fast path passes no tool adapters; a real brief keeps its tool list', async () => {
    const enabledTools = ['generate_full_pipeline', 'ask_operator', 'complete_task'] as never
    await createProductionAgentRuntime().runAgentStream({
      task: { ...previewTask, executionProfile: 'workspace', triggerType: 'chat' },
      systemPrompt: GREETING_FAST_PATH_INSTRUCTION,
      enabledTools,
      messages: [{ role: 'user', content: 'hi' }],
      inputMessageCount: 1,
      userInstruction: 'hi',
      greetingFastPath: true,
    })
    const greeting = mocks.agent.mock.calls[0][0]
    expect(greeting.instructions).toBe(GREETING_FAST_PATH_INSTRUCTION)
    expect(greeting.tools).toEqual({})

    mocks.agent.mockClear()
    await createProductionAgentRuntime().runAgentStream({
      task: { ...previewTask, executionProfile: 'workspace', triggerType: 'chat' },
      systemPrompt: 'Production',
      enabledTools,
      messages: [],
      inputMessageCount: 0,
      userInstruction: 'Make a 3-slide carousel',
    })
    const brief = mocks.agent.mock.calls[0][0]
    expect(Object.keys(brief.tools)).toEqual(['generate_full_pipeline', 'ask_operator', 'complete_task'])
  })
  it('ENG-1001 — a slot timeout mid-turn ends the model loop at the next step boundary', async () => {
    let stop = false
    await createProductionAgentRuntime().runAgentStream({ task: { ...previewTask, executionProfile: 'workspace', triggerType: 'chat' }, systemPrompt: 'Production', enabledTools: [], messages: [], inputMessageCount: 0, userInstruction: 'Help', stopTurn: () => stop })
    const conditions = mocks.agent.mock.calls[0][0].stopWhen as Array<(input: { steps: unknown[] }) => boolean>
    expect(conditions.some((condition) => condition({ steps: [] }))).toBe(false)
    stop = true
    expect(conditions.some((condition) => condition({ steps: [] }))).toBe(true)
  })
  it('configures a cumulative preview budget and exclusively preview tools when an evaluated model is supplied by the test', async () => {
    vi.resetModules()
    vi.doMock('@/lib/mission-control/preview/agent-model', () => ({ MISSION_CONTROL_PREVIEW_MODEL: 'evaluation-test-model' }))
    const { createProductionAgentRuntime: createRuntime } = await import('../agent-turn')
    await createRuntime().runAgentStream({ task: previewTask, systemPrompt: 'Preview', enabledTools: [], messages: [], inputMessageCount: 0, userInstruction: 'Help' })
    const config = mocks.agent.mock.calls[0][0]
    expect(Object.keys(config.tools)).toHaveLength(9)
    expect(Object.keys(config.tools).every((name) => name.startsWith('preview_'))).toBe(true)
    expect(config.maxOutputTokens).toBe(1024)
    expect(config.prepareStep({ steps: [{ usage: { outputTokens: 600 } }] })).toEqual({ maxOutputTokens: 424 })
    expect(() => config.prepareStep({ steps: [{ usage: { outputTokens: 1024 } }] })).toThrow('PREVIEW_TURN_BUDGET_EXHAUSTED')
    expect(config.stopWhen({ steps: [{ usage: { outputTokens: 1024 } }] })).toBe(true)
    expect(config.stopWhen({ steps: Array.from({ length: 5 }, () => ({ usage: { outputTokens: 1 } })) })).toBe(true)
    expect(mocks.model).toHaveBeenCalledWith('evaluation-test-model', expect.objectContaining({ cachePrompt: false, meter: expect.objectContaining({ tag: 'agent.preview' }) }))
  })
})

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
