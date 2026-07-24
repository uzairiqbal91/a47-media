/**
 * U9 — the headless agent-turn runner. Load-bearing behaviours (cheap to pin with a stubbed loop):
 * the onboarding gate, owner attribution, the concurrency guard, the honest terminal state (both the
 * iteration-exhausted and paused-for-input branches), and the dynamic paid-tool budget helper.
 *
 * We stub `runAgentLoop` (the loop is exercised elsewhere) but keep the REAL `paidToolExceedsDeadline`,
 * and stub `resolveWorkspaceActor` (its own folding is covered in its unit test). The service client is
 * a scripted chainable so we assert the runner's control flow, not Supabase.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
  createServiceClient: vi.fn(),
}))
vi.mock('@/lib/agent/agent-loop', async () => {
  const actual = await vi.importActual<typeof import('@/lib/agent/agent-loop')>(
    '@/lib/agent/agent-loop',
  )
  return { ...actual, runAgentLoop: vi.fn().mockResolvedValue(undefined) }
})
vi.mock('@/lib/workspace/resolve-workspace-actor', async () => {
  const actual = await vi.importActual<
    typeof import('@/lib/workspace/resolve-workspace-actor')
  >('@/lib/workspace/resolve-workspace-actor')
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})

import { runAgentLoop, paidToolExceedsDeadline } from '@/lib/agent/agent-loop'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { runWorkspaceAgentTurn } from '@/lib/automation/agent-runner'

const WS = '11111111-1111-1111-1111-111111111111'
const OWNER = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'

/** A scripted chainable Supabase stub: every terminal (`await builder` or `.single()`) shifts the
 *  next response off `queue`, in the exact order the runner reaches them. */
function makeClient(queue: unknown[]) {
  const updates: Array<Record<string, unknown>> = []
  const inserts: Array<Record<string, unknown>> = []
  const shift = () => Promise.resolve(queue.shift())
  const builder: Record<string | symbol, unknown> = new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === 'then') return (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => shift().then(res, rej)
        if (prop === 'single') return () => shift()
        if (prop === 'update') return (payload: Record<string, unknown>) => { updates.push(payload); return builder }
        if (prop === 'insert') return (payload: Record<string, unknown>) => { inserts.push(payload); return builder }
        return () => builder
      },
    },
  )
  return { client: { from: () => builder } as never, updates, inserts }
}

function actorOk() {
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({
    ok: true,
    workspace: { id: WS } as never,
    client: {} as never,
    workspaceId: WS,
    actorUserId: OWNER,
    via: 'staff',
  } as never)
}

beforeEach(() => vi.clearAllMocks())

describe('runWorkspaceAgentTurn', () => {
  it('rejects an empty instruction before touching the actor', async () => {
    const { client } = makeClient([])
    const out = await runWorkspaceAgentTurn({ workspaceId: WS, ownerUserId: OWNER, instruction: '   ', serviceClient: client })
    expect(out).toEqual({ ok: false, reason: 'no_instruction', message: expect.any(String) })
    expect(resolveWorkspaceActor).not.toHaveBeenCalled()
  })

  it('skips an un-onboarded workspace (no conversation/task, loop not run)', async () => {
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: false, reason: 'not_onboarded', workspace: {} as never } as never)
    const { client } = makeClient([])
    const out = await runWorkspaceAgentTurn({ workspaceId: WS, ownerUserId: OWNER, instruction: 'go', serviceClient: client })
    expect(out).toEqual({ ok: false, reason: 'not_onboarded', message: expect.any(String) })
    expect(runAgentLoop).not.toHaveBeenCalled()
  })

  it('is blocked by the per-workspace concurrency guard', async () => {
    actorOk()
    const { client } = makeClient([{ count: 3 }])
    const out = await runWorkspaceAgentTurn({ workspaceId: WS, ownerUserId: OWNER, instruction: 'go', serviceClient: client })
    expect(out).toMatchObject({ ok: false, reason: 'concurrency_limit' })
    expect(runAgentLoop).not.toHaveBeenCalled()
  })

  it('happy path: runs the loop as the OWNER and reports a produced draft', async () => {
    actorOk()
    const { client, inserts } = makeClient([
      { count: 0 },
      { data: { id: 'conv1' }, error: null },
      { data: { id: 'task1' }, error: null },
      { data: { status: 'completed', output: { completed: true } } },
    ])
    const out = await runWorkspaceAgentTurn({ workspaceId: WS, ownerUserId: OWNER, instruction: 'write a roundup', serviceClient: client })
    expect(out).toEqual({ ok: true, status: 'completed', draftProduced: true, taskId: 'task1', conversationId: 'conv1' })
    // Owner attribution — the DB half. The conversation and task are WRITTEN as the owner with the
    // automation trigger, the exact invariant a refactor (e.g. swapping in actor.actorUserId) could
    // silently break while every other assertion still passed.
    expect(inserts[0]).toMatchObject({ workspace_id: WS, started_by: OWNER })
    expect(inserts[1]).toMatchObject({ triggered_by: OWNER, trigger_type: 'automation' })
    // Loop runs headless as the owner, with a wall-clock deadline, no request/SSE dependency, and
    // publish_content hard-stripped so an unattended run can never post to a real account.
    const call = vi.mocked(runAgentLoop).mock.calls[0][0]
    expect(call.userId).toBe(OWNER)
    expect(call.taskId).toBe('task1')
    expect(call.conversationId).toBe('conv1')
    expect(call.caps?.deadlineAt).toBeGreaterThan(Date.now())
    expect(call.signal).toBeInstanceOf(AbortSignal)
    expect(call.forbiddenTools).toContain('publish_content')
  })

  it('iteration exhaustion → honest non-success status, no draft', async () => {
    actorOk()
    const { client, updates } = makeClient([
      { count: 0 },
      { data: { id: 'conv1' }, error: null },
      { data: { id: 'task1' }, error: null },
      { data: { status: 'completed', output: { completed: false } } },
      { error: null },
    ])
    const out = await runWorkspaceAgentTurn({ workspaceId: WS, ownerUserId: OWNER, instruction: 'go', serviceClient: client })
    expect(out).toMatchObject({ ok: true, status: 'incomplete', draftProduced: false })
    // The optimistic 'completed' is rewritten to a non-success terminal status.
    expect(updates.some((u) => u.status === 'failed')).toBe(true)
  })

  it('paused-for-input → non-success status, no stranded paused row', async () => {
    actorOk()
    const { client, updates } = makeClient([
      { count: 0 },
      { data: { id: 'conv1' }, error: null },
      { data: { id: 'task1' }, error: null },
      { data: { status: 'paused', output: {} } },
      { error: null },
    ])
    const out = await runWorkspaceAgentTurn({ workspaceId: WS, ownerUserId: OWNER, instruction: 'go', serviceClient: client })
    expect(out).toMatchObject({ ok: true, status: 'paused', draftProduced: false })
    expect(updates.some((u) => u.status === 'failed')).toBe(true)
  })

  it('a NON-terminal residual status (double DB-write failure) is rewritten to failed, not stranded', async () => {
    // If the loop's finalize UPDATE and its catch-block 'failed' UPDATE both threw, the row is left
    // in an active state ('processing'). Reconcile must rewrite it to 'failed' so it does not
    // permanently consume a concurrency slot and become invisible to the failed-task exception lane.
    actorOk()
    const { client, updates } = makeClient([
      { count: 0 },
      { data: { id: 'conv1' }, error: null },
      { data: { id: 'task1' }, error: null },
      { data: { status: 'processing', output: {} } },
      { error: null },
    ])
    const out = await runWorkspaceAgentTurn({ workspaceId: WS, ownerUserId: OWNER, instruction: 'go', serviceClient: client })
    expect(out).toMatchObject({ ok: true, status: 'incomplete', draftProduced: false })
    expect(updates.some((u) => u.status === 'failed')).toBe(true)
  })
})

describe('paidToolExceedsDeadline (dynamic paid-tool budget)', () => {
  it('refuses a long render when the deadline would be blown', () => {
    const now = 1_000_000
    // generate_video needs ~30s; only 10s left → refused.
    expect(paidToolExceedsDeadline('generate_video', now, now + 10_000)).toBe(true)
    // plenty of time → allowed.
    expect(paidToolExceedsDeadline('generate_video', now, now + 120_000)).toBe(false)
  })

  it('never gates a cheap/non-render tool', () => {
    const now = 1_000_000
    expect(paidToolExceedsDeadline('complete_task', now, now + 100)).toBe(false)
  })

  it('gates watch_video (a ~200s vendor call) so a late start cannot outlive the function and strand the charge', () => {
    const now = 1_000_000
    // watch_video's own timeout is 200s; started with less than that left it would be killed mid-call
    // before the refund runs. Refused unless the full budget remains.
    expect(paidToolExceedsDeadline('watch_video', now, now + 120_000)).toBe(true)
    expect(paidToolExceedsDeadline('watch_video', now, now + 205_000)).toBe(false)
  })
})
