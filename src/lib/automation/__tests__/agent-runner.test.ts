import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: vi.fn(),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: vi.fn(),
}))

import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import {
  HEADLESS_FORBIDDEN_TOOLS,
  runWorkspaceAgentTurn,
} from '@/lib/automation/agent-runner'

const WS = '11111111-1111-4111-8111-111111111111'
const OWNER = '22222222-2222-4222-8222-222222222222'
const REQUEST = '33333333-3333-4333-8333-333333333333'
const TASK = '44444444-4444-4444-8444-444444444444'
const CONVERSATION = '55555555-5555-4555-8555-555555555555'

function actorOk() {
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({
    ok: true,
    workspaceId: WS,
    actorUserId: OWNER,
    via: 'owner',
    workspace: { id: WS },
    client: {},
  } as never)
}

function client() {
  const rpc = vi.fn().mockResolvedValue({
    data: [{
      task_id: TASK,
      conversation_id: CONVERSATION,
      message_id: 'message-1',
      created: true,
    }],
    error: null,
  })
  return { value: { rpc } as never, rpc }
}

beforeEach(() => vi.clearAllMocks())

describe('runWorkspaceAgentTurn', () => {
  it('rejects an empty instruction before resolving the actor', async () => {
    const c = client()
    await expect(runWorkspaceAgentTurn({
      workspaceId: WS,
      ownerUserId: OWNER,
      instruction: ' ',
      serviceClient: c.value,
    })).resolves.toMatchObject({ ok: false, reason: 'no_instruction' })
    expect(resolveWorkspaceActor).not.toHaveBeenCalled()
  })

  it('skips a workspace that is not onboarded', async () => {
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({
      ok: false,
      reason: 'not_onboarded',
      workspace: {},
    } as never)
    const c = client()
    await expect(runWorkspaceAgentTurn({
      workspaceId: WS,
      ownerUserId: OWNER,
      instruction: 'write a roundup',
      serviceClient: c.value,
    })).resolves.toMatchObject({ ok: false, reason: 'not_onboarded' })
    expect(c.rpc).not.toHaveBeenCalled()
  })

  it('creates an owner-attributed durable automation turn and dispatches it', async () => {
    actorOk()
    const c = client()
    const dispatchTask = vi.fn().mockResolvedValue({
      taskId: TASK,
      runId: 'workflow-run',
      started: true,
      won: true,
    })

    await expect(runWorkspaceAgentTurn({
      workspaceId: WS,
      ownerUserId: OWNER,
      instruction: 'write a roundup',
      clientRequestId: REQUEST,
      serviceClient: c.value,
      dispatchTask,
    })).resolves.toEqual({
      ok: true,
      status: 'queued',
      draftProduced: false,
      taskId: TASK,
      conversationId: CONVERSATION,
    })

    expect(c.rpc).toHaveBeenCalledWith('create_agent_turn', expect.objectContaining({
      p_workspace_id: WS,
      p_actor_user_id: OWNER,
      p_client_request_id: REQUEST,
      p_trigger_type: 'automation',
      p_forbidden_tools: HEADLESS_FORBIDDEN_TOOLS,
    }))
    expect(dispatchTask).toHaveBeenCalledWith(TASK)
  })

  it('reports dispatch failures without reviving the deleted in-request loop', async () => {
    actorOk()
    const c = client()
    const dispatchTask = vi.fn().mockRejectedValue(new Error('workflow unavailable'))
    await expect(runWorkspaceAgentTurn({
      workspaceId: WS,
      ownerUserId: OWNER,
      instruction: 'write a roundup',
      serviceClient: c.value,
      dispatchTask,
    })).resolves.toMatchObject({
      ok: false,
      reason: 'infra_error',
      message: 'workflow unavailable',
    })
  })
})
