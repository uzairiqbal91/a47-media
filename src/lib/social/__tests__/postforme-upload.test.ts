import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMediaUpload, createPost, uploadToSignedUrl, type PostForMeError } from '@/lib/social/postforme-client'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('post for me upload', () => {
  it('sends no filename or content type, because that endpoint has no request body', async () => {
    vi.stubEnv('POSTFORME_API_KEY', 'unit-test')
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      media_url: 'https://cdn.postforme.dev/media/1',
      upload_url: 'https://uploads.example/put/1',
    }), { status: 200, headers: { 'content-type': 'application/json' } }))

    await createMediaUpload()

    expect(fetchSpy).toHaveBeenCalledTimes(1)
    const [url, init] = fetchSpy.mock.calls[0] ?? []
    expect(url).toBe('https://api.postforme.dev/v1/media/create-upload-url')
    expect(init?.method).toBe('POST')
    expect(init?.body).toBeUndefined()
  })

  it('puts the bytes over https and refuses a redirect', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 200 }))
    await uploadToSignedUrl('https://uploads.example/put/1', new Uint8Array([1, 2, 3]), 'image/jpeg')
    const init = fetchSpy.mock.calls[0]?.[1]
    expect(init?.method).toBe('PUT')
    expect(init?.redirect).toBe('error')
    expect(init?.signal).toBeInstanceOf(AbortSignal)
    expect(fetchSpy).toHaveBeenCalledTimes(1)

    await expect(uploadToSignedUrl('http://uploads.example/put/1', new Uint8Array([1]), 'image/jpeg')).rejects.toThrow(
      'Cannot prepare media: storage path is missing',
    )
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('keeps the vendor detail on the error and redacts a signature in either form', async () => {
    vi.stubEnv('POSTFORME_API_KEY', 'unit-test')
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      message: 'Invalid Request X-Amz-Signature: supersecretvalue',
      error: ['aspect ratio 0.75 https://bucket.example/a.png?X-Amz-Signature=supersecretvalue'],
    }), { status: 400, headers: { 'content-type': 'application/json' } }))

    const failed = await createPost({ caption: 'Hi', social_accounts: ['acct'] }).then(
      () => null,
      (error: Error & { pfmError?: PostForMeError }) => error,
    )
    expect(failed?.message).toContain('X-Amz-Signature: [redacted]')
    expect(failed?.message).not.toContain('supersecretvalue')
    expect(failed?.pfmError?.details).toEqual(['aspect ratio 0.75 https://bucket.example/a.png'])
    expect(JSON.stringify(failed)).not.toContain('supersecretvalue')
  })
})
