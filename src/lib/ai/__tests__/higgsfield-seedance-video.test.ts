import { afterEach, describe, expect, it, vi } from 'vitest'

const submitGeneration = vi.hoisted(() => vi.fn(async () => ({ requestId: 'req-1', statusUrl: '', cancelUrl: '' })))
const assertLiveVendorCallsAllowed = vi.hoisted(() => vi.fn())

vi.mock('@/lib/studio/higgsfield-client', () => ({ submitGeneration }))
vi.mock('@/lib/ops/preview-vendor-safety', () => ({ assertLiveVendorCallsAllowed }))

import {
  higgsfieldCustomerCallbackUrl,
  higgsfieldCustomerWebhookAuth,
  submitHiggsfieldSeedanceFace,
} from '@/lib/ai/higgsfield-seedance-video'

const JOB = '11111111-1111-4111-8111-111111111111'
const ENV = ['HIGGSFIELD_API_KEY', 'PUBLIC_BASE_URL', 'NEXT_PUBLIC_APP_URL', 'VERCEL_URL'] as const
const previous: Partial<Record<(typeof ENV)[number], string | undefined>> = {}

afterEach(() => {
  for (const key of ENV) {
    const value = previous[key]
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

describe('higgsfield customer callback', () => {
  it('signs the job id and puts kind=video on the shared receiver', () => {
    for (const key of ENV) previous[key] = process.env[key]
    process.env.HIGGSFIELD_API_KEY = 'id:secret'
    process.env.PUBLIC_BASE_URL = 'https://app.example'
    delete process.env.NEXT_PUBLIC_APP_URL
    delete process.env.VERCEL_URL

    const url = new URL(higgsfieldCustomerCallbackUrl(JOB))
    expect(`${url.origin}${url.pathname}`).toBe('https://app.example/api/webhook/higgsfield')
    expect(url.searchParams.get('kind')).toBe('video')
    expect(url.searchParams.get('job')).toBe(JOB)
    const token = url.searchParams.get('token') ?? ''
    expect(higgsfieldCustomerWebhookAuth(JOB, token)).toBe('ok')
    expect(higgsfieldCustomerWebhookAuth(JOB, 'not-the-token')).toBe('reject')
    expect(higgsfieldCustomerWebhookAuth('22222222-2222-4222-8222-222222222222', token)).toBe('reject')
  })

  it('does not accept a token when the key is missing', () => {
    for (const key of ENV) previous[key] = process.env[key]
    delete process.env.HIGGSFIELD_API_KEY
    expect(higgsfieldCustomerWebhookAuth(JOB, 'abc')).toBe('missing-key')
    expect(() => higgsfieldCustomerCallbackUrl(JOB)).toThrow(/HIGGSFIELD_API_KEY/)
  })

  it('refuses to invent a callback host', () => {
    for (const key of ENV) previous[key] = process.env[key]
    process.env.HIGGSFIELD_API_KEY = 'id:secret'
    delete process.env.PUBLIC_BASE_URL
    delete process.env.NEXT_PUBLIC_APP_URL
    delete process.env.VERCEL_URL
    expect(() => higgsfieldCustomerCallbackUrl(JOB)).toThrow(/PUBLIC_BASE_URL/)
  })

  it('passes the callback through to the Seedance submit', async () => {
    const webhookUrl = 'https://app.example/api/webhook/higgsfield?job=1&token=abc&kind=video'
    await submitHiggsfieldSeedanceFace({
      model: 'seedance-2-5',
      prompt: 'a street',
      imageUrl: 'https://cdn.example/face.png',
      duration: 5,
      resolution: '1080p',
      webhookUrl,
    })
    expect(assertLiveVendorCallsAllowed).toHaveBeenCalledWith('higgsfield')
    expect(submitGeneration).toHaveBeenCalledWith(
      'bytedance/seedance-2.5/reference-to-video',
      expect.objectContaining({ resolution: '1080p', image_urls: ['https://cdn.example/face.png'] }),
      webhookUrl,
    )
  })
})
