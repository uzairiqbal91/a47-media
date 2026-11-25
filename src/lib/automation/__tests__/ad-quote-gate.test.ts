import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/automation/authorize-automation', () => ({ authorizeAutomationById: vi.fn() }))
vi.mock('@/lib/workspace/mc-capability-gates', () => ({ assertCanGenerate: vi.fn(async () => null) }))
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: vi.fn(async () => ({})) }))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: vi.fn(async () => ({ ok: true, workspaceId: '22222222-2222-4222-8222-222222222222' })),
  workspaceActorErrorResponse: vi.fn(),
}))

import { authorizeAutomationById } from '@/lib/automation/authorize-automation'
import { createAutomation, prepareAutomationRun, setAutomationStatus, updateAutomation } from '@/lib/automation/manage'
import { createServiceClient } from '@/lib/supabase/server'
import { assertCanGenerate } from '@/lib/workspace/mc-capability-gates'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'

const USER = '11111111-1111-4111-8111-111111111111'
const AUTO = '99999999-9999-4999-8999-999999999999'
const WS = '22222222-2222-4222-8222-222222222222'
const PRODUCT = 'https://shop.example/shoe'

function websiteReader(url: string | null) {
  const query = {
    select: () => query,
    eq: () => query,
    maybeSingle: async () => ({ data: { website_url: url }, error: null }),
  }
  return { from: () => query }
}

function memory(row: Record<string, unknown> | null, website: string | null = null) {
  const inserts: unknown[] = []
  const updates: unknown[] = []
  const client = {
    from: (table: string) => {
      if (table === 'client_workspaces') return websiteReader(website).from()
      return {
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
    }
    },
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

/** ENG-2377: the insert runs with the service client the workspace check handed back, never the person's. */
function create(client: unknown, input: { body: Record<string, unknown> }) {
  vi.mocked(resolveWorkspaceActor).mockResolvedValueOnce({ ok: true, workspaceId: WS, client } as never)
  return createAutomation({ userId: USER, ...input })
}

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
    const response = await create(client, { body: postBody })
    expect(response.status).toBe(200)
    expect(inserts).toHaveLength(1)
    expect(inserts[0]).toMatchObject({ output_type: 'post', confirmed_run_cents: null, ad_product_url: null })
  })

  it('returns the price and saves nothing until the ad create is confirmed', async () => {
    const { client, inserts } = memory(null)
    const held = await create(client, { body: adBody })
    expect(held.status).toBe(200)
    const heldBody = await held.json()
    expect(heldBody.needs_confirm).toBe(true)
    expect(heldBody.line).toMatch(/^This ad uses \$[\d.]+ each run\. Say yes to continue\.$/)
    expect(inserts).toHaveLength(0)

    const saved = await create(client, {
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

  it('quotes an ad with no product link from the brand website and saves nothing', async () => {
    const website = 'https://brand.example/page'
    vi.mocked(createServiceClient).mockResolvedValue(websiteReader(website) as never)
    const { client, inserts } = memory(null, website)
    const held = await create(client, {
      body: { ...adBody, product_url: '' },
    })
    expect(held.status).toBe(200)
    const body = await held.json()
    expect(body.needs_confirm).toBe(true)
    expect(body.product_url).toBe(website)
    expect(body.line).toContain(website)
    expect(inserts).toHaveLength(0)
    vi.mocked(createServiceClient).mockResolvedValue({} as never)
  })

  it('refuses an ad when the brand has neither a product link nor a website, before any save', async () => {
    vi.mocked(createServiceClient).mockResolvedValue(websiteReader(null) as never)
    const { client, inserts } = memory(null, null)
    const refused = await create(client, {
      body: { ...postBody, output_type: 'ad' },
    })
    expect(refused.status).toBe(400)
    await expect(refused.json()).resolves.toEqual({ error: 'A product link is required.' })
    expect(inserts).toHaveLength(0)
    vi.mocked(createServiceClient).mockResolvedValue({} as never)
  })

  it('quotes Run now from the brand website and refuses when both links are empty', async () => {
    const website = 'https://brand.example/page'
    const row = {
      name: 'Morning ad',
      selection_criteria: {},
      output_type: 'ad',
      ad_product_url: null,
      ad_template: null,
      ad_style: null,
      ad_duration_sec: null,
      confirmed_run_cents: 450,
    }
    const withSite = memory(row, website)
    authorize(withSite.client)
    const quoted = await prepareAutomationRun({ userId: USER, automationId: AUTO, workspaceId: WS })
    expect(quoted.ok).toBe(false)
    if (quoted.ok) return
    expect(quoted.response.status).toBe(200)
    const quotedBody = await quoted.response.json()
    expect(quotedBody.needs_confirm).toBe(true)
    expect(quotedBody.product_url).toBe(website)
    expect(quotedBody.line).toContain(website)

    const bare = memory(row, null)
    authorize(bare.client)
    const refused = await prepareAutomationRun({ userId: USER, automationId: AUTO, workspaceId: WS })
    expect(refused.ok).toBe(false)
    if (refused.ok) return
    expect(refused.response.status).toBe(400)
    await expect(refused.response.json()).resolves.toEqual({
      error: 'This automation has no product link. Edit it before running.',
    })
  })

  it('quotes turning an ad on from the brand website', async () => {
    const website = 'https://brand.example/page'
    const paused = {
      status: 'paused',
      selection_criteria: {},
      format_spec_id: null,
      lens_id: null,
      lenses: null,
      client_workspaces: { archived_at: null },
      output_type: 'ad',
      ad_product_url: '',
      ad_template: null,
      ad_style: null,
      ad_duration_sec: null,
      confirmed_run_cents: null,
    }
    const { client, updates } = memory(paused, website)
    authorize(client)
    const held = await setAutomationStatus({
      userId: USER,
      automationId: AUTO,
      workspaceId: WS,
      status: 'active',
    })
    expect(held.status).toBe(200)
    const body = await held.json()
    expect(body.product_url).toBe(website)
    expect(body.line).toContain(website)
    expect(updates).toHaveLength(0)
  })
})

describe('ENG-2377 create keeps every check in front of the server-side insert', () => {
  const refusedBy = (status: number) => new Response('{}', { status }) as never

  it.each([
    ['the workspace', async () => { vi.mocked(resolveWorkspaceActor).mockResolvedValueOnce({ ok: false, reason: 'not_authorized' } as never) }],
    ['the generate check', async (client: unknown) => {
      vi.mocked(resolveWorkspaceActor).mockResolvedValueOnce({ ok: true, workspaceId: WS, client } as never)
      vi.mocked(assertCanGenerate).mockResolvedValueOnce(refusedBy(403))
    }],
    ['the generate check it could not read', async (client: unknown) => {
      vi.mocked(resolveWorkspaceActor).mockResolvedValueOnce({ ok: true, workspaceId: WS, client } as never)
      vi.mocked(assertCanGenerate).mockResolvedValueOnce(refusedBy(503))
    }],
  ])('inserts nothing when %s refuses', async (_name, arrange) => {
    const { client, inserts } = memory(null)
    vi.mocked(workspaceActorErrorResponse).mockReturnValueOnce(refusedBy(403))
    await arrange(client)
    const response = await createAutomation({ userId: USER, body: postBody })
    expect(response.status).toBeGreaterThanOrEqual(400)
    expect(inserts).toHaveLength(0)
  })

  it.each([
    ['the workspace already has 10, whoever made them', { count: 10, error: null }, 400],
    ['the count could not be read', { count: null, error: { message: 'down' } }, 503],
  ])('inserts nothing when %s', async (_name, counted, status) => {
    const inserts: unknown[] = []
    const eq = vi.fn(async () => counted)
    const client = { from: () => ({ select: () => ({ eq }), insert: (row: unknown) => { inserts.push(row); throw new Error('must not insert') } }) }
    const response = await create(client, { body: { ...adBody, confirm_spend: true } })
    expect(response.status).toBe(status)
    expect(eq).toHaveBeenCalledWith('client_workspace_id', WS)
    expect(inserts).toEqual([])
  })

  it('writes the caller as the owner, never an id from the body', async () => {
    const { client, inserts } = memory(null)
    await create(client, { body: { ...postBody, publisher_id: 'someone-else', run_count: 99, confirmed_run_cents: 1 } })
    expect(inserts[0]).toMatchObject({ publisher_id: USER, client_workspace_id: WS, confirmed_run_cents: null })
    expect(inserts[0]).not.toHaveProperty('run_count')
  })
})
