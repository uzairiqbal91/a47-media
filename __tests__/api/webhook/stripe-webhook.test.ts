/**
 * ENG-1143 — POST /api/webhook/stripe with Stripe-shaped, really-signed events.
 *
 * The signature is verified by the real Stripe SDK (`constructEvent`) against a test secret; Stripe
 * API reads (subscription, Checkout Session, charge retrieves) and the database are stand-ins.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import Stripe from 'stripe'

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(), createServiceClient: vi.fn() }))
vi.mock('@/lib/stripe', () => ({ getStripe: vi.fn() }))
const { reportOpsAlert } = vi.hoisted(() => ({ reportOpsAlert: vi.fn(async () => ({ outcome: 'inserted', alertId: 'a1', context: {} })) }))
vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert }))
const { sendTransactionalEmail } = vi.hoisted(() => ({ sendTransactionalEmail: vi.fn(async (): Promise<{ sent: boolean; reason?: string }> => ({ sent: true })) }))
vi.mock('@/lib/email/transactional', () => ({ sendTransactionalEmail }))

import { createServiceClient } from '@/lib/supabase/server'
import { getStripe } from '@/lib/stripe'
import { POST } from '@/app/api/webhook/stripe/route'

const SECRET = 'whsec_test_eng1143'
const realStripe = new Stripe('sk_test_dummy_for_signatures')

const retrieveSubscription = vi.fn()
const listSubscriptions = vi.fn()
const retrieveCharge = vi.fn()
const updateSubscription = vi.fn()
const retrieveSession = vi.fn()
const listSessions = vi.fn()
const retrievePromotionCode = vi.fn()
const listCharges = vi.fn()

interface Recorded { table: string; op: string; payload?: unknown; filters: Array<[string, unknown]> }
const db = {
  rpc: vi.fn(),
  processedEvents: new Set<string>(),
  customerOwner: null as string | null,
  converted: true as boolean | 'error',
  writes: [] as Recorded[],
  /** extra_usage_lots rows by stripe_payment_id → cents. */
  lots: new Map<string, number>(),
  /** promo_redemptions: session id → { key: person:coupon, is_first }. */
  redemptions: new Map<string, { key: string; isFirst: boolean }>(),
}

/** The SQL `record_promo_redemption`, in memory. */
function recordPromoRedemption(args: { p_publisher_id: string; p_coupon_id: string; p_checkout_session_id: string }) {
  const existing = db.redemptions.get(args.p_checkout_session_id)
  if (existing) return { is_first: existing.isFirst, inserted: false }
  const key = `${args.p_publisher_id}:${args.p_coupon_id}`
  const isFirst = ![...db.redemptions.values()].some((r) => r.key === key && r.isFirst)
  db.redemptions.set(args.p_checkout_session_id, { key, isFirst })
  return { is_first: isFirst, inserted: true }
}

function table(name: string) {
  const rec: Recorded = { table: name, op: 'select', filters: [] }
  const builder: Record<string, unknown> = {}
  const chain = (method: string) => vi.fn((...args: unknown[]) => {
    if (method === 'update' || method === 'upsert') { rec.op = method; rec.payload = args[0]; db.writes.push(rec) }
    if (method === 'eq' || method === 'neq' || method === 'in') rec.filters.push([`${method}:${String(args[0])}`, args[1]])
    return builder
  })
  for (const m of ['select', 'eq', 'neq', 'in', 'is', 'update', 'upsert']) builder[m] = chain(m)
  builder.maybeSingle = vi.fn(async () => {
    if (name === 'stripe_events') {
      const id = rec.filters.find(([k]) => k === 'eq:id')?.[1] as string
      return { data: db.processedEvents.has(id) ? { id } : null, error: null }
    }
    if (name === 'billing_subscriptions') return { data: db.customerOwner ? { publisher_id: db.customerOwner } : null, error: null }
    if (name === 'usage_conversions') {
      if (db.converted === 'error') return { data: null, error: { message: 'down' } }
      return { data: db.converted ? { id: 'eng-1142-credits-x15' } : null, error: null }
    }
    return { data: null, error: null }
  })
  builder.then = (resolve: (v: unknown) => unknown) => {
    if (name === 'stripe_events' && rec.op === 'upsert') db.processedEvents.add((rec.payload as { id: string }).id)
    if (name === 'extra_usage_lots') {
      const ids = (rec.filters.find(([k]) => k === 'in:stripe_payment_id')?.[1] ?? []) as string[]
      return resolve({ data: ids.filter((id) => db.lots.has(id)).map((id) => ({ stripe_payment_id: id, cents: db.lots.get(id) })), error: null })
    }
    return resolve({ data: null, error: null })
  }
  return builder
}

function signed(event: Record<string, unknown>): Request {
  const payload = JSON.stringify({ object: 'event', api_version: '2026-02-25.clover', livemode: false, created: 1_760_000_000, ...event })
  const header = realStripe.webhooks.generateTestHeaderString({ payload, secret: SECRET })
  return new Request('http://localhost/api/webhook/stripe', { method: 'POST', headers: { 'stripe-signature': header }, body: payload })
}

function subscription(over: Record<string, unknown> = {}) {
  return {
    id: 'sub_1',
    object: 'subscription',
    customer: 'cus_1',
    status: 'active',
    start_date: 1_760_000_000,
    cancel_at_period_end: false,
    metadata: { publisher_id: 'user-1', plan: 'editor', kind: 'plan' },
    discounts: [],
    items: { data: [{ current_period_start: 1_760_000_000, current_period_end: 1_762_592_000, price: { id: 'price_editor', lookup_key: 'a47_plan_editor_monthly' } }] },
    ...over,
  }
}

/** A completed Checkout Session as the API returns it (USD amounts). */
function session(over: Record<string, unknown> = {}) {
  return {
    object: 'checkout.session',
    id: 'cs_2',
    mode: 'payment',
    status: 'complete',
    payment_status: 'paid',
    payment_intent: 'pi_1',
    currency: 'usd',
    created: 1_760_000_000,
    amount_subtotal: 5000,
    amount_total: 5000,
    total_details: { amount_discount: 0 },
    discounts: [],
    customer_details: { email: 'buyer@example.com' },
    metadata: { kind: 'extra_usage', publisher_id: 'user-1', extra_usage_cents: '5000' },
    ...over,
  }
}

/** A session that used the "Publisher first" coupon ($200 off). */
const withCoupon = (subtotal: number, over: Record<string, unknown> = {}) => session({
  amount_subtotal: subtotal,
  amount_total: Math.max(0, subtotal - 20000),
  total_details: { amount_discount: Math.min(subtotal, 20000) },
  discounts: [{ coupon: 'co_publisher_first', promotion_code: 'promo_pf' }],
  ...over,
})

const rpcCalls = (fn: string) => db.rpc.mock.calls.filter(([name]) => name === fn).map(([, args]) => args)

beforeEach(() => {
  vi.clearAllMocks()
  db.processedEvents.clear()
  db.writes = []
  db.customerOwner = null
  db.converted = true
  db.lots.clear()
  db.redemptions.clear()
  process.env.STRIPE_WEBHOOK_SECRET = SECRET
  db.rpc.mockImplementation(async (fn: string, args: Record<string, unknown>) => {
    if (fn === 'billing_apply_subscription') return { data: 'editor', error: null }
    if (fn === 'record_promo_redemption') return { data: recordPromoRedemption(args as never), error: null }
    if (fn === 'add_extra_usage') return { data: 2475, error: null }
    if (fn === 'add_credits') return { data: 900, error: null }
    return { data: null, error: null }
  })
  vi.mocked(createServiceClient).mockResolvedValue({ rpc: db.rpc, from: vi.fn((name: string) => table(name)) } as never)
  vi.mocked(getStripe).mockReturnValue({
    webhooks: realStripe.webhooks,
    subscriptions: { retrieve: retrieveSubscription, update: updateSubscription, list: listSubscriptions },
    charges: { retrieve: retrieveCharge, list: listCharges },
    checkout: { sessions: { retrieve: retrieveSession, list: listSessions } },
    promotionCodes: { retrieve: retrievePromotionCode },
  } as never)
  retrieveSubscription.mockResolvedValue(subscription())
  retrievePromotionCode.mockResolvedValue({ id: 'promo_pf', code: 'PUBLISHERFIRST' })
  retrieveSession.mockImplementation(async (id: string) => session({ id }))
  listSessions.mockResolvedValue({ data: [session()] })
  listCharges.mockResolvedValue({ data: [] })
  sendTransactionalEmail.mockResolvedValue({ sent: true })
  // No duplicate live subscriptions unless a test says otherwise.
  listSubscriptions.mockResolvedValue({ data: [] })
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

describe('signature', () => {
  it('refuses a body signed with another secret', async () => {
    const payload = JSON.stringify({ id: 'evt_x', type: 'invoice.paid', data: { object: {} } })
    const header = realStripe.webhooks.generateTestHeaderString({ payload, secret: 'whsec_other' })
    const res = await POST(new Request('http://localhost/api/webhook/stripe', { method: 'POST', headers: { 'stripe-signature': header }, body: payload }))
    expect(res.status).toBe(400)
    expect(db.rpc).not.toHaveBeenCalled()
  })
})

describe('subscriptions', () => {
  it('applies the subscription state READ FROM STRIPE, not the event payload', async () => {
    // The event says past_due (an old delivery); Stripe now says active.
    const res = await POST(signed({ id: 'evt_sub_1', type: 'customer.subscription.updated', data: { object: subscription({ status: 'past_due' }) } }))
    expect(res.status).toBe(200)
    expect(retrieveSubscription).toHaveBeenCalledWith('sub_1', expect.anything())
    expect(rpcCalls('billing_apply_subscription')).toEqual([{
      p_publisher_id: 'user-1',
      p_customer_id: 'cus_1',
      p_subscription_id: 'sub_1',
      p_status: 'active',
      p_plan: 'editor',
      p_price_id: 'price_editor',
      p_period_start: new Date(1_760_000_000_000).toISOString(),
      p_period_end: new Date(1_762_592_000_000).toISOString(),
      p_cancel_at_period_end: false,
      p_started_at: new Date(1_760_000_000_000).toISOString(),
    }])
  })

  it('records the event and acknowledges a redelivery without work', async () => {
    const event = { id: 'evt_sub_2', type: 'customer.subscription.created', data: { object: subscription() } }
    await POST(signed(event))
    const again = await POST(signed(event))
    expect(again.status).toBe(200)
    expect(await again.json()).toMatchObject({ outcome: 'duplicate' })
    expect(rpcCalls('billing_apply_subscription')).toHaveLength(1)
  })

  it('pauses on invoice.payment_failed and restores on invoice.paid via the subscription’s current status', async () => {
    const invoice = { object: 'invoice', id: 'in_1', parent: { type: 'subscription_details', subscription_details: { subscription: 'sub_1' } } }
    retrieveSubscription.mockResolvedValueOnce(subscription({ status: 'past_due' }))
    await POST(signed({ id: 'evt_inv_failed', type: 'invoice.payment_failed', data: { object: invoice } }))
    retrieveSubscription.mockResolvedValueOnce(subscription({ status: 'active' }))
    await POST(signed({ id: 'evt_inv_paid', type: 'invoice.paid', data: { object: invoice } }))
    expect(rpcCalls('billing_apply_subscription').map((a) => (a as { p_status: string }).p_status)).toEqual(['past_due', 'active'])
  })

  it('treats a portal cancel scheduled with cancel_at as ending at period end', async () => {
    retrieveSubscription.mockResolvedValue(subscription({ cancel_at_period_end: false, cancel_at: 1794114682 }))
    await POST(signed({ id: 'evt_sub_cancel_at', type: 'customer.subscription.updated', data: { object: subscription() } }))
    expect(rpcCalls('billing_apply_subscription')[0]).toMatchObject({ p_cancel_at_period_end: true })
  })

  it('finds the person by customer when the subscription has no metadata', async () => {
    db.customerOwner = 'user-9'
    retrieveSubscription.mockResolvedValue(subscription({ metadata: {} }))
    await POST(signed({ id: 'evt_sub_3', type: 'customer.subscription.deleted', data: { object: subscription({ status: 'canceled' }) } }))
    expect(rpcCalls('billing_apply_subscription')[0]).toMatchObject({ p_publisher_id: 'user-9' })
  })

  it('leaves a promo discount alone on any plan: the coupon’s own Stripe settings decide', async () => {
    retrieveSubscription.mockResolvedValue(subscription({
      discounts: [{ id: 'di_1', object: 'discount', source: { type: 'coupon', coupon: 'co_publisher_first' } }],
      items: { data: [{ current_period_start: 1, current_period_end: 2, price: { id: 'price_pub', lookup_key: 'a47_plan_publisher_monthly' } }] },
    }))
    await POST(signed({ id: 'evt_sub_4', type: 'customer.subscription.updated', data: { object: subscription() } }))
    expect(updateSubscription).not.toHaveBeenCalled()
    expect(rpcCalls('billing_apply_subscription')[0]).toMatchObject({ p_plan: 'publisher' })
  })

  it('reads the plan from the price’s metadata after a price change took the lookup key away', async () => {
    retrieveSubscription.mockResolvedValue(subscription({
      items: { data: [{ current_period_start: 1, current_period_end: 2, price: { id: 'price_old_editor', lookup_key: null, metadata: { a47_plan: 'editor' }, product: 'a47_plan_editor' } }] },
    }))
    await POST(signed({ id: 'evt_sub_oldprice', type: 'customer.subscription.updated', data: { object: subscription() } }))
    expect(rpcCalls('billing_apply_subscription')[0]).toMatchObject({ p_plan: 'editor', p_price_id: 'price_old_editor' })
  })

  it('alerts on two live plan subscriptions and never lets the older one overwrite the newer', async () => {
    const older = subscription({ id: 'sub_old', created: 100 })
    const newer = subscription({ id: 'sub_new', created: 200, items: { data: [{ current_period_start: 1, current_period_end: 2, price: { id: 'p', lookup_key: 'a47_plan_producer_monthly' } }] } })
    listSubscriptions.mockResolvedValue({ data: [older, newer] })
    retrieveSubscription.mockResolvedValue(older)
    const res = await POST(signed({ id: 'evt_dup_old', type: 'customer.subscription.updated', data: { object: older } }))
    expect(await res.json()).toMatchObject({ outcome: 'processed' })
    expect(rpcCalls('billing_apply_subscription')).toHaveLength(0)
    expect(reportOpsAlert).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: 'billing_duplicate_subscriptions', dedupeKey: 'cus_1' }))

    retrieveSubscription.mockResolvedValue(newer)
    await POST(signed({ id: 'evt_dup_new', type: 'customer.subscription.updated', data: { object: newer } }))
    expect(rpcCalls('billing_apply_subscription')).toEqual([expect.objectContaining({ p_subscription_id: 'sub_new', p_plan: 'producer' })])
  })

  it('applies the still-live plan when the newer of two duplicates is cancelled (no drop to free)', async () => {
    const live = subscription({ id: 'sub_live', created: 100 })
    const cancelled = subscription({ id: 'sub_cancelled', created: 200, status: 'canceled' })
    retrieveSubscription.mockImplementation(async (id: string) => (id === 'sub_live' ? live : cancelled))
    listSubscriptions.mockResolvedValue({ data: [live, cancelled] })
    await POST(signed({ id: 'evt_dup_cancel', type: 'customer.subscription.deleted', data: { object: cancelled } }))
    expect(rpcCalls('billing_apply_subscription')).toEqual([expect.objectContaining({ p_subscription_id: 'sub_live', p_status: 'active' })])
  })

  it('syncs the plan from a completed plan checkout', async () => {
    retrieveSession.mockResolvedValue(session({ id: 'cs_1', mode: 'subscription', amount_subtotal: 4900, amount_total: 4900, metadata: { kind: 'plan', publisher_id: 'user-1', plan: 'editor' } }))
    await POST(signed({ id: 'evt_cs_plan', type: 'checkout.session.completed', data: { object: { object: 'checkout.session', id: 'cs_1', mode: 'subscription', payment_status: 'paid', subscription: 'sub_1', metadata: { kind: 'plan', publisher_id: 'user-1', plan: 'editor' } } } }))
    expect(rpcCalls('billing_apply_subscription')).toHaveLength(1)
    expect(rpcCalls('add_extra_usage')).toHaveLength(0)
    expect(rpcCalls('record_promo_redemption')).toHaveLength(0)
  })

  it('records a promo code on a plan once per person; a repeat use emails Andre once', async () => {
    const planWithCoupon = (id: string) => withCoupon(30000, { id, mode: 'subscription', payment_intent: null, metadata: { kind: 'plan', publisher_id: 'user-1', plan: 'publisher' } })
    retrieveSession.mockImplementation(async (id: string) => planWithCoupon(id))
    const completed = (evt: string, id: string) => signed({ id: evt, type: 'checkout.session.completed', data: { object: { ...JSON.parse(JSON.stringify(planWithCoupon(id))), subscription: 'sub_1' } } })

    await POST(completed('evt_plan_first', 'cs_first'))
    expect(rpcCalls('record_promo_redemption')[0]).toMatchObject({
      p_publisher_id: 'user-1', p_coupon_id: 'co_publisher_first', p_promotion_code_id: 'promo_pf', p_code: 'PUBLISHERFIRST',
      p_checkout_session_id: 'cs_first', p_kind: 'plan', p_discount_cents: 20000,
    })
    expect(sendTransactionalEmail).not.toHaveBeenCalled()

    await POST(completed('evt_plan_again', 'cs_again'))
    expect(sendTransactionalEmail).toHaveBeenCalledTimes(1)
    expect(sendTransactionalEmail).toHaveBeenCalledWith(expect.objectContaining({
      to: 'andre@a47.ae',
      subject: 'Promo code used twice: PUBLISHERFIRST by buyer@example.com',
    }))
    expect(reportOpsAlert).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: 'billing_promo_repeat_use', dedupeKey: 'cs_again' }))

    expect(sendTransactionalEmail).toHaveBeenCalledWith(expect.objectContaining({ idempotencyKey: 'promo-repeat-cs_again' }))
  })

  it('retries (500) when the repeat-use email could not be sent, then sends it under the same key', async () => {
    const planWithCoupon = (id: string) => withCoupon(30000, { id, mode: 'subscription', payment_intent: null, metadata: { kind: 'plan', publisher_id: 'user-1', plan: 'publisher' } })
    retrieveSession.mockImplementation(async (id: string) => planWithCoupon(id))
    const completed = (evt: string, id: string) => signed({ id: evt, type: 'checkout.session.completed', data: { object: { ...JSON.parse(JSON.stringify(planWithCoupon(id))), subscription: 'sub_1' } } })
    await POST(completed('evt_first', 'cs_first'))
    sendTransactionalEmail.mockResolvedValueOnce({ sent: false, reason: 'provider-error' })
    const failed = await POST(completed('evt_repeat', 'cs_repeat'))
    expect(failed.status).toBe(500)
    expect(db.processedEvents.has('evt_repeat')).toBe(false)
    const retried = await POST(completed('evt_repeat', 'cs_repeat'))
    expect(retried.status).toBe(200)
    expect(sendTransactionalEmail).toHaveBeenLastCalledWith(expect.objectContaining({ idempotencyKey: 'promo-repeat-cs_repeat' }))
  })

  it('returns 500 (Stripe retries) and does not record the event when applying fails', async () => {
    db.rpc.mockResolvedValueOnce({ data: null, error: { message: 'boom' } })
    const res = await POST(signed({ id: 'evt_sub_6', type: 'customer.subscription.updated', data: { object: subscription() } }))
    expect(res.status).toBe(500)
    expect(db.processedEvents.has('evt_sub_6')).toBe(false)
  })
})

describe('extra usage', () => {
  const pi = (over: Record<string, unknown> = {}) => ({
    object: 'payment_intent',
    id: 'pi_1',
    created: 1_760_000_000,
    amount_received: 5000,
    status: 'succeeded',
    metadata: { kind: 'extra_usage', publisher_id: 'user-1', extra_usage_cents: '5000' },
    ...over,
  })
  const completed = (evt: string, object: Record<string, unknown>) => signed({ id: evt, type: 'checkout.session.completed', data: { object } })

  it('credits a paid extra-usage checkout once, as a 12-month lot keyed on the PaymentIntent', async () => {
    await POST(completed('evt_cs_extra', session()))
    expect(rpcCalls('add_extra_usage')).toEqual([{
      p_publisher_id: 'user-1',
      p_cents: 5000,
      p_description: 'Extra usage: $50.00',
      p_stripe_payment_id: 'pi_1',
      p_source: 'checkout',
      p_purchased_at: new Date(1_760_000_000_000).toISOString(),
    }])
    expect(rpcCalls('record_promo_redemption')).toHaveLength(0)
  })

  it('reads the amounts from the session the API returns, not the event payload (Adaptive Pricing)', async () => {
    // An older-version event can carry the customer's local currency (MYR); the API answers in USD.
    await POST(completed('evt_cs_myr', session({ currency: 'myr', amount_subtotal: 21000, amount_total: 21000 })))
    expect(retrieveSession).toHaveBeenCalledWith('cs_2')
    expect(rpcCalls('add_extra_usage')[0]).toMatchObject({ p_cents: 5000 })
  })

  it('credits from payment_intent.succeeded too, through its Checkout Session (same payment id)', async () => {
    await POST(signed({ id: 'evt_pi_ok', type: 'payment_intent.succeeded', data: { object: pi() } }))
    expect(listSessions).toHaveBeenCalledWith({ payment_intent: 'pi_1', limit: 1 })
    expect(rpcCalls('add_extra_usage')[0]).toMatchObject({ p_stripe_payment_id: 'pi_1', p_cents: 5000 })
  })

  it('never credits more than was paid without a code, nor an amount we do not sell', async () => {
    retrieveSession.mockResolvedValue(session({ amount_subtotal: 2000, amount_total: 2000 }))
    await POST(completed('evt_cs_short', session()))
    expect(rpcCalls('add_extra_usage')[0]).toMatchObject({ p_cents: 2000 })
    db.rpc.mockClear()
    retrieveSession.mockResolvedValue(session({ metadata: { kind: 'extra_usage', publisher_id: 'user-1', extra_usage_cents: '7777' } }))
    await POST(completed('evt_cs_odd', session()))
    expect(rpcCalls('add_extra_usage')).toHaveLength(0)
  })

  it('credits the FULL pack on a first use of a code: what was paid, plus the discounted part', async () => {
    retrieveSession.mockResolvedValue(withCoupon(50000, { metadata: { kind: 'extra_usage', publisher_id: 'user-1', extra_usage_cents: '50000' } }))
    await POST(completed('evt_cs_promo', session()))
    expect(rpcCalls('add_extra_usage')).toEqual([
      expect.objectContaining({ p_cents: 30000, p_stripe_payment_id: 'pi_1', p_description: 'Extra usage: $300.00' }),
      expect.objectContaining({ p_cents: 20000, p_stripe_payment_id: 'promo:pi_1', p_description: 'Extra usage (promo code PUBLISHERFIRST): $200.00' }),
    ])
    expect(rpcCalls('record_promo_redemption')[0]).toMatchObject({ p_kind: 'extra_usage', p_discount_cents: 20000 })
  })

  it('credits a 100%-off pack (no PaymentIntent) under the session id', async () => {
    retrieveSession.mockResolvedValue(withCoupon(2000, { id: 'cs_free', payment_intent: null, metadata: { kind: 'extra_usage', publisher_id: 'user-1', extra_usage_cents: '2000' } }))
    const res = await POST(completed('evt_cs_free', session({ id: 'cs_free', payment_intent: null })))
    expect(res.status).toBe(200)
    expect(rpcCalls('add_extra_usage')).toEqual([expect.objectContaining({ p_cents: 2000, p_stripe_payment_id: 'promo:cs_free' })])
  })

  it('credits only what was paid when the same person uses the coupon again', async () => {
    const meta = { kind: 'extra_usage', publisher_id: 'user-1', extra_usage_cents: '50000' }
    retrieveSession.mockImplementation(async (id: string) => withCoupon(50000, { id, payment_intent: `pi_${id}`, metadata: meta }))
    await POST(completed('evt_cs_1', session({ id: 'cs_a' })))
    db.rpc.mockClear()
    await POST(completed('evt_cs_2', session({ id: 'cs_b' })))
    expect(rpcCalls('add_extra_usage')).toEqual([expect.objectContaining({ p_cents: 30000, p_stripe_payment_id: 'pi_cs_b' })])
    expect(sendTransactionalEmail).not.toHaveBeenCalled()
  })

  it('a webhook redelivery of a first use still credits the promo part (idempotent per session)', async () => {
    retrieveSession.mockResolvedValue(withCoupon(50000, { metadata: { kind: 'extra_usage', publisher_id: 'user-1', extra_usage_cents: '50000' } }))
    await POST(completed('evt_cs_x', session()))
    db.rpc.mockClear()
    await POST(signed({ id: 'evt_pi_x', type: 'payment_intent.succeeded', data: { object: pi({ amount_received: 30000 }) } }))
    expect(rpcCalls('add_extra_usage').map((a) => (a as { p_stripe_payment_id: string }).p_stripe_payment_id)).toEqual(['pi_1', 'promo:pi_1'])
  })

  it('credits the pack price without tax: paid = subtotal − discount', async () => {
    retrieveSession.mockResolvedValue(session({
      amount_subtotal: 2000, amount_total: 1100, total_details: { amount_discount: 1000 },
      discounts: [{ coupon: 'co_ten', promotion_code: null }],
      metadata: { kind: 'extra_usage', publisher_id: 'user-1', extra_usage_cents: '2000' },
    }))
    await POST(completed('evt_cs_tax', session()))
    expect(rpcCalls('add_extra_usage').map((a) => (a as { p_cents: number }).p_cents)).toEqual([1000, 1000])
  })

  it('retries (500) a payment that succeeded before its session shows it paid (bank debit)', async () => {
    listSessions.mockResolvedValue({ data: [session({ payment_status: 'unpaid' })] })
    const res = await POST(signed({ id: 'evt_pi_async', type: 'payment_intent.succeeded', data: { object: pi() } }))
    expect(res.status).toBe(500)
    expect(db.processedEvents.has('evt_pi_async')).toBe(false)
    expect(rpcCalls('add_extra_usage')).toHaveLength(0)
  })

  it('credits an async payment when Stripe says it succeeded', async () => {
    await POST(signed({ id: 'evt_cs_async_ok', type: 'checkout.session.async_payment_succeeded', data: { object: session() } }))
    expect(rpcCalls('add_extra_usage')[0]).toMatchObject({ p_stripe_payment_id: 'pi_1', p_cents: 5000 })
  })

  it('applies a refund that was processed before the pack was credited', async () => {
    retrieveSession.mockResolvedValue(withCoupon(50000, { metadata: { kind: 'extra_usage', publisher_id: 'user-1', extra_usage_cents: '50000' } }))
    listCharges.mockResolvedValue({ data: [{ id: 'ch_early', amount: 30000, amount_refunded: 30000 }] })
    retrieveCharge.mockResolvedValue({ id: 'ch_early', amount: 30000, amount_refunded: 30000 })
    // The lots exist once credited.
    db.rpc.mockImplementation(async (fn: string, args: Record<string, unknown>) => {
      if (fn === 'record_promo_redemption') return { data: recordPromoRedemption(args as never), error: null }
      if (fn === 'add_extra_usage') { db.lots.set(args.p_stripe_payment_id as string, args.p_cents as number); return { data: 1, error: null } }
      if (fn === 'reverse_extra_usage') return { data: { found: true, publisher_id: 'user-1', removed: 1, short: 0 }, error: null }
      return { data: null, error: null }
    })
    await POST(completed('evt_cs_late', session()))
    expect(rpcCalls('reverse_extra_usage')).toEqual([
      expect.objectContaining({ p_stripe_payment_id: 'pi_1', p_total_cents: 30000 }),
      expect.objectContaining({ p_stripe_payment_id: 'promo:pi_1', p_total_cents: 20000 }),
    ])
  })

  it('credits an auto-reload top-up and marks its attempt succeeded', async () => {
    await POST(signed({
      id: 'evt_pi_reload',
      type: 'payment_intent.succeeded',
      data: { object: pi({ id: 'pi_r', amount_received: 2000, metadata: { kind: 'auto_reload', publisher_id: 'user-1', attempt_id: 'att-1', extra_usage_cents: '2000' } }) },
    }))
    expect(listSessions).not.toHaveBeenCalled()
    expect(rpcCalls('add_extra_usage')[0]).toMatchObject({ p_source: 'auto_reload', p_cents: 2000, p_stripe_payment_id: 'pi_r', p_description: 'Extra usage auto-reload: $20.00' })
    expect(db.writes.find((w) => w.table === 'auto_reload_attempts')?.payload).toMatchObject({ status: 'succeeded', payment_intent_id: 'pi_r' })
  })

  it('turns auto-reload off with the reason when a top-up payment fails', async () => {
    await POST(signed({
      id: 'evt_pi_fail',
      type: 'payment_intent.payment_failed',
      data: { object: pi({ id: 'pi_f', status: 'requires_payment_method', last_payment_error: { message: 'Your card has insufficient funds.' }, metadata: { kind: 'auto_reload', publisher_id: 'user-1', attempt_id: 'att-2', extra_usage_cents: '2000' } }) },
    }))
    const billingWrite = db.writes.find((w) => w.table === 'billing_subscriptions')
    expect(billingWrite?.payload).toMatchObject({ auto_reload_enabled: false, auto_reload_disabled_reason: 'Auto-reload payment failed: Your card has insufficient funds.' })
    expect(db.writes.find((w) => w.table === 'auto_reload_attempts')?.payload).toMatchObject({ status: 'failed' })
  })
})

describe('refunds, disputes and the ceiling', () => {
  const found = (removed: number, short = 0) => ({ data: { found: true, publisher_id: 'user-1', removed, short }, error: null })

  it('removes the refunded share of an extra-usage payment (cumulative)', async () => {
    db.lots.set('pi_1', 5000)
    retrieveCharge.mockResolvedValue({ id: 'ch_1', amount: 5000, amount_refunded: 2000 })
    db.rpc.mockImplementation(async (fn: string) => (fn === 'reverse_extra_usage' ? found(2000) : { data: null, error: null }))
    await POST(signed({ id: 'evt_refund', type: 'charge.refunded', data: { object: { object: 'charge', id: 'ch_1', payment_intent: 'pi_1', amount_refunded: 2000 } } }))
    expect(rpcCalls('reverse_extra_usage')).toEqual([{ p_stripe_payment_id: 'pi_1', p_total_cents: 2000, p_reason: 'Extra usage refunded' }])
    expect(reportOpsAlert).not.toHaveBeenCalled()
  })

  it('removes the same share of a promo code’s part when a discounted pack is refunded', async () => {
    db.lots.set('pi_1', 30000)
    db.lots.set('promo:pi_1', 20000)
    retrieveCharge.mockResolvedValue({ id: 'ch_1', amount: 30000, amount_refunded: 15000 })
    db.rpc.mockImplementation(async (fn: string) => (fn === 'reverse_extra_usage' ? found(1) : { data: null, error: null }))
    await POST(signed({ id: 'evt_refund_promo', type: 'charge.refunded', data: { object: { object: 'charge', id: 'ch_1', payment_intent: 'pi_1', amount_refunded: 15000 } } }))
    expect(rpcCalls('reverse_extra_usage')).toEqual([
      expect.objectContaining({ p_stripe_payment_id: 'pi_1', p_total_cents: 15000 }),
      expect.objectContaining({ p_stripe_payment_id: 'promo:pi_1', p_total_cents: 10000 }),
    ])
  })

  it('ignores a refund that bought no extra usage (a plan) without reading the charge', async () => {
    await POST(signed({ id: 'evt_refund_plan', type: 'charge.refunded', data: { object: { object: 'charge', id: 'ch_p', payment_intent: 'pi_plan', amount_refunded: 1900 } } }))
    expect(retrieveCharge).not.toHaveBeenCalled()
    expect(rpcCalls('reverse_extra_usage')).toHaveLength(0)
  })

  it('alerts when the refunded usage was already spent', async () => {
    db.lots.set('pi_2', 2000)
    retrieveCharge.mockResolvedValue({ id: 'ch_2', amount: 2000, amount_refunded: 2000 })
    db.rpc.mockImplementation(async (fn: string) => (fn === 'reverse_extra_usage' ? found(500, 1500) : { data: null, error: null }))
    await POST(signed({ id: 'evt_refund2', type: 'charge.refunded', data: { object: { object: 'charge', id: 'ch_2', payment_intent: 'pi_2', amount_refunded: 2000 } } }))
    expect(reportOpsAlert).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: 'billing_extra_usage_refund_after_use', dedupeKey: 'ch_2' }))
  })

  it('reverses a disputed extra-usage payment and always alerts on a dispute', async () => {
    db.lots.set('pi_d', 10000)
    retrieveCharge.mockResolvedValue({ id: 'ch_9', amount: 10000, amount_refunded: 1000 })
    db.rpc.mockImplementation(async (fn: string) => (fn === 'reverse_extra_usage' ? found(5000) : { data: null, error: null }))
    await POST(signed({ id: 'evt_dispute', type: 'charge.dispute.created', data: { object: { object: 'dispute', id: 'dp_1', charge: 'ch_9', payment_intent: 'pi_d', amount: 4000 } } }))
    // Cumulative: $10 already refunded + the $40 dispute = half of the $100 charge.
    expect(rpcCalls('reverse_extra_usage')[0]).toMatchObject({ p_stripe_payment_id: 'pi_d', p_total_cents: 5000 })
    expect(reportOpsAlert).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: 'billing_dispute', dedupeKey: 'dp_1' }))
  })

  it('alerts on a dispute of a plan payment too', async () => {
    await POST(signed({ id: 'evt_dispute_plan', type: 'charge.dispute.created', data: { object: { object: 'dispute', id: 'dp_2', charge: 'ch_p', payment_intent: 'pi_plan', amount: 1900 } } }))
    expect(rpcCalls('reverse_extra_usage')).toHaveLength(0)
    expect(reportOpsAlert).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: 'billing_dispute', dedupeKey: 'dp_2' }))
  })

  it('alerts (and does not fail the webhook) when a purchase only partly fits under the ceiling', async () => {
    db.rpc.mockImplementation(async (fn: string) => (fn === 'add_extra_usage' ? { data: -3, error: null } : { data: null, error: null }))
    retrieveSession.mockResolvedValue(session({ payment_intent: 'pi_cap', amount_subtotal: 50000, amount_total: 50000, metadata: { kind: 'extra_usage', publisher_id: 'user-1', extra_usage_cents: '50000' } }))
    const res = await POST(signed({ id: 'evt_cs_cap', type: 'checkout.session.completed', data: { object: session() } }))
    expect(res.status).toBe(200)
    expect(reportOpsAlert).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      kind: 'billing_extra_usage_over_ceiling',
      dedupeKey: 'pi_cap',
      context: expect.objectContaining({ paidCents: 50000, creditedCents: expect.any(Number), uncreditedCents: expect.any(Number) }),
    }))
  })
})

describe('legacy credit packs (sold before ENG-1143)', () => {
  const packSession = (paymentIntent: string | null) => ({
    object: 'checkout.session', id: 'cs_old', mode: 'payment', payment_status: 'paid', payment_intent: paymentIntent,
    metadata: { publisher_id: 'user-1', credits: '60', tier_name: 'Starter' },
  })

  it('still credits an in-flight pack checkout: credits × 15 cents, idempotent on the payment id', async () => {
    const res = await POST(signed({ id: 'evt_pack', type: 'checkout.session.completed', data: { object: packSession('pi_old') } }))
    expect(res.status).toBe(200)
    expect(rpcCalls('add_credits')).toEqual([{ p_publisher_id: 'user-1', p_amount: 900, p_description: 'Credit purchase: Starter', p_stripe_payment_id: 'pi_old' }])
  })

  it('adds raw credits before the switch, so the ×15 conversion does not double them', async () => {
    db.converted = false
    await POST(signed({ id: 'evt_pack_pre', type: 'checkout.session.completed', data: { object: packSession('pi_old') } }))
    expect(rpcCalls('add_credits')[0]).toMatchObject({ p_amount: 60 })
  })

  it('returns 500 when it cannot tell whether the database is switched', async () => {
    db.converted = 'error'
    const res = await POST(signed({ id: 'evt_pack_unknown', type: 'checkout.session.completed', data: { object: packSession('pi_old') } }))
    expect(res.status).toBe(500)
    expect(rpcCalls('add_credits')).toHaveLength(0)
  })

  it('falls back to the session id for a $0 pack checkout', async () => {
    await POST(signed({ id: 'evt_pack0', type: 'checkout.session.completed', data: { object: packSession(null) } }))
    expect(rpcCalls('add_credits')[0]).toMatchObject({ p_stripe_payment_id: 'cs_cs_old' })
  })

  it('returns 500 so Stripe retries when add_credits fails', async () => {
    db.rpc.mockResolvedValueOnce({ data: null, error: { message: 'boom' } })
    const res = await POST(signed({ id: 'evt_pack_err', type: 'checkout.session.completed', data: { object: packSession('pi_old') } }))
    expect(res.status).toBe(500)
  })
})
