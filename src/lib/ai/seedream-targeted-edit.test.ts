import { afterEach, describe, expect, it, vi } from 'vitest'

const service = vi.hoisted(() => ({ createServiceClient: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: service.createServiceClient }))

import { SEEDREAM_ENDPOINT, SEEDREAM_PRO_MODEL } from './ai-image-models'
import {
  requireSeedreamTargetedEditApiKey,
  seedreamEditSourceForVendor,
  SeedreamTargetedEditError,
  submitSeedreamTargetedEdit,
} from './seedream-targeted-edit'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('submitSeedreamTargetedEdit', () => {
  it('fails before a queue can reserve credits when BytePlus is not configured', () => {
    expect(() => requireSeedreamTargetedEditApiKey({})).toThrow('Seedream targeted editing is not configured')
  })

  it('calls only Seedream 5.0 Pro with one reference image and no automatic retry', async () => {
    vi.stubEnv('BYTEPLUS_MODELARK_API_KEY', 'test-key')
    const fetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({
      model: SEEDREAM_PRO_MODEL,
      data: [{ url: 'https://result.bytepluses.com/edit.png' }],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
    vi.stubGlobal('fetch', fetch)

    const result = await submitSeedreamTargetedEdit({
      vendorSourceUrl: 'https://source.bytepluses.com/source.png',
      prompt: 'Replace Image 1 <point>500 500</point> with a red notebook.',
      size: '2K',
    })

    expect(result.url).toBe('https://result.bytepluses.com/edit.png')
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledWith(SEEDREAM_ENDPOINT, expect.objectContaining({
      method: 'POST',
      headers: expect.objectContaining({ Authorization: 'Bearer test-key' }),
    }))
    const request = JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))
    expect(request).toMatchObject({
      model: SEEDREAM_PRO_MODEL,
      image: 'https://source.bytepluses.com/source.png',
      size: '2K',
      response_format: 'url',
      output_format: 'png',
      watermark: false,
    })
  })

  it('classifies a definitive provider policy rejection as rejected', async () => {
    vi.stubEnv('BYTEPLUS_MODELARK_API_KEY', 'test-key')
    vi.stubGlobal('fetch', vi.fn(async () => new Response('PolicyViolation', { status: 400 })))

    await expect(submitSeedreamTargetedEdit({
      vendorSourceUrl: 'https://source.bytepluses.com/source.png',
      prompt: 'Localized edit',
      size: '2K',
    })).rejects.toMatchObject({ outcome: 'rejected' } satisfies Partial<SeedreamTargetedEditError>)
  })

  it('classifies a timeout or server response as unknown so credits are not auto-refunded', async () => {
    vi.stubEnv('BYTEPLUS_MODELARK_API_KEY', 'test-key')
    vi.stubGlobal('fetch', vi.fn(async () => new Response('Unavailable', { status: 503 })))

    await expect(submitSeedreamTargetedEdit({
      vendorSourceUrl: 'https://source.bytepluses.com/source.png',
      prompt: 'Localized edit',
      size: '2K',
    })).rejects.toMatchObject({ outcome: 'unknown' } satisfies Partial<SeedreamTargetedEditError>)
  })

  it('rejects a successful response that points outside the image host allowlist', async () => {
    vi.stubEnv('BYTEPLUS_MODELARK_API_KEY', 'test-key')
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      data: [{ url: 'https://untrusted.example/edit.png' }],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })))

    await expect(submitSeedreamTargetedEdit({
      vendorSourceUrl: 'https://source.bytepluses.com/source.png',
      prompt: 'Localized edit',
      size: '2K',
    })).rejects.toMatchObject({ outcome: 'unknown' } satisfies Partial<SeedreamTargetedEditError>)
  })

  describe('ENG-588: a slide stored in A47', () => {
    const SLIDE = 'https://proj.supabase.co/storage/v1/object/public/A47/CarouselVariants/run-1/v-1/slide-2.png'
    const signer = (rows: unknown, error: unknown = null) => service.createServiceClient.mockResolvedValue({
      storage: { from: vi.fn(() => ({ createSignedUrls: vi.fn(async () => ({ data: rows, error })) })) },
    })

    it('sends Seedream a signed link, never the stored public one', async () => {
      vi.stubEnv('BYTEPLUS_MODELARK_API_KEY', 'test-key')
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://proj.supabase.co')
      signer([{ path: 'CarouselVariants/run-1/v-1/slide-2.png', signedUrl: 'https://proj.supabase.co/storage/v1/object/sign/A47/CarouselVariants/run-1/v-1/slide-2.png?token=a.b.c', error: null }])
      const fetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({
        data: [{ url: 'https://result.bytepluses.com/edit.png' }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
      vi.stubGlobal('fetch', fetch)

      await submitSeedreamTargetedEdit({ vendorSourceUrl: await seedreamEditSourceForVendor(SLIDE), prompt: 'Localized edit', size: '2K' })

      const request = JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))
      expect(request.image).toBe('https://proj.supabase.co/storage/v1/object/sign/A47/CarouselVariants/run-1/v-1/slide-2.png?token=a.b.c')
    })

    it('a link that cannot be signed sends nothing and is REJECTED (reservation released), never "unknown"', async () => {
      vi.stubEnv('BYTEPLUS_MODELARK_API_KEY', 'test-key')
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://proj.supabase.co')
      signer(null, { message: 'storage down' })
      const fetch = vi.fn()
      vi.stubGlobal('fetch', fetch)

      await expect(seedreamEditSourceForVendor(SLIDE))
        .rejects.toMatchObject({ outcome: 'rejected', name: 'SeedreamTargetedEditError' })
      expect(fetch).not.toHaveBeenCalled()
    })
  })
})
