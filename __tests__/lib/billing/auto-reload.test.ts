/**
 * ENG-1143 — the auto-reload processor (billing cron): idempotent off-session top-ups, and
 * auto-reload switched off with a reason on any failure.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { runAutoReloads } from '@/lib/billing/auto-reload'

const NOW = new Date().toISOString()

interface Write { table: string; payload: Record<string, unknown> }
let writes: Write[]
let pending: Array<Record<string, unknown>>
let billing: Record<string, unknown> | null
const rpc = vi.fn()

function service() {
  return {
    rpc,
    from: (name: string) => {
      let op = 'select'
      let payload: Record<string, unknown> = {}
      let statusFilter: unknown
      const builder: Record<string, unknown> = {}
      for (const m of ['select', 'eq', 'neq', 'lt', 'order', 'limit', 'range', 'in', 'gte', 'is']) {
        builder[m] = vi.fn((...args: unknown[]) => {
          if (m === 'eq' && args[0] === 'status') statusFilter = args[1]
          return builder
        })
      }
      builder.update = vi.fn((p: Record<string, unknown>) => { op = 'update'; payload = p; writes.push({ table: name, payload: p }); return builder })
      builder.maybeSingle = vi.fn(async () => ({ data: name === 'billing_subscriptions' ? billing : null, error: null }))
      builder.then = (resolve: (v: unknown) => unknown) => {
        if (op === 'update') return resolve({ data: null, error: null })
        if (name === 'billing_subscriptions') return resolve({ data: [{ publisher_id: 'user-1' }], error: null })
        if (name === 'auto_reload_attempts') return resolve({ data: statusFilter === 'pending' ? pending : [], error: null })
        void payload
        return resolve({ data: [], error: null })
      }
      return builder
    },
  }
}

const createIntent = vi.fn()
const cancelIntent = vi.fn()
function stripe() {
  return {
    subscriptions: { retrieve: vi.fn(async () => ({ default_payment_method: 'pm_card' })) },
    customers: { retrieve: vi.fn(async () => ({ invoice_settings: { default_payment_method: null } })) },
    paymentMethods: { list: vi.fn(async () => ({ data: [] })) },
    paymentIntents: { create: createIntent, cancel: cancelIntent, retrieve: vi.fn() },
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  writes = []
  pending = [{ id: 'att-1', publisher_id: 'user-1', amount_cents: 2000, status: 'pending', payment_intent_id: null, created_at: NOW, updated_at: NOW }]
  billing = { stripe_customer_id: 'cus_1', subscription_id: 'sub_1', auto_reload_enabled: true, plan_state: 'active' }
  rpc.mockImplementation(async (fn: string) => (fn === 'auto_reload_maybe_enqueue' ? { data: 'att-1', error: null } : { data: 4000, error: null }))
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

describe('runAutoReloads', () => {
  it('asks SQL who is due, then charges $20 off-session with the attempt id as the idempotency key and credits it', async () => {
    createIntent.mockResolvedValue({ id: 'pi_1', status: 'succeeded', amount_received: 2000, created: 1_760_000_000 })
    const summary = await runAutoReloads(stripe() as never, service() as never)

    expect(rpc).toHaveBeenCalledWith('auto_reload_maybe_enqueue', { p_publisher_id: 'user-1' })
    expect(createIntent).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 2000, currency: 'usd', customer: 'cus_1', payment_method: 'pm_card', off_session: true, confirm: true, metadata: expect.objectContaining({ kind: 'auto_reload', attempt_id: 'att-1' }) }),
      { idempotencyKey: 'a47-auto-reload-att-1' },
    )
    expect(rpc).toHaveBeenCalledWith('add_extra_usage', expect.objectContaining({ p_cents: 2000, p_stripe_payment_id: 'pi_1', p_source: 'auto_reload' }))
    expect(writes.at(-1)).toMatchObject({ table: 'auto_reload_attempts', payload: { status: 'succeeded' } })
    expect(summary).toMatchObject({ queued: 1, sent: 1, succeeded: 1, failed: 0 })
  })

  it('turns auto-reload off with the decline reason when the card is declined', async () => {
    createIntent.mockRejectedValue(Object.assign(new Error('Your card was declined.'), { type: 'StripeCardError', raw: { payment_intent: { id: 'pi_d' } } }))
    const summary = await runAutoReloads(stripe() as never, service() as never)
    expect(writes.find((w) => w.table === 'billing_subscriptions')?.payload).toMatchObject({
      auto_reload_enabled: false,
      auto_reload_disabled_reason: 'Auto-reload payment failed: Your card was declined.',
    })
    expect(rpc).not.toHaveBeenCalledWith('add_extra_usage', expect.anything())
    expect(summary.failed).toBe(1)
  })

  it('cancels and stops when the bank asks to confirm (an off-session payment cannot)', async () => {
    createIntent.mockResolvedValue({ id: 'pi_a', status: 'requires_action', amount_received: 0, created: 1 })
    await runAutoReloads(stripe() as never, service() as never)
    expect(cancelIntent).toHaveBeenCalledWith('pi_a')
    expect(writes.find((w) => w.table === 'billing_subscriptions')?.payload).toMatchObject({ auto_reload_enabled: false })
  })

  it('leaves the attempt pending on an unknown outcome (network error) so the same key is retried', async () => {
    createIntent.mockRejectedValue(Object.assign(new Error('socket hang up'), { type: 'StripeConnectionError' }))
    const summary = await runAutoReloads(stripe() as never, service() as never)
    expect(writes.filter((w) => w.table === 'auto_reload_attempts')).toHaveLength(0)
    expect(writes.filter((w) => w.table === 'billing_subscriptions')).toHaveLength(0)
    expect(summary.sent).toBe(0)
  })

  it('does not charge when auto-reload was switched off after the attempt was queued', async () => {
    billing = { stripe_customer_id: 'cus_1', subscription_id: 'sub_1', auto_reload_enabled: false, plan_state: 'active' }
    await runAutoReloads(stripe() as never, service() as never)
    expect(createIntent).not.toHaveBeenCalled()
    expect(writes.at(-1)).toMatchObject({ table: 'auto_reload_attempts', payload: { status: 'failed' } })
  })

  it('does not charge when the plan is no longer active (paused or cancelled since it was queued)', async () => {
    billing = { stripe_customer_id: 'cus_1', subscription_id: 'sub_1', auto_reload_enabled: true, plan_state: 'paused' }
    await runAutoReloads(stripe() as never, service() as never)
    expect(createIntent).not.toHaveBeenCalled()
    expect(writes.at(-1)).toMatchObject({ table: 'auto_reload_attempts', payload: { status: 'failed' } })
  })
})
