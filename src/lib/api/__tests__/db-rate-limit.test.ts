import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), createServiceClient: vi.fn() }))

vi.mock('@/lib/supabase/server', () => ({ createServiceClient: mocks.createServiceClient }))

import { checkDbRateLimit, rateLimitedResponse } from '../db-rate-limit'

const WINDOWS = [
  { windowSeconds: 60, max: 20 },
  { windowSeconds: 86_400, max: 200 },
]

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  mocks.createServiceClient.mockResolvedValue({ rpc: mocks.rpc })
  mocks.rpc.mockResolvedValue({ data: { allowed: true, count: 1, retry_after_seconds: 30 }, error: null })
})

describe('checkDbRateLimit', () => {
  it('counts every window and allows when all have room', async () => {
    await expect(checkDbRateLimit('enhance-image:u1', WINDOWS)).resolves.toEqual({ allowed: true })
    expect(mocks.rpc).toHaveBeenCalledTimes(2)
    expect(mocks.rpc).toHaveBeenNthCalledWith(1, 'rate_limit_hit', { p_key: 'enhance-image:u1', p_window_seconds: 60, p_max: 20 })
    expect(mocks.rpc).toHaveBeenNthCalledWith(2, 'rate_limit_hit', { p_key: 'enhance-image:u1', p_window_seconds: 86_400, p_max: 200 })
  })

  it('stops at the first full window and reports when to retry', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: { allowed: false, count: 21, retry_after_seconds: 17 }, error: null })
    await expect(checkDbRateLimit('k', WINDOWS)).resolves.toEqual({ allowed: false, retryAfterSec: 17, window: WINDOWS[0] })
    expect(mocks.rpc).toHaveBeenCalledTimes(1)
  })

  it('fails open when the database returns an error', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: 'function does not exist' } })
    await expect(checkDbRateLimit('k', WINDOWS)).resolves.toEqual({ allowed: true })
    expect(console.error).toHaveBeenCalled()
  })

  it('fails open when the call throws', async () => {
    mocks.rpc.mockRejectedValueOnce(new Error('network down'))
    await expect(checkDbRateLimit('k', WINDOWS)).resolves.toEqual({ allowed: true })
    expect(console.error).toHaveBeenCalled()
  })

  it('fails open when the service client cannot be made', async () => {
    mocks.createServiceClient.mockRejectedValueOnce(new Error('no env'))
    await expect(checkDbRateLimit('k', WINDOWS)).resolves.toEqual({ allowed: true })
  })

  it('fails open on an answer it does not understand', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: null })
    await expect(checkDbRateLimit('k', WINDOWS)).resolves.toEqual({ allowed: true })
    expect(console.error).toHaveBeenCalled()
  })
})

describe('rateLimitedResponse', () => {
  it('is a 429 with Retry-After and an error message', async () => {
    const response = rateLimitedResponse(42, 'Slow down')
    expect(response.status).toBe(429)
    expect(response.headers.get('Retry-After')).toBe('42')
    await expect(response.json()).resolves.toEqual({ error: 'Slow down' })
  })
})
