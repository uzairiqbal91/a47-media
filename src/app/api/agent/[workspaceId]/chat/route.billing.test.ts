import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * ENG-1144 — the chat asks before running when the client account is out of usage.
 *
 * Staff get "The client's weekly usage is used up — run anyway on A47?" (402, nothing started);
 * their re-send with `runOnA47: true` is recorded as A47-paid BEFORE the turn is dispatched, so
 * every charge inside it sees that. A non-staff sender just hears that their usage is used up.
 */
const mocks = vi.hoisted(() => ({
  billing: null as Record<string, unknown> | null,
  canPay: true,
  createAgentTurn: vi.fn(),
  dispatchAgentTask: vi.fn(),
  recordStaffConfirmedTurn: vi.fn(),
  noteWorkspaceOutOfUsageSafely: vi.fn(),
  markTaskTerminal: vi.fn(async (..._args: unknown[]) => true),
  order: [] as string[],
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'actor-1' } } }) } })),
  createServiceClient: vi.fn(async () => ({})),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: vi.fn(async () => ({ ok: true, via: 'staff', client: null })),
  workspaceActorErrorResponse: vi.fn(),
}))
vi.mock('@/lib/workspace/mc-capability-gates', () => ({ assertCanGenerate: vi.fn(async () => null) }))
vi.mock('@/lib/agent/durable/task-store', () => ({
  createAgentTurn: (...args: unknown[]) => { mocks.order.push('create'); return mocks.createAgentTurn(...args) },
  markTaskTerminal: (...args: unknown[]) => { mocks.order.push('terminal'); return mocks.markTaskTerminal(...args) },
}))
vi.mock('@/lib/agent/durable/dispatcher', () => ({
  dispatchAgentTask: (...args: unknown[]) => { mocks.order.push('dispatch'); return mocks.dispatchAgentTask(...args) },
}))
vi.mock('@/lib/agent/durable/ui-stream-response', () => ({
  createDurableUIStreamResponse: vi.fn(async () => new Response('stream')),
}))
vi.mock('@/lib/usage/workspace-billing', async () => ({
  staffMayRunOnA47: (await vi.importActual<typeof import('@/lib/usage/workspace-payer')>('@/lib/usage/workspace-payer')).staffMayRunOnA47,
  resolveWorkspaceBilling: vi.fn(async () => mocks.billing),
  workspaceCanPay: vi.fn(async () => mocks.canPay),
  noteWorkspaceOutOfUsageSafely: (...args: unknown[]) => mocks.noteWorkspaceOutOfUsageSafely(...args),
  recordStaffConfirmedTurn: (...args: unknown[]) => { mocks.order.push('confirm'); return mocks.recordStaffConfirmedTurn(...args) },
}))

import { POST } from './route'

const workspaceId = '11111111-1111-4111-8111-111111111111'

function send(extra: Record<string, unknown> = {}) {
  return POST(
    new Request('http://localhost/api', {
      method: 'POST',
      body: JSON.stringify({ messages: [{ role: 'user', parts: [{ type: 'text', text: 'Make a carousel' }] }], ...extra }),
    }),
    { params: Promise.resolve({ workspaceId }) },
  )
}

const clientBilling = (actorIsStaff: boolean) => ({
  workspaceId,
  paidBy: 'client',
  a47Reason: null,
  billingPublisherId: 'client-1',
  chargeTo: 'client-1',
  actorUserId: 'actor-1',
  actorIsStaff,
  actorHasUnlimitedUsage: actorIsStaff,
})

describe('chat — client out of usage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.order = []
    mocks.canPay = true
    mocks.billing = clientBilling(true)
    mocks.createAgentTurn.mockResolvedValue({ id: 'task-1', conversationId: 'c-1', created: true })
    mocks.dispatchAgentTask.mockResolvedValue({ runId: 'run-1' })
    mocks.recordStaffConfirmedTurn.mockResolvedValue(undefined)
  })

  it('runs normally while the client has usage', async () => {
    const response = await send()
    expect(response.status).toBe(200)
    expect(mocks.createAgentTurn).toHaveBeenCalled()
    expect(mocks.recordStaffConfirmedTurn).not.toHaveBeenCalled()
  })

  it('asks staff before running, and starts nothing', async () => {
    mocks.canPay = false
    const response = await send()
    expect(response.status).toBe(402)
    await expect(response.json()).resolves.toMatchObject({
      code: 'client_out_of_usage',
      error: "The client's weekly usage is used up — run anyway on A47?",
      canRunOnA47: true,
    })
    expect(mocks.createAgentTurn).not.toHaveBeenCalled()
    expect(mocks.noteWorkspaceOutOfUsageSafely).toHaveBeenCalledTimes(1)
  })

  it('staff confirm: the turn runs and is recorded as A47-paid before it is dispatched', async () => {
    mocks.canPay = false
    const response = await send({ runOnA47: true })
    expect(response.status).toBe(200)
    expect(mocks.recordStaffConfirmedTurn).toHaveBeenCalledWith(expect.anything(), {
      workspaceId,
      taskId: 'task-1',
      actorUserId: 'actor-1',
      billingPublisherId: 'client-1',
    })
    expect(mocks.order).toEqual(['create', 'confirm', 'dispatch'])
  })

  it('if the A47 choice cannot be recorded, the turn is closed and NOT dispatched', async () => {
    mocks.canPay = false
    mocks.recordStaffConfirmedTurn.mockRejectedValue(new Error('db down'))
    const response = await send({ runOnA47: true })
    expect(response.status).toBe(503)
    expect(mocks.order).toEqual(['create', 'confirm', 'terminal'])
    expect(mocks.dispatchAgentTask).not.toHaveBeenCalled()
  })

  it('a non-staff sender cannot choose A47: they are told their usage is used up', async () => {
    mocks.canPay = false
    mocks.billing = clientBilling(false)
    const response = await send({ runOnA47: true })
    expect(response.status).toBe(402)
    await expect(response.json()).resolves.toMatchObject({ code: 'out_of_usage' })
    expect(mocks.createAgentTurn).not.toHaveBeenCalled()
    expect(mocks.recordStaffConfirmedTurn).not.toHaveBeenCalled()
  })

  it('ENG-2107: in a customer\'s own brand staff are told, not offered A47, even if they ask', async () => {
    mocks.canPay = false
    mocks.billing = { ...clientBilling(true), selfServe: true }
    const response = await send({ runOnA47: true })
    expect(response.status).toBe(402)
    const body = await response.json()
    expect(body).toMatchObject({ code: 'customer_brand_out_of_usage' })
    expect(body.error).toContain("A47 does not cover a customer's own brand")
    expect(body.canRunOnA47).toBeUndefined()
    expect(mocks.createAgentTurn).not.toHaveBeenCalled()
    expect(mocks.recordStaffConfirmedTurn).not.toHaveBeenCalled()
  })

  it('runOnA47 is ignored while the client still has usage (the client pays)', async () => {
    const response = await send({ runOnA47: true })
    expect(response.status).toBe(200)
    expect(mocks.recordStaffConfirmedTurn).not.toHaveBeenCalled()
  })
})
