import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/automation/authorize-automation', () => ({ authorizeAutomationById: vi.fn() }))
vi.mock('@/lib/workspace/mc-capability-gates', () => ({ assertCanGenerate: vi.fn(async () => null) }))
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: vi.fn(async () => ({})) }))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: vi.fn(async () => ({ ok: true, workspaceId: '22222222-2222-4222-8222-222222222222' })),
  workspaceActorErrorResponse: vi.fn(),
}))

import { authorizeAutomationById } from '@/lib/automation/authorize-automation'
import { createAutomation, setAutomationStatus, updateAutomation } from '@/lib/automation/manage'

const USER = '11111111-1111-4111-8111-111111111111'
const AUTO = '99999999-9999-4999-8999-999999999999'
const WS = '22222222-2222-4222-8222-222222222222'
const PRODUCT = 'https://shop.example/shoe'

function memory(row: Record<string, unknown> | null) {
  const inserts: unknown[] = []
  const updates: unknown[] = []
  const client = {
    from: () => ({
      select: (_cols?: unknown, opts?: { head?: boolean }) => {
        if (opts?.head) return { eq: async () => ({ count: 0, error: null }) }
        return {
          eq: () => ({
            single: async () => ({ data: row, error: row ? null : { message: 'missing' } }),
          }),
        }
      },
      insert: (payload: unknown) => {
        inserts.push(payload)
        return {
          select: () => ({
            single: async () => ({
              data: { id: AUTO, client_workspace_id: WS, ...(payload as object) },
              error: null,
            }),
          }),
        }
      },
      update: (payload: unknown) => {
        updates.push(payload)
        return {
          eq: () => ({
            select: () => ({
              single: async () => ({
                data: { id: AUTO, client_workspace_id: WS, ...(row ?? {}), ...(payload as object) },
                error: null,
              }),
            }),
          }),
        }
      },
    }),
  }
  return { client, inserts, updates }
}

const postBody = {
  name: 'Daily note',
  instruction: 'Write a daily note.',
  schedule_type: 'daily',
  schedule_time: '09:00:00',
  client_workspace_id: WS,
}

const adBody = {
  ...postBody,
  output_type: 'ad',
  product_url: PRODUCT,
}

beforeEach(() => {
  vi.clearAllMocks()
})

function authorize(client: unknown) {
  vi.mocked(authorizeAutomationById).mockResolvedValue({
    ok: true,
    client,
    ownerUserId: USER,
    workspaceId: WS,
    via: 'staff',
  } as never)
}

describe('ad quote gate', () => {
  it('saves a post with no quote and no confirmed cents', async () => {
    const { client, inserts } = memory(null)
    const response = await createAutomation({ userId: USER, userClient: client as never, body: postBody })
    expect(response.status).toBe(200)
    expect(inserts).toHaveLength(1)
    expect(inserts[0]).toMatchObject({ output_type: 'post', confirmed_run_cents: null, ad_product_url: null })
  })

  it('returns the price and saves nothing until the ad create is confirmed', async () => {
    const { client, inserts } = memory(null)
    const held = await createAutomation({ userId: USER, userClient: client as never, body: adBody })
    expect(held.status).toBe(200)
    const heldBody = await held.json()
    expect(heldBody.needs_confirm).toBe(true)
    expect(heldBody.line).toMatch(/^This ad uses \$[\d.]+ each run\. Say yes to continue\.$/)
    expect(inserts).toHaveLength(0)

    const saved = await createAutomation({
      userId: USER,
      userClient: client as never,
      body: { ...adBody, confirm_spend: true },
    })
    expect(saved.status).toBe(200)
    expect(inserts).toHaveLength(1)
    expect(inserts[0]).toMatchObject({
      output_type: 'ad',
      ad_product_url: PRODUCT,
      confirmed_run_cents: heldBody.usage_cents,
    })
  })

  it('quotes an ad input change and skips a name-only edit', async () => {
    const saved = {
      selection_criteria: { instruction: 'Write a daily note.' },
      output_type: 'ad',
      ad_product_url: PRODUCT,
      ad_template: null,
      ad_style: null,
      ad_duration_sec: null,
      confirmed_run_cents: 450,
      status: 'paused',
    }
    const { client, updates } = memory(saved)
    authorize(client)

    const nameOnly = await updateAutomation({
      userId: USER,
      userClient: client as never,
      automationId: AUTO,
      workspaceId: WS,
      body: { name: 'Morning ad' },
    })
    expect(nameOnly.status).toBe(200)
    expect(updates).toHaveLength(1)
    expect(updates[0]).not.toHaveProperty('confirmed_run_cents')

    const held = await updateAutomation({
      userId: USER,
      userClient: client as never,
      automationId: AUTO,
      workspaceId: WS,
      body: { product_url: 'https://shop.example/boot' },
    })
    expect(held.status).toBe(200)
    await expect(held.json()).resolves.toMatchObject({ needs_confirm: true })
    expect(updates).toHaveLength(1)

    const savedChange = await updateAutomation({
      userId: USER,
      userClient: client as never,
      automationId: AUTO,
      workspaceId: WS,
      body: { product_url: 'https://shop.example/boot', confirm_spend: true },
    })
    expect(savedChange.status).toBe(200)
    expect(updates[1]).toMatchObject({
      ad_product_url: 'https://shop.example/boot',
      confirmed_run_cents: expect.any(Number),
    })
  })

  it('quotes before an ad is turned on and does not quote a pause', async () => {
    const paused = {
      status: 'paused',
      selection_criteria: {},
      format_spec_id: null,
      lens_id: null,
      lenses: null,
      client_workspaces: { archived_at: null },
      output_type: 'ad',
      ad_product_url: PRODUCT,
      ad_template: null,
      ad_style: null,
      ad_duration_sec: 15,
      confirmed_run_cents: null,
    }
    const { client, updates } = memory(paused)
    authorize(client)

    const held = await setAutomationStatus({
      userId: USER,
      automationId: AUTO,
      workspaceId: WS,
      status: 'active',
    })
    expect(held.status).toBe(200)
    const heldBody = await held.json()
    expect(heldBody.needs_confirm).toBe(true)
    expect(heldBody.line).toMatch(/Say yes to continue/)
    expect(updates).toHaveLength(0)

    const on = await setAutomationStatus({
      userId: USER,
      automationId: AUTO,
      workspaceId: WS,
      status: 'active',
      confirmSpend: true,
    })
    expect(on.status).toBe(200)
    expect(updates[0]).toMatchObject({
      status: 'active',
      confirmed_run_cents: heldBody.usage_cents,
    })

    const active = { ...paused, status: 'active', confirmed_run_cents: heldBody.usage_cents }
    const pausing = memory(active)
    authorize(pausing.client)
    const off = await setAutomationStatus({
      userId: USER,
      automationId: AUTO,
      workspaceId: WS,
      status: 'paused',
    })
    expect(off.status).toBe(200)
    expect(pausing.updates[0]).toMatchObject({ status: 'paused' })
    expect(pausing.updates[0]).not.toHaveProperty('confirmed_run_cents')
  })
})
