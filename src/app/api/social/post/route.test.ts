/** ENG-588 — a signed picture link copied into the composer is posted as its stored public pointer. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const preparePublish = vi.hoisted(() => vi.fn())

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'user-1' } } }) } }),
  createServiceClient: async () => ({}),
}))
vi.mock('@/lib/workspace/mc-capability-gates', () => ({ forbidIfExternal: async () => null }))
vi.mock('@/lib/social/publish-headless', () => ({ preparePublish, submitPublish: vi.fn() }))

import { POST } from './route'

const ORIGIN = 'https://proj.supabase.co'

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', ORIGIN)
  preparePublish.mockReset()
  preparePublish.mockResolvedValue({ ok: false, http: { status: 409, body: { error: 'stop here' } } })
})
afterEach(() => vi.unstubAllEnvs())

describe('POST /api/social/post — ENG-588', () => {
  it('hands the publisher the stored public link, never a token', async () => {
    const signed = `${ORIGIN}/storage/v1/object/sign/hero-images/run-1/hero-v1.png?token=eyJ.abc.def`
    const req = { json: async () => ({ contentOutputId: 'co-1', platform: 'linkedin', payload: { text: `Read this ${signed}, then share.` } }) } as never
    const res = await POST(req)
    expect(res.status).toBe(409)
    const payload = preparePublish.mock.calls[0][1].payload as { text: string }
    expect(payload.text).toBe(`Read this ${ORIGIN}/storage/v1/object/public/hero-images/run-1/hero-v1.png, then share.`)
  })
})
