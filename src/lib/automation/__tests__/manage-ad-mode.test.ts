import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/automation/authorize-automation', () => ({ authorizeAutomationById: vi.fn() }))
vi.mock('@/lib/workspace/mc-capability-gates', () => ({ assertCanGenerate: vi.fn(async () => null) }))
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: vi.fn(async () => ({})) }))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: vi.fn(),
  workspaceActorErrorResponse: vi.fn(() => new Response(null, { status: 403 })),
}))
vi.mock('@/lib/mcp/tool-access', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/mcp/tool-access')>()),
  mcpToolActorForPublisher: vi.fn(),
}))

import { authorizeAutomationById } from '@/lib/automation/authorize-automation'
import { createAutomation, criteriaWithAdMode, updateAutomation } from '@/lib/automation/manage'
import { readAutomationOutput } from '@/lib/automation/output-type'
import { REEL_MODE_STAFF_ONLY } from '@/lib/mcp/reel-mode'
import { mcpToolActorForPublisher } from '@/lib/mcp/tool-access'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'

const USER = '11111111-1111-4111-8111-111111111111'
const OWNER = '33333333-3333-4333-8333-333333333333'
const AUTO = '99999999-9999-4999-8999-999999999999'
const WS = '22222222-2222-4222-8222-222222222222'
const PRODUCT = 'https://shop.example/matcha'
const INSTRUCTION = 'Instagram only. One 15 second Reel for Slow Green matcha. Hands only, no faces.'

/** A service client that counts no automations and records the insert. */
function createClient() {
  const inserts: Record<string, unknown>[] = []
  const client = {
    from: () => ({
      select: () => ({ eq: async () => ({ count: 0 }) }),
      insert: (payload: Record<string, unknown>) => {
        inserts.push(payload)
        return { select: () => ({ single: async () => ({ data: { id: AUTO, ...payload }, error: null }) }) }
      },
    }),
  }
  return { client, inserts }
}

/** The automation row as update reads it, and every update written. */
function updateClient(current: Record<string, unknown>) {
  const updates: Record<string, unknown>[] = []
  const client = {
    from: () => ({
      select: () => ({ eq: () => ({ single: async () => ({ data: current, error: null }) }) }),
      update: (payload: Record<string, unknown>) => {
        updates.push(payload)
        return { eq: () => ({ select: () => ({ single: async () => ({ data: { id: AUTO, ...current, ...payload }, error: null }) }) }) }
      },
    }),
  }
  return { client, updates }
}

const adBody = {
  name: 'Slow Green Reel',
  schedule_type: 'daily',
  schedule_time: '09:00:00',
  client_workspace_id: WS,
  instruction: INSTRUCTION,
  output_type: 'ad',
  product_url: PRODUCT,
  confirm_spend: true,
}

const savedAd = {
  output_type: 'ad',
  ad_product_url: PRODUCT,
  ad_template: null,
  ad_style: null,
  ad_duration_sec: null,
  confirmed_run_cents: 450,
  last_result_id: null,
  status: 'active',
}

/** ENG-2377: the insert runs with the service client the workspace check handed back, never the person's. */
function create(client: unknown, input: { body: Record<string, unknown> }) {
  vi.mocked(resolveWorkspaceActor).mockResolvedValueOnce({ ok: true, workspaceId: WS, client } as never)
  return createAutomation({ userId: USER, ...input })
}

function asStaff(staff: boolean) {
  vi.mocked(mcpToolActorForPublisher).mockResolvedValue({ role: staff ? 'staff' : 'b2c' })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, workspaceId: WS } as never)
})

describe('ENG-2158 create saves the mode in selection_criteria', () => {
  it('saves ad_mode reel next to the instruction for a staff owner', async () => {
    asStaff(true)
    const { client, inserts } = createClient()
    const response = await create(client, { body: { ...adBody, ad_mode: 'reel' } })
    expect(response.status).toBe(200)
    expect(inserts).toHaveLength(1)
    expect(inserts[0]?.selection_criteria).toEqual({ instruction: INSTRUCTION, ad_mode: 'reel' })
    expect(inserts[0]).toMatchObject({ output_type: 'ad', confirmed_run_cents: expect.any(Number) })
    expect(mcpToolActorForPublisher).toHaveBeenCalledWith(USER, expect.anything())
    expect(readAutomationOutput(inserts[0] ?? {})).toMatchObject({ mode: 'reel', instruction: INSTRUCTION })
  })

  it('refuses a Reel for a customer owner with make_ad\'s words, before any quote or save', async () => {
    asStaff(false)
    const { client, inserts } = createClient()
    const response = await create(client, { body: { ...adBody, ad_mode: 'reel' } })
    expect(response.status).toBe(403)
    await expect(response.json()).resolves.toEqual({ error: REEL_MODE_STAFF_ONLY, reason: 'reel_staff_only' })
    expect(inserts).toHaveLength(0)
  })

  it('leaves an ad as it was: no ad_mode key and no staff lookup', async () => {
    const { client, inserts } = createClient()
    const response = await create(client, { body: adBody })
    expect(response.status).toBe(200)
    expect(inserts[0]?.selection_criteria).toEqual({ instruction: INSTRUCTION })
    expect(mcpToolActorForPublisher).not.toHaveBeenCalled()
  })

  it('quotes a Reel as a Reel before saving it', async () => {
    asStaff(true)
    const { client, inserts } = createClient()
    const response = await create(client, {
      body: { ...adBody, ad_mode: 'reel', confirm_spend: false },
    })
    await expect(response.json()).resolves.toMatchObject({ needs_confirm: true, line: expect.stringMatching(/^This Reel uses \$/) })
    expect(inserts).toHaveLength(0)
  })
})

describe('ENG-2158 update keeps the instruction and the mode', () => {
  function auth(client: unknown) {
    vi.mocked(authorizeAutomationById).mockResolvedValue({ ok: true, client, ownerUserId: OWNER, workspaceId: WS, via: 'staff' } as never)
  }

  it('switching to a Reel writes ad_mode without dropping the instruction or other keys', async () => {
    asStaff(true)
    const { client, updates } = updateClient({ ...savedAd, selection_criteria: { instruction: INSTRUCTION, evergreen_beat: true } })
    auth(client)
    const response = await updateAutomation({ userId: USER, userClient: client as never, automationId: AUTO, body: { ad_mode: 'reel', confirm_spend: true } })
    expect(response.status).toBe(200)
    expect(updates[0]?.selection_criteria).toEqual({ instruction: INSTRUCTION, evergreen_beat: true, ad_mode: 'reel' })
    // The staff check is on the automation's owner, the person it runs as.
    expect(mcpToolActorForPublisher).toHaveBeenCalledWith(OWNER, expect.anything())
  })

  it('refuses switching to a Reel when the owner is a customer, and writes nothing', async () => {
    asStaff(false)
    const { client, updates } = updateClient({ ...savedAd, selection_criteria: { instruction: INSTRUCTION } })
    auth(client)
    const response = await updateAutomation({ userId: USER, userClient: client as never, automationId: AUTO, body: { ad_mode: 'reel', confirm_spend: true } })
    expect(response.status).toBe(403)
    await expect(response.json()).resolves.toMatchObject({ error: REEL_MODE_STAFF_ONLY })
    expect(updates).toHaveLength(0)
  })

  it('the website edit rewrites the criteria without the mode: the Reel stays a Reel', async () => {
    const { client, updates } = updateClient({ ...savedAd, selection_criteria: { instruction: INSTRUCTION, ad_mode: 'reel' } })
    auth(client)
    const response = await updateAutomation({
      userId: USER,
      userClient: client as never,
      automationId: AUTO,
      body: {
        name: 'Renamed',
        selection_criteria: { instruction: 'New words.' },
        output_type: 'ad',
        product_url: PRODUCT,
        template: null,
        style: null,
        duration_sec: null,
        confirm_spend: true,
      },
    })
    expect(response.status).toBe(200)
    expect(updates[0]?.selection_criteria).toEqual({ instruction: 'New words.', ad_mode: 'reel' })
    expect(updates[0]).not.toHaveProperty('output_type')
    expect(mcpToolActorForPublisher).not.toHaveBeenCalled()
  })

  it('an instruction edit keeps the saved Reel', async () => {
    const { client, updates } = updateClient({ ...savedAd, selection_criteria: { instruction: INSTRUCTION, ad_mode: 'reel' } })
    auth(client)
    await updateAutomation({ userId: USER, userClient: client as never, automationId: AUTO, body: { instruction: 'Sift, pour, whisk.' } })
    expect(updates[0]?.selection_criteria).toEqual({ instruction: 'Sift, pour, whisk.', ad_mode: 'reel' })
  })

  it('switching back to an ad, or to a post, takes ad_mode out and keeps the instruction', async () => {
    for (const body of [{ ad_mode: 'ad', confirm_spend: true }, { output_type: 'post' }]) {
      const { client, updates } = updateClient({ ...savedAd, selection_criteria: { instruction: INSTRUCTION, ad_mode: 'reel' } })
      auth(client)
      const response = await updateAutomation({ userId: USER, userClient: client as never, automationId: AUTO, body })
      expect(response.status).toBe(200)
      expect(updates[0]?.selection_criteria).toEqual({ instruction: INSTRUCTION })
    }
  })

  it('a rename of a plain ad does not touch the criteria', async () => {
    const { client, updates } = updateClient({ ...savedAd, selection_criteria: { instruction: INSTRUCTION } })
    auth(client)
    await updateAutomation({ userId: USER, userClient: client as never, automationId: AUTO, body: { name: 'Renamed' } })
    expect(updates[0]).not.toHaveProperty('selection_criteria')
  })
})

describe('criteriaWithAdMode', () => {
  it('returns the same value when nothing changes, and never invents criteria for an ad', () => {
    const reel = readAutomationOutput({ output_type: 'ad', selection_criteria: { ad_mode: 'reel' } })
    const ad = readAutomationOutput({ output_type: 'ad' })
    const saved = { instruction: 'x', ad_mode: 'reel' }
    expect(criteriaWithAdMode(saved, reel)).toBe(saved)
    expect(criteriaWithAdMode(null, ad)).toBeNull()
    expect(criteriaWithAdMode(null, reel)).toEqual({ ad_mode: 'reel' })
    expect(criteriaWithAdMode(saved, ad)).toEqual({ instruction: 'x' })
  })
})
