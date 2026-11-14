/**
 * @vitest-environment node
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const createServiceClient = vi.fn()
const runDueAutoChecks = vi.fn()
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: () => createServiceClient() }))
vi.mock('@/lib/ads/auto-check-live', () => ({ liveAutoCheckDeps: () => ({}) }))
vi.mock('@/lib/ads/auto-check-ad', async (original) => ({
  ...(await original<typeof import('@/lib/ads/auto-check-ad')>()),
  runDueAutoChecks: (...args: unknown[]) => runDueAutoChecks(...args),
}))

import { GET } from './route'

const request = (auth = 'Bearer secret') => new Request('https://x/api/internal/ad-auto-check', { headers: { authorization: auth } })

describe('/api/internal/ad-auto-check', () => {
  beforeEach(() => {
    process.env.CRON_SECRET = 'secret'
    createServiceClient.mockReset()
    runDueAutoChecks.mockReset()
  })
  afterEach(() => {
    delete process.env.AD_AUTO_CHECK_ENABLED
  })

  it('refuses a call without the cron secret', async () => {
    process.env.AD_AUTO_CHECK_ENABLED = 'remake'
    expect((await GET(request('Bearer wrong'))).status).toBe(401)
    expect(runDueAutoChecks).not.toHaveBeenCalled()
  })

  it('does nothing while AD_AUTO_CHECK_ENABLED is unset (off by default)', async () => {
    const response = await GET(request())
    expect(await response.json()).toEqual({ idle: true, off: true })
    expect(createServiceClient).not.toHaveBeenCalled()
    expect(runDueAutoChecks).not.toHaveBeenCalled()
  })

  it.each(['check', 'remake'])('runs the due ads when it is %s', async (mode) => {
    process.env.AD_AUTO_CHECK_ENABLED = mode
    createServiceClient.mockResolvedValue({})
    runDueAutoChecks.mockResolvedValue(['passed'])
    expect(await (await GET(request())).json()).toEqual({ idle: false, outcomes: ['passed'] })
  })

  it('answers idle while the table is missing', async () => {
    process.env.AD_AUTO_CHECK_ENABLED = 'check'
    createServiceClient.mockResolvedValue({})
    runDueAutoChecks.mockResolvedValue('missing')
    const response = await GET(request())
    expect(response.status).toBe(200)
    expect((await response.json()).idle).toBe(true)
  })
})
