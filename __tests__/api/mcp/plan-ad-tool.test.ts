/**
 * @vitest-environment node
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { POST } from '@/app/api/mcp/route'
import { planAd } from '@/lib/ads/plan-ad'
import { NO_PRODUCT_PHOTO } from '@/lib/mcp/brand-product-photo'
import { PLAN_AD_ENHANCE_QUOTE_CENTS } from '@/lib/mcp/plan-ad-enhance'
import { loadPlanAdBrandMusic } from '@/lib/mcp/plan-ad-music'
import { REEL_MODE_STAFF_ONLY } from '@/lib/mcp/reel-mode'
import { createServiceClient } from '@/lib/supabase/server'
import { PUBLISHER_ID, makeChain } from '../v1/test-helpers'

vi.mock('@/lib/supabase/server', () => ({ createServiceClient: vi.fn() }))
vi.mock('@/lib/mcp/plan-ad-music', () => ({ loadPlanAdBrandMusic: vi.fn(async () => undefined) }))
vi.mock('@/lib/ai/openrouter', async (original) => ({
  ...(await original<typeof import('@/lib/ai/openrouter')>()),
  callOpenRouter: vi.fn(async () => { throw new Error('no model call expected') }),
}))

const RAW_KEY = 'personal-key-personal-key-personal'
const rpcCalls: string[] = []

function installClient(scopes: string[] = ['media:read', 'media:write'], options: { staff?: boolean } = {}) {
  vi.mocked(createServiceClient).mockImplementation(async () => ({
    from: (name: string) => {
      if (name === 'publishers' && options.staff) return makeChain({ data: { is_staff: true }, error: null })
      if (name === 'api_keys') return makeChain({ data: { publisher_id: PUBLISHER_ID, scopes, revoked_at: null }, error: null })
      if (name === 'external_workspace_allowlist_block') return makeChain({ data: null, error: null })
      if (name === 'plan_ad_enhance_quotes') return makeChain({ data: null, error: null })
      throw new Error(`unexpected table ${name}`)
    },
    rpc: async (name: string) => {
      rpcCalls.push(name)
      if (name === 'is_staff') return { data: false, error: null }
      if (name === 'get_allowlisted_workspaces') return { data: [], error: null }
      return { data: null, error: null }
    },
    auth: { admin: { getUserById: async () => ({ data: { user: { id: PUBLISHER_ID, email: 'person@gmail.com', email_confirmed_at: '2026-01-01T00:00:00Z' } }, error: null }) } },
  }) as never)
}

function callPlanAd(args: Record<string, unknown>) {
  return POST(new Request('http://localhost:3000/api/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${RAW_KEY}`, host: 'localhost:3000' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'plan_ad', arguments: args } }),
  }))
}

async function toolResult(res: Response) {
  const raw = await res.text()
  const line = raw.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).at(-1) ?? raw
  const payload = JSON.parse(line) as { result?: { isError?: boolean; content?: { text?: string }[] } }
  return { isError: payload.result?.isError === true, text: payload.result?.content?.[0]?.text ?? '' }
}

const BRIEF = { template: 'unboxing', product: 'Glow Serum', goal: 'sales' as const }
const CHARGE_RPCS = ['deduct_credits', 'refund_credits', 'refund_usage_difference']

describe('MCP plan_ad enhance charge', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    rpcCalls.length = 0
  })

  it('enhance: false returns the plain plan, unchanged, with no quote and no charge', async () => {
    installClient()
    const result = await toolResult(await callPlanAd({ ...BRIEF, enhance: false }))
    const plan = planAd(BRIEF)
    expect(plan.ok).toBe(true)
    expect(result.isError).toBe(false)
    expect(JSON.parse(result.text)).toEqual(plan.ok && { ...plan.plan, notes: [...plan.plan.notes, NO_PRODUCT_PHOTO] })
    expect(result.text).not.toContain('enhanced')
    expect(rpcCalls.filter((name) => CHARGE_RPCS.includes(name))).toEqual([])
  })

  it('by default returns the plan plus the enhance quote, and charges nothing', async () => {
    installClient()
    const result = await toolResult(await callPlanAd(BRIEF))
    const body = JSON.parse(result.text)
    const plan = planAd(BRIEF)
    expect(body.prompt).toBe(plan.ok && plan.plan.prompt)
    expect(body.enhanced).toMatchObject({ prompt: body.prompt, source: 'plan', usage: { quotedCents: PLAN_AD_ENHANCE_QUOTE_CENTS, chargedCents: 0 } })
    expect(body.enhanced.usage.note).toContain(`confirmedUsageCents: ${PLAN_AD_ENHANCE_QUOTE_CENTS}`)
    expect(rpcCalls.filter((name) => CHARGE_RPCS.includes(name))).toEqual([])
  })

  it('refuses a wrong confirmedUsageCents with no charge', async () => {
    installClient()
    const result = await toolResult(await callPlanAd({ ...BRIEF, confirmedUsageCents: PLAN_AD_ENHANCE_QUOTE_CENTS + 1 }))
    expect(result.isError).toBe(true)
    expect(result.text).toContain('does not match the quote')
    expect(rpcCalls.filter((name) => CHARGE_RPCS.includes(name))).toEqual([])
  })

  it('a read-only key gets the quote but must step up to confirm it', async () => {
    installClient(['media:read'])
    const quote = await toolResult(await callPlanAd(BRIEF))
    expect(JSON.parse(quote.text).enhanced.usage.chargedCents).toBe(0)
    const confirm = await callPlanAd({ ...BRIEF, confirmedUsageCents: PLAN_AD_ENHANCE_QUOTE_CENTS })
    expect(confirm.status).toBe(403)
    expect(rpcCalls.filter((name) => CHARGE_RPCS.includes(name))).toEqual([])
  })
})

describe('MCP plan_ad Reel mode is staff only (ENG-2037)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    rpcCalls.length = 0
  })

  it('refuses a customer asking for a Reel, before any plan, quote or charge', async () => {
    installClient()
    const result = await toolResult(await callPlanAd({ ...BRIEF, mode: 'reel' }))
    expect(result).toEqual({ isError: true, text: REEL_MODE_STAFF_ONLY })
    expect(rpcCalls.filter((name) => CHARGE_RPCS.includes(name))).toEqual([])
  })

  it('gives staff the Reel plan', async () => {
    installClient(undefined, { staff: true })
    const result = await toolResult(await callPlanAd({ ...BRIEF, mode: 'reel', enhance: false }))
    expect(result.isError).toBe(false)
    const plan = planAd({ ...BRIEF, mode: 'reel' })
    expect(JSON.parse(result.text)).toEqual(plan.ok && { ...plan.plan, notes: [...plan.plan.notes, NO_PRODUCT_PHOTO] })
    expect(JSON.parse(result.text)).toMatchObject({ mode: 'reel', durationSec: 15 })
  })

  it('still plans an ad for a customer', async () => {
    installClient()
    const result = await toolResult(await callPlanAd({ ...BRIEF, enhance: false }))
    expect(result.isError).toBe(false)
    expect(JSON.parse(result.text)).not.toHaveProperty('mode')
  })
})

describe('MCP plan_ad brand music (ENG-2227)', () => {
  const WORKSPACE = '11111111-1111-4111-8111-111111111111'
  const SAVED = { line: 'driving folk stomp with bright banjo, about 110 bpm', source: 'brand' as const }

  beforeEach(() => {
    vi.clearAllMocks()
    rpcCalls.length = 0
    vi.mocked(loadPlanAdBrandMusic).mockResolvedValue(SAVED)
  })

  it('a brief music with nothing left once cleaned still uses the brand’s music', async () => {
    installClient()
    const result = await toolResult(await callPlanAd({ ...BRIEF, enhance: false, workspaceId: WORKSPACE, music: '@@ ""' }))
    expect(result.isError).toBe(false)
    expect(JSON.parse(result.text).music).toEqual(SAVED)
    expect(loadPlanAdBrandMusic).toHaveBeenCalledWith(expect.anything(), PUBLISHER_ID, WORKSPACE)
  })

  it('a real brief music wins and the brand is not read', async () => {
    installClient()
    const result = await toolResult(await callPlanAd({ ...BRIEF, enhance: false, workspaceId: WORKSPACE, music: 'soft brushed drum' }))
    expect(JSON.parse(result.text).music).toEqual({ line: 'soft brushed drum', source: 'brief' })
    expect(loadPlanAdBrandMusic).not.toHaveBeenCalled()
  })
})
