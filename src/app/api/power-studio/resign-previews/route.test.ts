import { describe, expect, it, vi } from 'vitest'
import { POST } from './route'

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: 'user-1' } }, error: null }),
    },
  })),
  createServiceClient: vi.fn(async () => ({})),
}))

vi.mock('@/lib/storage/studio-signed-playback', async () => {
  const actual = await vi.importActual<typeof import('@/lib/storage/studio-signed-playback')>(
    '@/lib/storage/studio-signed-playback',
  )
  return {
    ...actual,
    studioSignedResponseUrl: vi.fn(async (_service, bucket: string, path: string) => {
      return `https://signed.test/${bucket}/${path}?token=fresh`
    }),
  }
})

describe('POST /api/power-studio/resign-previews', () => {
  it('returns fresh signed URLs for owned Studio objects', async () => {
    const durable =
      'https://proj.supabase.co/storage/v1/object/public/ai-generated-images/user-1/ref_1.jpg'
    const res = await POST(
      new Request('http://localhost/api/power-studio/resign-previews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ urls: [durable] }),
      }) as never,
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as { urls: Record<string, string> }
    expect(body.urls[durable]).toContain('signed.test/ai-generated-images/user-1/ref_1.jpg')
  })

  it('skips URLs owned by someone else', async () => {
    const other =
      'https://proj.supabase.co/storage/v1/object/public/ai-generated-images/other/ref_1.jpg'
    const res = await POST(
      new Request('http://localhost/api/power-studio/resign-previews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ urls: [other] }),
      }) as never,
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as { urls: Record<string, string> }
    expect(body.urls).toEqual({})
  })
})
