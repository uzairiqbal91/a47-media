/**
 * POST /api/checkout/session — ENG-1143 plans and extra usage (and ENG-28 host-derived return URLs,
 * ENG-725 sandboxed previews).
 *
 * Plans: monthly subscription, one per person. Extra usage: one-off payment, subscribers only.
 * Promo codes are typed on Stripe's own page (allow_promotion_codes); the route takes none.
 * The old credit packs are gone.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
  createServiceClient: vi.fn(),
}))
vi.mock('@/lib/stripe', () => ({ getStripe: vi.fn() }))
vi.mock('@/lib/workspace/mc-capability-gates', () => ({ forbidExternalUser: vi.fn(async () => null) }))
vi.mock('@/lib/billing/stripe-catalog', () => ({
  priceIdFor: vi.fn(async (_stripe: unknown, key: string) => `price_${key}`),
  ensureWallOfferCoupon: vi.fn(async () => 'a47_wall_editor_half_first_month'),
}))

import { createClient, createServiceClient } from '@/lib/supabase/server'
import { getStripe } from '@/lib/stripe'
import { POST } from '@/app/api/checkout/session/route'

const getUser = vi.fn()
const createCheckoutSession = vi.fn()
const listPromotionCodes = vi.fn()
const createCustomer = vi.fn()
const listSubscriptions = vi.fn()
const listSessions = vi.fn()
const expireSession = vi.fn()
const state = {
  billing: null as Record<string, unknown> | null,
  allowance: null as Record<string, unknown> | null,
  wallOffer: null as Record<string, unknown> | null,
  summary: { plan: 'free', weekly_limit_cents: 100, used_cents: 0, resets_at: null, extra_cents: 0, is_staff: false } as Record<string, unknown>,
}

/** Chainable PostgREST stand-in: every filter returns itself; maybeSingle/await resolve the row. */
function table(name: string) {
  const result = () => ({
    data: name === 'billing_subscriptions' ? state.billing : name === 'usage_allowances' ? state.allowance : name === 'wall_offers' ? state.wallOffer : null,
    error: null,
  })
  const builder: Record<string, unknown> = {}
  for (const method of ['select', 'eq', 'is', 'update', 'upsert']) builder[method] = vi.fn(() => builder)
  builder.maybeSingle = vi.fn(async () => result())
  builder.then = (resolve: (v: unknown) => unknown) => resolve({ data: null, error: null })
  return builder
}

function mockHappyPath() {
  vi.mocked(createClient).mockResolvedValue({ auth: { getUser } } as never)
  getUser.mockResolvedValue({ data: { user: { id: 'user-1', email: 'u@example.com' } } })
  vi.mocked(createServiceClient).mockResolvedValue({
    from: vi.fn((name: string) => table(name)),
    rpc: vi.fn(async (fn: string) => (fn === 'usage_summary' ? { data: [state.summary], error: null } : { data: null, error: null })),
  } as never)
  vi.mocked(getStripe).mockReturnValue({
    checkout: { sessions: { create: createCheckoutSession, list: listSessions, expire: expireSession } },
    promotionCodes: { list: listPromotionCodes },
    customers: { create: createCustomer },
    subscriptions: { list: listSubscriptions },
  } as never)
  createCheckoutSession.mockResolvedValue({ url: 'https://checkout.stripe.com/session' })
  createCustomer.mockResolvedValue({ id: 'cus_new' })
  listSubscriptions.mockResolvedValue({ data: [] })
  listSessions.mockResolvedValue({ data: [] })
  expireSession.mockResolvedValue({})
}

function checkoutRequest(body: unknown = { kind: 'plan', plan: 'editor' }, headers: Record<string, string> = {}): Request {
  return new Request('http://localhost/api/checkout/session', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}

function promo(coupon: Record<string, unknown>) {
  return { data: [{ id: 'promo_1', promotion: { type: 'coupon', coupon: { valid: true, percent_off: null, amount_off: null, currency: null, applies_to: null, ...coupon } } }] }
}

const sessionArgs = () => createCheckoutSession.mock.calls[0][0] as Record<string, unknown>

beforeEach(() => {
  vi.clearAllMocks()
  state.billing = null
  state.summary = { plan: 'free', weekly_limit_cents: 100, used_cents: 0, resets_at: null, extra_cents: 0, is_staff: false }
  mockHappyPath()
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('POST /api/checkout/session — return URL host (ENG-28)', () => {
  it('uses x-forwarded-host + x-forwarded-proto verbatim', async () => {
    const res = await POST(checkoutRequest(undefined, { 'x-forwarded-host': 'a47media.com', 'x-forwarded-proto': 'https' }))
    expect(res.status).toBe(200)
    expect(sessionArgs().success_url).toBe('https://a47media.com/dashboard/settings?tab=billing&success=plan&plan=editor&session_id={CHECKOUT_SESSION_ID}')
  })

  it('defaults proto to http for localhost and falls back through the env chain', async () => {
    await POST(checkoutRequest(undefined, { host: 'localhost:3000' }))
    expect(sessionArgs().success_url).toContain('http://localhost:3000/')
    createCheckoutSession.mockClear()
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://a47media.com')
    await POST(checkoutRequest())
    expect(sessionArgs().success_url).toContain('https://a47media.com/')
  })
})

describe('POST /api/checkout/session — plans', () => {
  it('opens a monthly subscription for the chosen plan on the person’s Stripe customer, with Stripe’s promo box', async () => {
    state.billing = { stripe_customer_id: 'cus_existing', plan_state: 'ended' }
    const res = await POST(checkoutRequest({ kind: 'plan', plan: 'editor' }))
    expect(res.status).toBe(200)
    expect(sessionArgs()).toMatchObject({
      mode: 'subscription',
      customer: 'cus_existing',
      line_items: [{ price: 'price_a47_plan_editor_monthly', quantity: 1 }],
      metadata: { kind: 'plan', plan: 'editor', publisher_id: 'user-1' },
      allow_promotion_codes: true,
    })
    expect(createCustomer).not.toHaveBeenCalled()
  })

  it('refuses Creator, which is no longer sold (ENG-2258)', async () => {
    const res = await POST(checkoutRequest({ kind: 'plan', plan: 'creator' }))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/no longer offered/)
    expect(createCustomer).not.toHaveBeenCalled()
  })

  it('creates the Stripe customer once, keyed on the person', async () => {
    await POST(checkoutRequest({ kind: 'plan', plan: 'editor' }))
    expect(createCustomer).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: { publisher_id: 'user-1' } }),
      { idempotencyKey: 'a47-customer-user-1' },
    )
  })

  it('refuses a plan while Stripe holds any live A47 subscription, even one still waiting for payment', async () => {
    state.billing = { stripe_customer_id: 'cus_1', plan_state: 'none' }
    for (const status of ['incomplete', 'past_due', 'trialing', 'unpaid']) {
      listSubscriptions.mockResolvedValue({ data: [{ id: 'sub_x', status, created: 1, items: { data: [{ price: { metadata: { a47_plan: 'creator' } } }] } }] })
      const res = await POST(checkoutRequest({ kind: 'plan', plan: 'editor' }))
      expect(res.status).toBe(409)
    }
    expect(listSubscriptions).toHaveBeenCalledWith({ customer: 'cus_1', status: 'all', limit: 100 })
    expect(createCheckoutSession).not.toHaveBeenCalled()
  })

  it('ignores ended subscriptions and non-A47 prices when checking for a live plan', async () => {
    state.billing = { stripe_customer_id: 'cus_1', plan_state: 'ended' }
    listSubscriptions.mockResolvedValue({ data: [
      { id: 'sub_old', status: 'canceled', created: 1, items: { data: [{ price: { metadata: { a47_plan: 'creator' } } }] } },
      { id: 'sub_other', status: 'active', created: 2, items: { data: [{ price: { id: 'price_other', metadata: {}, product: 'prod_other' } }] } },
    ] })
    const res = await POST(checkoutRequest({ kind: 'plan', plan: 'editor' }))
    expect(res.status).toBe(200)
  })

  it('gives two tabs in the same minute the same session (idempotency key) and expires the person’s other plan sessions', async () => {
    state.billing = { stripe_customer_id: 'cus_1', plan_state: 'none' }
    createCheckoutSession.mockResolvedValue({ id: 'cs_new', url: 'https://checkout.stripe.com/session' })
    listSessions.mockResolvedValue({ data: [{ id: 'cs_tab1', mode: 'subscription' }, { id: 'cs_new', mode: 'subscription' }, { id: 'cs_extra', mode: 'payment' }] })
    const res = await POST(checkoutRequest({ kind: 'plan', plan: 'editor' }))
    expect(res.status).toBe(200)
    await POST(checkoutRequest({ kind: 'plan', plan: 'editor' }))
    const [first, second] = createCheckoutSession.mock.calls
    expect(first[1]).toEqual({ idempotencyKey: expect.stringMatching(/^a47-plan-checkout-user-1-editor-\d+$/) })
    // Same key AND identical parameters (Stripe refuses a reused key with different ones).
    if (first[1].idempotencyKey === second[1].idempotencyKey) expect(second[0]).toEqual(first[0])
    expect(expireSession).toHaveBeenCalledWith('cs_tab1')
    expect(expireSession).not.toHaveBeenCalledWith('cs_new')
    expect(expireSession).not.toHaveBeenCalledWith('cs_extra')
    expect(sessionArgs().expires_at).toBeGreaterThan(Math.floor(Date.now() / 1000) + 29 * 60)
  })

  it('refuses a second plan: switching goes through Manage plan', async () => {
    state.billing = { stripe_customer_id: 'cus_1', plan_state: 'active' }
    const res = await POST(checkoutRequest({ kind: 'plan', plan: 'producer' }))
    expect(res.status).toBe(409)
    expect(createCheckoutSession).not.toHaveBeenCalled()
  })

  it('ignores a promo code sent by an old page: no lookup, no discount, Stripe asks for it', async () => {
    const res = await POST(checkoutRequest({ kind: 'plan', plan: 'publisher', promoCode: 'ANY' }))
    expect(res.status).toBe(200)
    expect(listPromotionCodes).not.toHaveBeenCalled()
    expect(sessionArgs()).not.toHaveProperty('discounts')
    expect(sessionArgs()).toMatchObject({ allow_promotion_codes: true })
  })

  it('sells Publisher without a code', async () => {
    const res = await POST(checkoutRequest({ kind: 'plan', plan: 'publisher' }))
    expect(res.status).toBe(200)
    expect(sessionArgs()).not.toHaveProperty('discounts')
  })

  it('refuses an unknown plan', async () => {
    const res = await POST(checkoutRequest({ kind: 'plan', plan: 'enterprise' }))
    expect(res.status).toBe(400)
  })
})

describe('POST /api/checkout/session — extra usage', () => {
  it('is for subscribers only: free and none cannot buy', async () => {
    for (const plan of ['free', 'none']) {
      state.summary = { ...state.summary, plan }
      const res = await POST(checkoutRequest({ kind: 'extra_usage', amountUsd: 20 }))
      expect(res.status).toBe(403)
    }
    expect(createCheckoutSession).not.toHaveBeenCalled()
  })

  it('sells a subscriber $50 of extra usage as a one-off payment', async () => {
    state.summary = { ...state.summary, plan: 'creator' }
    state.billing = { stripe_customer_id: 'cus_1', plan_state: 'active' }
    const res = await POST(checkoutRequest({ kind: 'extra_usage', amountUsd: 50 }))
    expect(res.status).toBe(200)
    expect(sessionArgs()).toMatchObject({
      mode: 'payment',
      line_items: [{ price: 'price_a47_extra_usage_50', quantity: 1 }],
      metadata: { kind: 'extra_usage', extra_usage_cents: '5000' },
      allow_promotion_codes: true,
    })
  })

  it('refuses amounts other than $20 / $50 / $100 / $500', async () => {
    state.summary = { ...state.summary, plan: 'creator' }
    const res = await POST(checkoutRequest({ kind: 'extra_usage', amountUsd: 25 }))
    expect(res.status).toBe(400)
  })

  it('refuses a purchase that would pass the $100,000 extra-usage ceiling', async () => {
    state.summary = { ...state.summary, plan: 'creator', extra_cents: 9_998_500 }
    const res = await POST(checkoutRequest({ kind: 'extra_usage', amountUsd: 20 }))
    expect(res.status).toBe(400)
    expect(createCheckoutSession).not.toHaveBeenCalled()
  })
})

describe('POST /api/checkout/session — old packs and sandboxes', () => {
  it('no longer sells credit packs', async () => {
    const res = await POST(checkoutRequest({ tierName: 'Starter' }))
    expect(res.status).toBe(410)
    expect(createCheckoutSession).not.toHaveBeenCalled()
  })

  it('returns 503 before any Stripe call when a sandbox has no Stripe test key', async () => {
    vi.stubEnv('PREVIEW_FORCE_VENDOR_MOCK', 'true')
    vi.stubEnv('VERCEL_ENV', 'preview')
    vi.stubEnv('VERCEL_GIT_COMMIT_REF', 'cursor/eng-725-x')
    vi.stubEnv('STRIPE_SECRET_KEY', '')
    const res = await POST(checkoutRequest(undefined, { host: 'localhost:3000' }))
    expect(res.status).toBe(503)
    expect(await res.json()).toMatchObject({ stripeMode: 'unset' })
    expect(createCheckoutSession).not.toHaveBeenCalled()
  })

  it('lets a sandbox with a restricted TEST key (rk_test_) check out', async () => {
    vi.stubEnv('PREVIEW_FORCE_VENDOR_MOCK', '')
    vi.stubEnv('VERCEL_ENV', 'preview')
    vi.stubEnv('VERCEL_GIT_COMMIT_REF', 'cursor/eng-1143-x')
    vi.stubEnv('STRIPE_SECRET_KEY', 'rk_test_abc')
    const res = await POST(checkoutRequest())
    expect(res.status).toBe(200)
  })

  it('leaves the staging branch on its normal checkout path', async () => {
    vi.stubEnv('PREVIEW_FORCE_VENDOR_MOCK', 'true')
    vi.stubEnv('VERCEL_ENV', 'preview')
    vi.stubEnv('VERCEL_GIT_COMMIT_REF', 'staging')
    const res = await POST(checkoutRequest(undefined, { host: 'stg.a47media.com' }))
    expect(res.status).toBe(200)
  })
})

describe('POST /api/checkout/session — the wall offer (ENG-2255)', () => {
  beforeEach(() => { mockHappyPath(); state.billing = null; state.allowance = null; state.wallOffer = null })
  const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString()

  it('applies the coupon while the offer is open, instead of typed promo codes', async () => {
    state.allowance = { plan: 'free', limit_reached_at: hoursAgo(1) }
    state.wallOffer = { started_at: hoursAgo(1) }
    const res = await POST(checkoutRequest({ kind: 'plan', plan: 'editor', offer: 'wall' }))
    expect(res.status).toBe(200)
    const args = createCheckoutSession.mock.calls[0][0]
    expect(args.discounts).toEqual([{ coupon: 'a47_wall_editor_half_first_month' }])
    expect(args.allow_promotion_codes).toBeUndefined()
    expect(args.metadata).toMatchObject({ offer: 'wall', plan: 'editor' })
  })

  it('stays open after a refund clears limit_reached_at (the window is the offer row, not the wall)', async () => {
    state.allowance = { plan: 'free', limit_reached_at: null }
    state.wallOffer = { started_at: hoursAgo(10) }
    expect((await POST(checkoutRequest({ kind: 'plan', plan: 'editor', offer: 'wall' }))).status).toBe(200)
  })

  it('refuses the offer once its 48 hours are up, even at the wall again (once per person)', async () => {
    state.allowance = { plan: 'free', limit_reached_at: hoursAgo(1) }
    state.wallOffer = { started_at: hoursAgo(24 * 8) }
    const res = await POST(checkoutRequest({ kind: 'plan', plan: 'editor', offer: 'wall' }))
    expect(res.status).toBe(410)
    expect(createCheckoutSession).not.toHaveBeenCalled()
  })

  it('never opens an offer at checkout: it has to have been shown first', async () => {
    state.allowance = { plan: 'free', limit_reached_at: hoursAgo(1) }
    expect((await POST(checkoutRequest({ kind: 'plan', plan: 'editor', offer: 'wall' }))).status).toBe(410)
  })

  it('refuses the offer to someone who had a paid plan before', async () => {
    state.allowance = { plan: 'free', limit_reached_at: hoursAgo(1) }
    state.wallOffer = { started_at: hoursAgo(1) }
    state.billing = { plan_state: 'ended', started_at: '2026-10-01T00:00:00Z', stripe_customer_id: 'cus_1' }
    expect((await POST(checkoutRequest({ kind: 'plan', plan: 'editor', offer: 'wall' }))).status).toBe(410)
  })

  it('refuses the offer on any plan but Editor', async () => {
    state.allowance = { plan: 'free', limit_reached_at: hoursAgo(1) }
    state.wallOffer = { started_at: hoursAgo(1) }
    expect((await POST(checkoutRequest({ kind: 'plan', plan: 'producer', offer: 'wall' }))).status).toBe(410)
  })
})

describe('POST /api/checkout/session — yearly (ENG-2257)', () => {
  beforeEach(() => { mockHappyPath(); state.billing = null; state.allowance = null; state.wallOffer = null })

  it('checks out the yearly price when asked', async () => {
    const res = await POST(checkoutRequest({ kind: 'plan', plan: 'editor', interval: 'year' }))
    expect(res.status).toBe(200)
    const args = createCheckoutSession.mock.calls[0][0]
    expect(args.line_items).toEqual([{ price: 'price_a47_plan_editor_yearly', quantity: 1 }])
    expect(args.metadata).toMatchObject({ plan: 'editor', interval: 'year' })
  })

  it('keeps the half-price first month for monthly only', async () => {
    state.allowance = { plan: 'free', limit_reached_at: new Date().toISOString() }
    state.wallOffer = { started_at: new Date().toISOString() }
    expect((await POST(checkoutRequest({ kind: 'plan', plan: 'editor', interval: 'year', offer: 'wall' }))).status).toBe(410)
  })
})
