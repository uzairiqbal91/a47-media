/**
 * ENG-1143 — POST /api/webhook/stripe with Stripe-shaped, really-signed events.
 *
 * The signature is verified by the real Stripe SDK (`constructEvent`) against a test secret; Stripe
 * API reads (subscription retrieve, PaymentIntent retrieve) and the database are stand-ins.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import Stripe from 'stripe'

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(), createServiceClient: vi.fn() }))
vi.mock('@/lib/stripe', () => ({ getStripe: vi.fn() }))
const { reportOpsAlert } = vi.hoisted(() => ({ reportOpsAlert: vi.fn(async () => ({ outcome: 'inserted', alertId: 'a1', context: {} })) }))
vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert }))

import { createServiceClient } from '@/lib/supabase/server'
import { getStripe } from '@/lib/stripe'
import { POST } from '@/app/api/webhook/stripe/route'

const SECRET = 'whsec_test_eng1143'
const realStripe = new Stripe('sk_test_dummy_for_signatures')

const retrieveSubscription = vi.fn()
const listSubscriptions = vi.fn()
const retrieveCharge = vi.fn()
const updateSubscription = vi.fn()
const retrieveCoupon = vi.fn()
const retrievePaymentIntent = vi.fn()

interface Recorded { table: string; op: string; payload?: unknown; filters: Array<[string, unknown]> }
const db = {
  rpc: vi.fn(),
  processedEvents: new Set<string>(),
  customerOwner: null as string | null,
  converted: true as boolean | 'error',
  writes: [] as Recorded[],
}

function table(name: string) {
  const rec: Recorded = { table: name, op: 'select', filters: [] }
  const builder: Record<string, unknown> = {}
  const chain = (method: string) => vi.fn((...args: unknown[]) => {
    if (method === 'update' || method === 'upsert') { rec.op = method; rec.payload = args[0]; db.writes.push(rec) }
    if (method === 'eq' || method === 'neq') rec.filters.push([`${method}:${String(args[0])}`, args[1]])
    return builder
  })
  for (const m of ['select', 'eq', 'neq', 'is', 'update', 'upsert']) builder[m] = chain(m)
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

const rpcCalls = (fn: string) => db.rpc.mock.calls.filter(([name]) => name === fn).map(([, args]) => args)

beforeEach(() => {
  vi.clearAllMocks()
  db.processedEvents.clear()
  db.writes = []
  db.customerOwner = null
  db.converted = true
  process.env.STRIPE_WEBHOOK_SECRET = SECRET
  db.rpc.mockImplementation(async (fn: string) => {
    if (fn === 'billing_apply_subscription') return { data: 'editor', error: null }
    if (fn === 'add_extra_usage') return { data: 2475, error: null }
    if (fn === 'add_credits') return { data: 900, error: null }
    return { data: null, error: null }
  })
  vi.mocked(createServiceClient).mockResolvedValue({ rpc: db.rpc, from: vi.fn((name: string) => table(name)) } as never)
  vi.mocked(getStripe).mockReturnValue({
    webhooks: realStripe.webhooks,
    subscriptions: { retrieve: retrieveSubscription, update: updateSubscription, list: listSubscriptions },
    coupons: { retrieve: retrieveCoupon },
    charges: { retrieve: retrieveCharge },
    paymentIntents: { retrieve: retrievePaymentIntent },
  } as never)
  retrieveSubscription.mockResolvedValue(subscription())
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

  it('removes a promo discount that followed a portal switch to Publisher', async () => {
    retrieveSubscription.mockResolvedValue(subscription({
      metadata: { publisher_id: 'user-1' },
      discounts: [{ id: 'di_1', object: 'discount', source: { type: 'coupon', coupon: { id: 'co_1', percent_off: 5, amount_off: null, currency: null, valid: true, applies_to: null } } }],
      items: { data: [{ current_period_start: 1, current_period_end: 2, price: { id: 'price_pub', lookup_key: 'a47_plan_publisher_monthly' } }] },
    }))
    await POST(signed({ id: 'evt_sub_4', type: 'customer.subscription.updated', data: { object: subscription() } }))
    expect(updateSubscription).toHaveBeenCalledWith('sub_1', { discounts: '' })
    expect(rpcCalls('billing_apply_subscription')[0]).toMatchObject({ p_plan: 'publisher' })
  })

  it('keeps a promo discount that is allowed on the current plan', async () => {
    retrieveSubscription.mockResolvedValue(subscription({
      discounts: [{ id: 'di_1', object: 'discount', source: { type: 'coupon', coupon: { id: 'co_1', percent_off: 5, amount_off: null, currency: null, valid: false, applies_to: null } } }],
    }))
    await POST(signed({ id: 'evt_sub_5', type: 'customer.subscription.updated', data: { object: subscription() } }))
    expect(updateSubscription).not.toHaveBeenCalled()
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
    await POST(signed({
      id: 'evt_cs_plan',
      type: 'checkout.session.completed',
      data: { object: { object: 'checkout.session', id: 'cs_1', mode: 'subscription', payment_status: 'paid', subscription: 'sub_1', metadata: { kind: 'plan', publisher_id: 'user-1', plan: 'editor' } } },
    }))
    expect(rpcCalls('billing_apply_subscription')).toHaveLength(1)
    expect(rpcCalls('add_extra_usage')).toHaveLength(0)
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

  it('credits a paid extra-usage checkout once, as a 12-month lot keyed on the PaymentIntent', async () => {
    retrievePaymentIntent.mockResolvedValue(pi())
    await POST(signed({
      id: 'evt_cs_extra',
      type: 'checkout.session.completed',
      data: { object: { object: 'checkout.session', id: 'cs_2', mode: 'payment', payment_status: 'paid', payment_intent: 'pi_1', metadata: { kind: 'extra_usage', publisher_id: 'user-1', extra_usage_cents: '5000' } } },
    }))
    expect(rpcCalls('add_extra_usage')).toEqual([{
      p_publisher_id: 'user-1',
      p_cents: 5000,
      p_description: 'Extra usage: $50.00',
      p_stripe_payment_id: 'pi_1',
      p_source: 'checkout',
      p_purchased_at: new Date(1_760_000_000_000).toISOString(),
    }])
  })

  it('credits from payment_intent.succeeded too (same payment id, so only one counts in SQL)', async () => {
    await POST(signed({ id: 'evt_pi_ok', type: 'payment_intent.succeeded', data: { object: pi() } }))
    expect(rpcCalls('add_extra_usage')[0]).toMatchObject({ p_stripe_payment_id: 'pi_1', p_cents: 5000 })
  })

  it('never credits more than was paid, nor an amount we do not sell', async () => {
    await POST(signed({ id: 'evt_pi_short', type: 'payment_intent.succeeded', data: { object: pi({ amount_received: 2000 }) } }))
    expect(rpcCalls('add_extra_usage')[0]).toMatchObject({ p_cents: 2000 })
    db.rpc.mockClear()
    await POST(signed({ id: 'evt_pi_odd', type: 'payment_intent.succeeded', data: { object: pi({ metadata: { kind: 'extra_usage', publisher_id: 'user-1', extra_usage_cents: '7777' } }) } }))
    expect(rpcCalls('add_extra_usage')).toHaveLength(0)
  })

  it('credits an auto-reload top-up and marks its attempt succeeded', async () => {
    await POST(signed({
      id: 'evt_pi_reload',
      type: 'payment_intent.succeeded',
      data: { object: pi({ id: 'pi_r', amount_received: 2000, metadata: { kind: 'auto_reload', publisher_id: 'user-1', attempt_id: 'att-1', extra_usage_cents: '2000' } }) },
    }))
    expect(rpcCalls('add_extra_usage')[0]).toMatchObject({ p_source: 'auto_reload', p_cents: 2000, p_stripe_payment_id: 'pi_r' })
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
  it('removes the unspent part of a refunded extra-usage payment (cumulative amount)', async () => {
    db.rpc.mockImplementation(async (fn: string) => (fn === 'reverse_extra_usage'
      ? { data: { found: true, publisher_id: 'user-1', removed: 2000, short: 0 }, error: null }
      : { data: null, error: null }))
    await POST(signed({ id: 'evt_refund', type: 'charge.refunded', data: { object: { object: 'charge', id: 'ch_1', payment_intent: 'pi_1', amount_refunded: 2000 } } }))
    expect(rpcCalls('reverse_extra_usage')).toEqual([{ p_stripe_payment_id: 'pi_1', p_total_cents: 2000, p_reason: 'Extra usage refunded' }])
    expect(reportOpsAlert).not.toHaveBeenCalled()
  })

  it('alerts when the refunded usage was already spent', async () => {
    db.rpc.mockImplementation(async (fn: string) => (fn === 'reverse_extra_usage'
      ? { data: { found: true, publisher_id: 'user-1', removed: 500, short: 1500 }, error: null }
      : { data: null, error: null }))
    await POST(signed({ id: 'evt_refund2', type: 'charge.refunded', data: { object: { object: 'charge', id: 'ch_2', payment_intent: 'pi_2', amount_refunded: 2000 } } }))
    expect(reportOpsAlert).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: 'billing_extra_usage_refund_after_use', dedupeKey: 'ch_2' }))
  })

  it('reverses a disputed extra-usage payment and always alerts on a dispute', async () => {
    db.rpc.mockImplementation(async (fn: string) => (fn === 'reverse_extra_usage'
      ? { data: { found: false }, error: null }
      : { data: null, error: null }))
    retrieveCharge.mockResolvedValue({ id: 'ch_9', amount_refunded: 1000 })
    await POST(signed({ id: 'evt_dispute', type: 'charge.dispute.created', data: { object: { object: 'dispute', id: 'dp_1', charge: 'ch_9', payment_intent: 'pi_plan', amount: 4000 } } }))
    // Cumulative: $10 already refunded + the $40 dispute.
    expect(rpcCalls('reverse_extra_usage')[0]).toMatchObject({ p_stripe_payment_id: 'pi_plan', p_total_cents: 5000 })
    expect(reportOpsAlert).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: 'billing_dispute', dedupeKey: 'dp_1' }))
  })

  it('alerts (and does not fail the webhook) when a purchase only partly fits under the ceiling', async () => {
    db.rpc.mockImplementation(async (fn: string) => (fn === 'add_extra_usage' ? { data: -3, error: null } : { data: null, error: null }))
    const res = await POST(signed({ id: 'evt_pi_cap', type: 'payment_intent.succeeded', data: { object: {
      object: 'payment_intent', id: 'pi_cap', created: 1, amount_received: 50000, status: 'succeeded',
      metadata: { kind: 'extra_usage', publisher_id: 'user-1', extra_usage_cents: '50000' },
    } } }))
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
