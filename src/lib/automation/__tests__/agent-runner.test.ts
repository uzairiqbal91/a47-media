import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: vi.fn(),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: vi.fn(),
}))
// ENG-1144 — the client account pays for scheduled runs; default: it can.
const usage = vi.hoisted(() => ({ gate: { run: true, billing: null } as Record<string, unknown> }))
vi.mock('@/lib/usage/workspace-billing', () => ({
  backgroundWorkGate: vi.fn(async () => usage.gate),
}))

import { EVERGREEN_BEAT_NOTE } from '@/lib/automation/evergreen-beat'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import {
  HEADLESS_DIRECTIVE,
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
  const updates: Array<{ content?: string; metadata?: Record<string, unknown> }> = []
  const from = vi.fn(() => ({
    select: vi.fn(() => ({
      eq: vi.fn(() => ({
        maybeSingle: vi.fn().mockResolvedValue({
          data: {
            metadata: { clientRequestId: REQUEST },
            input: { instruction: 'write a roundup', timezone: 'Asia/Dubai' },
          },
          error: null,
        }),
      })),
    })),
    update: vi.fn((payload: { content?: string; metadata?: Record<string, unknown> }) => {
      updates.push(payload)
      return { eq: vi.fn().mockResolvedValue({ error: null }) }
    }),
  }))
  return { value: { rpc, from } as never, rpc, from, updates }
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

  it('ENG-1144 — skips with a reason when the client account is out of usage, and starts nothing', async () => {
    actorOk()
    usage.gate = { run: false, reason: 'client_out_of_usage', message: "Paused: the client's weekly usage is used up." }
    const c = client()
    try {
      await expect(runWorkspaceAgentTurn({
        workspaceId: WS,
        ownerUserId: OWNER,
        instruction: 'write a roundup',
        serviceClient: c.value,
      })).resolves.toEqual({ ok: false, reason: 'out_of_usage', message: "Paused: the client's weekly usage is used up." })
      expect(c.rpc).not.toHaveBeenCalled()
    } finally {
      usage.gate = { run: true, billing: null }
    }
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

  it('stores the automation id on the task before dispatch', async () => {
    actorOk()
    const c = client()
    await runWorkspaceAgentTurn({
      workspaceId: WS,
      ownerUserId: OWNER,
      instruction: 'write a roundup',
      serviceClient: c.value,
      automationId: '99999999-9999-4999-8999-999999999999',
      dispatchTask: vi.fn().mockResolvedValue({ taskId: TASK, started: true, won: true }),
    })
    expect(c.updates).toEqual(expect.arrayContaining([
      expect.objectContaining({
        input: {
          instruction: 'write a roundup',
          timezone: 'Asia/Dubai',
          automationId: '99999999-9999-4999-8999-999999999999',
        },
      }),
    ]))
  })

  it('ENG-2451: stores how the run was started with the automation id', async () => {
    for (const startedBy of [{ via: 'schedule' as const }, { via: 'run_now' as const, userId: OWNER }, { via: 'mcp' as const, userId: REQUEST }]) {
      actorOk()
      const c = client()
      await runWorkspaceAgentTurn({
        workspaceId: WS,
        ownerUserId: OWNER,
        instruction: 'write a roundup',
        serviceClient: c.value,
        automationId: '99999999-9999-4999-8999-999999999999',
        startedBy,
        dispatchTask: vi.fn().mockResolvedValue({ taskId: TASK, started: true, won: true }),
      })
      expect(c.updates).toEqual(expect.arrayContaining([
        expect.objectContaining({
          input: {
            instruction: 'write a roundup',
            timezone: 'Asia/Dubai',
            automationId: '99999999-9999-4999-8999-999999999999',
            startedBy,
          },
        }),
      ]))
    }
  })

  it('does not replace the task input when the read fails or comes back empty', async () => {
    for (const read of [
      { data: null, error: { message: 'pooler down' } },
      { data: null, error: null },
      { data: { input: null }, error: null },
      { data: { input: ['not-an-object'] }, error: null },
    ]) {
      actorOk()
      const taskUpdates: unknown[] = []
      const from = vi.fn((table: string) => ({
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            maybeSingle: vi.fn().mockResolvedValue(
              table === 'agent_tasks' ? read : { data: { metadata: { clientRequestId: REQUEST } }, error: null },
            ),
          })),
        })),
        update: vi.fn((payload: unknown) => {
          if (table === 'agent_tasks') taskUpdates.push(payload)
          return { eq: vi.fn().mockResolvedValue({ error: null }) }
        }),
      }))
      await runWorkspaceAgentTurn({
        workspaceId: WS,
        ownerUserId: OWNER,
        instruction: 'write a roundup',
        serviceClient: { rpc: vi.fn().mockResolvedValue({
          data: [{ task_id: TASK, conversation_id: CONVERSATION, message_id: 'message-1', created: false }],
          error: null,
        }), from } as never,
        automationId: '99999999-9999-4999-8999-999999999999',
        dispatchTask: vi.fn().mockResolvedValue({ taskId: TASK, started: true, won: true }),
      })
      expect(taskUpdates).toEqual([])
    }
  })

  /**
   * The nine-hour Shahroz outage (2026-08-30): a topic-less automation instruction, an agent that
   * went straight to `generate`, a refusal it reissued unchanged, and "I'm experiencing a technical
   * failure with the content generation system" told to the client nine times while nothing was
   * broken.
   *
   * These assert the standing order that arrives WITH the instruction, because the refusal text
   * that arrives after it demonstrably did not hold — `articleNotFoundGuidance` was written for an
   * earlier instance of the same loop and the agent talked past it again.
   *
   * Asserting the CLAUSES, not the exact sentence: reword the directive freely, but a rewrite that
   * drops research-first, drops the topic-less case, or stops forbidding the invented outage is the
   * outage shipping again, and that is what must fail here.
   */
  describe('the headless standing order (Shahroz outage, 2026-08-30)', () => {
    async function dispatchedInstruction(instruction: string): Promise<string> {
      actorOk()
      const c = client()
      await runWorkspaceAgentTurn({
        workspaceId: WS,
        ownerUserId: OWNER,
        instruction,
        serviceClient: c.value,
        dispatchTask: vi.fn().mockResolvedValue({ taskId: TASK, started: true, won: true }),
      })
      const [, args] = c.rpc.mock.calls[0] as [string, { p_instruction: string }]
      return args.p_instruction
    }

    it("orders research BEFORE generate, so a topic-less brief cannot dead-end at the refusal", async () => {
      const sent = await dispatchedInstruction('write a post about my expertise')
      expect(sent).toMatch(/research_topic/)
      expect(sent).toMatch(/before generate/i)
    })

    it('tells the agent a brief naming no story is still a research task — the exact Shahroz shape', async () => {
      // "Create a linkedin post about my topics of expertise" names nothing to research, and the
      // agent read that as permission to skip research entirely. Without this clause the
      // research-first rule reads as inapplicable precisely when it is needed most.
      const sent = await dispatchedInstruction('Create a linkedin post about my topics of expertise')
      expect(sent).toMatch(/names no story/i)
      expect(sent).toMatch(/never a reason to skip/i)
    })

    it('forbids the two behaviours that turned one refusal into nine silent hours', async () => {
      const sent = await dispatchedInstruction('write a post')
      // 1. Reissuing the identical call — the loop itself.
      expect(sent).toMatch(/never reissue an identical failing call/i)
      // 2. Reporting an outage that never happened — what reached the client.
      expect(sent).toMatch(/never tell the operator a backend, system or technical fault/i)
      // And a refusal is framed as actionable, not as breakage.
      expect(sent).toMatch(/instruction to follow, not a fault to report/i)
    })

    it("keeps the operator's own instruction verbatim and first, with the directive appended", async () => {
      // The directive must never displace or paraphrase the brief the client actually wrote.
      const brief = 'Produce a roughly 600-word evergreen piece on GCC currency pegs.'
      const sent = await dispatchedInstruction(brief)
      expect(sent.startsWith(brief)).toBe(true)
      expect(sent).toBe(`${brief}\n\n${HEADLESS_DIRECTIVE}`)
    })

    it('ENG-1359 — an Evergreen beat automation carries the background-not-news note after the brief; off adds nothing', async () => {
      const brief = 'One prompt pattern that works for non-technical staff.'
      actorOk()
      const c = client()
      await runWorkspaceAgentTurn({
        workspaceId: WS,
        ownerUserId: OWNER,
        instruction: brief,
        serviceClient: c.value,
        evergreenBeat: true,
        dispatchTask: vi.fn().mockResolvedValue({ taskId: TASK, started: true, won: true }),
      })
      const [, args] = c.rpc.mock.calls[0] as [string, { p_instruction: string }]
      expect(args.p_instruction).toBe(`${brief}\n\n${EVERGREEN_BEAT_NOTE}\n\n${HEADLESS_DIRECTIVE}`)
      expect(await dispatchedInstruction(brief)).toBe(`${brief}\n\n${HEADLESS_DIRECTIVE}`)
    })

    it('persists only the client brief on the user bubble, keeping the standing order on the task', async () => {
      actorOk()
      const c = client()
      const brief = 'Produce a roughly 600-word evergreen piece on GCC currency pegs.'
      await runWorkspaceAgentTurn({
        workspaceId: WS,
        ownerUserId: OWNER,
        instruction: brief,
        clientRequestId: REQUEST,
        serviceClient: c.value,
        dispatchTask: vi.fn().mockResolvedValue({ taskId: TASK, started: true, won: true }),
      })
      const [, args] = c.rpc.mock.calls[0] as [string, { p_instruction: string }]
      expect(args.p_instruction).toBe(`${brief}\n\n${HEADLESS_DIRECTIVE}`)
      expect(c.updates).toEqual([{
        content: brief,
        metadata: { clientRequestId: REQUEST, fromAutomation: true },
      }])
    })

    it('keeps the pre-existing guardrails that were already load-bearing', async () => {
      // ENG-176 / the reframe-as-opinion ban and the never-publish rule predate this change and
      // must survive it — a directive rewrite is exactly how a safety clause goes missing.
      const sent = await dispatchedInstruction('write a post')
      expect(sent).toMatch(/never publish/i)
      expect(sent).toMatch(/stop rather than reframing the request as opinion/i)
      expect(sent).toMatch(/do not ask clarifying questions/i)
      expect(sent).toMatch(/exactly one on-brand draft/i)
    })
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
      taskId: TASK,
    })
  })

  it('does not attach a task id when the turn is never created', async () => {
    actorOk()
    const c = client()
    c.rpc.mockRejectedValueOnce(new Error('create failed'))
    await expect(runWorkspaceAgentTurn({
      workspaceId: WS,
      ownerUserId: OWNER,
      instruction: 'write a roundup',
      serviceClient: c.value,
      dispatchTask: vi.fn(),
    })).resolves.toEqual({
      ok: false,
      reason: 'infra_error',
      message: 'create failed',
    })
  })
})
