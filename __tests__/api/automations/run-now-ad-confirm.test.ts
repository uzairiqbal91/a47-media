/**
 * A manual ad run asks for a fresh yes every time. A stored price that still matches
 * is not that yes, and nothing is claimed until it arrives.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: (cb: () => Promise<void>) => { void cb() },
}))
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(), createServiceClient: vi.fn(async () => ({})) }))
vi.mock('@/lib/automation/authorize-automation', () => ({ authorizeAutomationById: vi.fn() }))
vi.mock('@/lib/workspace/mc-capability-gates', () => ({ assertCanGenerate: vi.fn(async () => null) }))
vi.mock('@/lib/mcp/make-ad', () => ({ makeAd: vi.fn() }))

import { makeAd } from '@/lib/mcp/make-ad'
import { createClient } from '@/lib/supabase/server'
import { authorizeAutomationById } from '@/lib/automation/authorize-automation'
import { POST } from '@/app/api/automations/[id]/run/route'

const USER = '11111111-1111-4111-8111-111111111111'
const AUTOMATION = '99999999-9999-4999-8999-999999999999'

function service() {
  const updates: unknown[] = []
  const from = () => {
    const b: Record<string, unknown> = {}
    Object.assign(b, {
      select: () => b,
      update: (payload: unknown) => { updates.push(payload); return b },
      eq: () => b,
      is: () => b,
      single: async () => ({
        data: {
          name: 'Morning ad',
          selection_criteria: {},
          output_type: 'ad',
          ad_product_url: 'https://shop.example/shoe',
          ad_template: null,
          ad_style: null,
          ad_duration_sec: 15,
          confirmed_run_cents: 858,
        },
        error: null,
      }),
    })
    return b
  }
  return { client: { from } as never, updates }
}

const send = (body?: unknown) => POST(
  new NextRequest(`http://localhost/api/automations/${AUTOMATION}/run`, {
    method: 'POST',
    ...(body ? { body: JSON.stringify(body) } : {}),
  }),
  { params: Promise.resolve({ id: AUTOMATION }) },
)

beforeEach(() => {
  vi.clearAllMocks()
  const svc = service()
  vi.mocked(createClient).mockResolvedValue({ auth: { getUser: async () => ({ data: { user: { id: USER } } }) } } as never)
  vi.mocked(authorizeAutomationById).mockResolvedValue({
    ok: true,
    client: svc.client,
    ownerUserId: USER,
    workspaceId: 'ws',
  } as never)
  return svc
})

describe('Run now on an ad', () => {
  it('returns the price and starts nothing until confirm_spend is true', async () => {
    const svc = service()
    vi.mocked(authorizeAutomationById).mockResolvedValue({
      ok: true,
      client: svc.client,
      ownerUserId: USER,
      workspaceId: 'ws',
    } as never)
    const held = await send()
    expect(held.status).toBe(200)
    const body = await held.json()
    expect(body.needs_confirm).toBe(true)
    expect(body.line).toMatch(/This ad uses \$/)
    expect(body.line).toMatch(/Say yes to continue/)
    expect(svc.updates).toHaveLength(0)
    expect(makeAd).not.toHaveBeenCalled()
  })
})
