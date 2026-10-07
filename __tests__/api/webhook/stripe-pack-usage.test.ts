/**
 * ENG-1142 (a): a credit pack, still sold until pricing step 4, buys EXTRA usage in US cents at
 * the old-balance rate — pack credits × 15 — through the idempotent `add_credits` RPC. The
 * session metadata keeps the pack's credits; the payment-intent idempotency is unchanged.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
  createServiceClient: vi.fn(),
}))

const constructEvent = vi.fn()
vi.mock('@/lib/stripe', () => ({
  getStripe: vi.fn(() => ({ webhooks: { constructEvent } })),
  getStripePriceId: vi.fn(),
}))

import { createServiceClient } from '@/lib/supabase/server'
import { POST } from '@/app/api/webhook/stripe/route'
import { CENTS_PER_OLD_CREDIT } from '@/lib/usage/prices'

const rpc = vi.fn()
const marker = vi.fn()

function serviceClient() {
  return {
    rpc,
    from: vi.fn(() => ({
      select: vi.fn(() => ({ eq: vi.fn(() => ({ maybeSingle: marker })) })),
    })),
  }
}

function completedSession(metadata: Record<string, string>, paymentIntent: string | null = 'pi_123') {
  return {
    type: 'checkout.session.completed',
    data: {
      object: {
        id: 'cs_abc',
        payment_status: 'paid',
        payment_intent: paymentIntent,
        metadata,
      },
    },
  }
}

function webhookRequest(): Request {
  return new Request('http://localhost/api/webhook/stripe', {
    method: 'POST',
    headers: { 'stripe-signature': 'sig' },
    body: '{}',
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test'
  vi.mocked(createServiceClient).mockResolvedValue(serviceClient() as never)
  rpc.mockResolvedValue({ data: 900, error: null })
  // The database has been switched to cents (the ×15 conversion ran).
  marker.mockResolvedValue({ data: { id: 'eng-1142-credits-x15' }, error: null })
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

describe('POST /api/webhook/stripe — pack purchase in usage cents', () => {
  it('adds pack credits × 15 cents of extra usage, keyed on the payment intent', async () => {
    constructEvent.mockReturnValue(completedSession({ publisher_id: 'user-1', credits: '60', tier_name: 'Starter' }))

    const res = await POST(webhookRequest())

    expect(res.status).toBe(200)
    expect(CENTS_PER_OLD_CREDIT).toBe(15)
    expect(rpc).toHaveBeenCalledTimes(1)
    expect(rpc).toHaveBeenCalledWith('add_credits', {
      p_publisher_id: 'user-1',
      p_amount: 900,
      p_description: 'Credit purchase: Starter',
      p_stripe_payment_id: 'pi_123',
    })
  })

  it('adds raw credits before the switch, so the ×15 conversion does not double them', async () => {
    constructEvent.mockReturnValue(completedSession({ publisher_id: 'user-1', credits: '60', tier_name: 'Starter' }))
    marker.mockResolvedValue({ data: null, error: null })

    const res = await POST(webhookRequest())

    expect(res.status).toBe(200)
    expect(rpc).toHaveBeenCalledWith('add_credits', expect.objectContaining({ p_amount: 60 }))
  })

  it('returns 500 when it cannot tell whether the database is switched', async () => {
    constructEvent.mockReturnValue(completedSession({ publisher_id: 'user-1', credits: '60', tier_name: 'Starter' }))
    marker.mockResolvedValue({ data: null, error: { message: 'down' } })

    const res = await POST(webhookRequest())

    expect(res.status).toBe(500)
    expect(rpc).not.toHaveBeenCalled()
  })

  it('treats a replayed payment (-1) as already processed, not an error', async () => {
    constructEvent.mockReturnValue(completedSession({ publisher_id: 'user-1', credits: '300', tier_name: 'Basic' }))
    rpc.mockResolvedValue({ data: -1, error: null })

    const res = await POST(webhookRequest())

    expect(res.status).toBe(200)
    expect(rpc).toHaveBeenCalledWith('add_credits', expect.objectContaining({ p_amount: 4500 }))
  })

  it('returns 500 so Stripe retries when add_credits fails', async () => {
    constructEvent.mockReturnValue(completedSession({ publisher_id: 'user-1', credits: '60', tier_name: 'Starter' }))
    rpc.mockResolvedValue({ data: null, error: { message: 'boom' } })

    const res = await POST(webhookRequest())

    expect(res.status).toBe(500)
  })

  it('ignores a session without pack credits', async () => {
    constructEvent.mockReturnValue(completedSession({ publisher_id: 'user-1' }))

    const res = await POST(webhookRequest())

    expect(res.status).toBe(200)
    expect(rpc).not.toHaveBeenCalled()
  })
})
