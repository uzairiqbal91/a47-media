/**
 * ENG-1144 — "Run Now" on an automation when the workspace's client account is out of usage.
 *
 * It used to answer 202 and then do nothing (the background run skipped). Now nothing is claimed:
 * the route answers 402 with the reason, staff are offered "run anyway on A47?" and their re-send
 * runs it with the choice recorded; anyone else just hears why.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const usage = vi.hoisted(() => ({
  canPay: false,
  actorIsStaff: true,
  selfServe: false,
  note: vi.fn(),
}))

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: (cb: () => Promise<void>) => { void cb() },
}))
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(), createServiceClient: vi.fn(async () => ({})) }))
vi.mock('@/lib/automation/authorize-automation', () => ({ authorizeAutomationById: vi.fn() }))
vi.mock('@/lib/automation/agent-runner', () => ({ runWorkspaceAgentTurn: vi.fn(async () => ({ ok: true, status: 'queued' })) }))
vi.mock('@/lib/automation/notify', () => ({ notifyAutomationOutcome: vi.fn() }))
vi.mock('@/lib/workspace/mc-capability-gates', () => ({ assertCanGenerate: vi.fn(async () => null) }))
vi.mock('@/lib/usage/workspace-billing', async () => ({
  staffMayRunOnA47: (await vi.importActual<typeof import('@/lib/usage/workspace-payer')>('@/lib/usage/workspace-payer')).staffMayRunOnA47,
  resolveWorkspaceBilling: vi.fn(async () => ({
    workspaceId: 'ws', paidBy: 'client', a47Reason: null, billingPublisherId: 'client-1', chargeTo: 'client-1', actorUserId: 'u', actorIsStaff: usage.actorIsStaff, selfServe: usage.selfServe,
  })),
  workspaceCanPay: vi.fn(async () => usage.canPay),
  noteWorkspaceOutOfUsageSafely: usage.note,
}))

import { createClient } from '@/lib/supabase/server'
import { authorizeAutomationById } from '@/lib/automation/authorize-automation'
import { runWorkspaceAgentTurn } from '@/lib/automation/agent-runner'
import { POST } from '@/app/api/automations/[id]/run/route'

const USER = '11111111-1111-4111-8111-111111111111'
const AUTOMATION = '99999999-9999-4999-8999-999999999999'
const STALE = new Date(Date.now() - 60 * 60 * 1000).toISOString()

function service() {
  const updates: unknown[] = []
  const from = () => {
    const b: Record<string, unknown> = {}
    let updating = false
    Object.assign(b, {
      select: () => (updating ? Promise.resolve({ data: [{ id: AUTOMATION }], error: null }) : b),
      update: (payload: unknown) => { updating = true; updates.push(payload); return b },
      eq: () => b,
      is: () => b,
      single: async () => ({ data: { name: 'US markets', selection_criteria: { instruction: 'Write.' }, last_run_at: STALE, run_count: 1 }, error: null }),
      // ENG-2094: the House Lens read before a post run. One lens, so the post may run.
      maybeSingle: async () => ({ data: { id: 'lens-1', name: 'House Lens' }, error: null }),
    })
    return b
  }
  return { client: { from } as never, updates }
}

const send = (body?: unknown) => POST(
  new NextRequest(`http://localhost/api/automations/${AUTOMATION}/run`, { method: 'POST', ...(body ? { body: JSON.stringify(body) } : {}) }),
  { params: Promise.resolve({ id: AUTOMATION }) },
)

let svc: ReturnType<typeof service>

beforeEach(() => {
  vi.clearAllMocks()
  usage.canPay = false
  usage.actorIsStaff = true
  usage.selfServe = false
  svc = service()
  vi.mocked(createClient).mockResolvedValue({ auth: { getUser: async () => ({ data: { user: { id: USER } } }) } } as never)
  vi.mocked(authorizeAutomationById).mockResolvedValue({ ok: true, client: svc.client, ownerUserId: 'owner', workspaceId: 'ws' } as never)
})

describe('Run Now — client out of usage', () => {
  it('staff: 402 asking "run anyway on A47?", nothing claimed, nothing run', async () => {
    const res = await send()
    expect(res.status).toBe(402)
    await expect(res.json()).resolves.toMatchObject({ reason: 'client_out_of_usage', canRunOnA47: true })
    expect(svc.updates).toHaveLength(0)
    expect(runWorkspaceAgentTurn).not.toHaveBeenCalled()
    expect(usage.note).toHaveBeenCalledTimes(1)
  })

  it('staff re-send with runOnA47: runs, with the A47 choice passed to the runner', async () => {
    const res = await send({ runOnA47: true })
    expect(res.status).toBe(202)
    await vi.waitFor(() => expect(runWorkspaceAgentTurn).toHaveBeenCalledWith(expect.objectContaining({ runOnA47ConfirmedBy: USER })))
  })

  it('not staff: 402 with no A47 option, even if they ask for it', async () => {
    usage.actorIsStaff = false
    const res = await send({ runOnA47: true })
    expect(res.status).toBe(402)
    await expect(res.json()).resolves.toMatchObject({ canRunOnA47: false })
    expect(runWorkspaceAgentTurn).not.toHaveBeenCalled()
  })

  it('ENG-2107: staff in a customer\'s own brand get no A47 option, even if they ask', async () => {
    usage.selfServe = true
    const res = await send({ runOnA47: true })
    expect(res.status).toBe(402)
    const body = await res.json()
    expect(body).toMatchObject({ reason: 'client_out_of_usage', canRunOnA47: false })
    expect(body.error).toContain("A47 does not cover a customer's own brand")
    expect(runWorkspaceAgentTurn).not.toHaveBeenCalled()
  })

  it('with usage left it runs as before, charged to the client', async () => {
    usage.canPay = true
    const res = await send()
    expect(res.status).toBe(202)
    await vi.waitFor(() => expect(runWorkspaceAgentTurn).toHaveBeenCalled())
    expect(vi.mocked(runWorkspaceAgentTurn).mock.calls[0][0]).not.toHaveProperty('runOnA47ConfirmedBy')
  })
})
