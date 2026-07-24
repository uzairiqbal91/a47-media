import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: vi.fn(async () => ({})),
}))

import { POST } from './route'

describe('Post for Me webhook authentication and envelope', () => {
  beforeEach(() => {
    process.env.POSTFORME_WEBHOOK_SECRET = 'test-webhook-secret'
  })

  afterEach(() => {
    delete process.env.POSTFORME_WEBHOOK_SECRET
    vi.restoreAllMocks()
  })

  it('accepts the documented shared-secret header and event_type envelope', async () => {
    const req = new NextRequest('https://example.com/api/social/webhook', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'Post-For-Me-Webhook-Secret': 'test-webhook-secret',
      },
      body: JSON.stringify({ event_type: 'future.event', data: { id: 'event-1' } }),
    })

    const response = await POST(req)
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ received: true })
  })

  it('rejects an invalid shared secret', async () => {
    const req = new NextRequest('https://example.com/api/social/webhook', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'Post-For-Me-Webhook-Secret': 'wrong-secret',
      },
      body: JSON.stringify({ event_type: 'future.event', data: { id: 'event-1' } }),
    })

    const response = await POST(req)
    expect(response.status).toBe(401)
  })

  it('fails closed when no webhook secret is configured', async () => {
    delete process.env.POSTFORME_WEBHOOK_SECRET
    const req = new NextRequest('https://example.com/api/social/webhook', {
      method: 'POST',
      body: JSON.stringify({ event_type: 'future.event', data: {} }),
    })

    const response = await POST(req)
    expect(response.status).toBe(503)
  })
})
