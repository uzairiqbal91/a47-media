import { afterEach, describe, expect, it, vi } from 'vitest'

import { SEEDREAM_ENDPOINT, SEEDREAM_PRO_MODEL } from './ai-image-models'
import {
  requireSeedreamTargetedEditApiKey,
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
      sourceUrl: 'https://source.bytepluses.com/source.png',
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
      sourceUrl: 'https://source.bytepluses.com/source.png',
      prompt: 'Localized edit',
      size: '2K',
    })).rejects.toMatchObject({ outcome: 'rejected' } satisfies Partial<SeedreamTargetedEditError>)
  })

  it('classifies a timeout or server response as unknown so credits are not auto-refunded', async () => {
    vi.stubEnv('BYTEPLUS_MODELARK_API_KEY', 'test-key')
    vi.stubGlobal('fetch', vi.fn(async () => new Response('Unavailable', { status: 503 })))

    await expect(submitSeedreamTargetedEdit({
      sourceUrl: 'https://source.bytepluses.com/source.png',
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
      sourceUrl: 'https://source.bytepluses.com/source.png',
      prompt: 'Localized edit',
      size: '2K',
    })).rejects.toMatchObject({ outcome: 'unknown' } satisfies Partial<SeedreamTargetedEditError>)
  })
})
