import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMediaUpload, createPost, uploadToSignedUrl, type PostForMeError } from '@/lib/social/postforme-client'
import { postingFailureForPerson } from '@/lib/social/vendor-media'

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

    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const failed = await createPost({ caption: 'Hi', social_accounts: ['acct'] }).then(
      () => null,
      (error: Error & { pfmError?: PostForMeError }) => error,
    )
    expect(failed?.message).toContain('X-Amz-Signature: [redacted]')
    expect(failed?.message).not.toContain('supersecretvalue')
    expect(failed?.pfmError?.status).toBe(400)
    expect(failed?.pfmError?.details).toEqual(['aspect ratio 0.75 https://bucket.example/a.png'])
    expect(JSON.stringify(failed)).not.toContain('supersecretvalue')
    expect(logged).toHaveBeenCalledWith('[postforme] non-OK response', expect.objectContaining({
      status: 400,
      body: expect.stringContaining('X-Amz-Signature: [redacted]'),
    }))
    expect(JSON.stringify(logged.mock.calls)).not.toContain('supersecretvalue')
  })

  it('reads the errors array Post for Me returns, including objects, and keeps hosts out of the reply', async () => {
    vi.stubEnv('POSTFORME_API_KEY', 'unit-test')
    const body = {
      statusCode: 400,
      message: 'Invalid Request',
      errors: [
        'note X-Amz-Signature: "supersecretvalue" leftover',
        'invalid media URL: https://proj.supabase.co/storage/v1/object/sign/A47/slide.png?token="supersecretvalue"',
        { message: 'caption is required', url: 'https://cdn.postforme.dev/media/1?X-Amz-Signature="supersecretvalue"' },
      ],
    }
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify(body), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    }))
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    const failed = await createPost({ caption: 'Hi', social_accounts: ['acct'] }).then(
      () => null,
      (error: Error & { pfmError?: PostForMeError }) => error,
    )

    expect(failed?.message).toBe('Post for Me API error: Invalid Request')
    expect(failed?.pfmError?.status).toBe(400)
    expect(failed?.pfmError?.details).toEqual([
      'note X-Amz-Signature: [redacted] leftover',
      'invalid media URL: https://proj.supabase.co/storage/v1/object/sign/A47/slide.png',
      'caption is required',
    ])
    const reply = postingFailureForPerson(failed?.message ?? '', {
      platform: 'instagram',
      hadMedia: true,
      noun: 'slides',
      details: failed?.pfmError?.details,
    })
    expect(reply).toBe('Instagram rejected the post: note X-Amz-Signature: [redacted] leftover; invalid media URL:; caption is required. Nothing was posted.')
    expect(reply).not.toMatch(/supabase|postforme|storage|slide\.png|supersecretvalue/)
    expect(logged).toHaveBeenCalledWith('[postforme] non-OK response', expect.objectContaining({ status: 400 }))
    const loggedBody = JSON.stringify(logged.mock.calls)
    expect(loggedBody).toContain('https://proj.supabase.co/storage/v1/object/sign/A47/slide.png')
    expect(loggedBody).toContain('X-Amz-Signature: [redacted]')
    expect(loggedBody).not.toContain('supersecretvalue')
  })

  it('reads an error object and a constraints object', async () => {
    vi.stubEnv('POSTFORME_API_KEY', 'unit-test')
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      message: 'Invalid Request',
      error: { message: 'invalid social accounts, not owned by user' },
      errors: [{ constraints: { isUrl: 'media url must be public' } }],
    }), { status: 400 }))

    const failed = await createPost({ caption: 'Hi', social_accounts: ['acct'] }).then(
      () => null,
      (error: Error & { pfmError?: PostForMeError }) => error,
    )

    expect(failed?.message).toBe('Post for Me API error: Invalid Request')
    expect(failed?.pfmError?.details).toEqual([
      'invalid social accounts, not owned by user',
      'media url must be public',
    ])
  })

  it('keeps child constraint messages and skips target and value', async () => {
    vi.stubEnv('POSTFORME_API_KEY', 'unit-test')
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      message: 'Invalid Request',
      errors: [{
        property: 'media',
        value: 'do-not-copy',
        target: { caption: 'do-not-copy' },
        constraints: { isUrl: 'parent must be public' },
        children: [{
          property: 'url',
          value: 'do-not-copy',
          constraints: { isString: 'child must be text' },
        }],
      }],
    }), { status: 400 }))

    const failed = await createPost({ caption: 'Hi', social_accounts: ['acct'] }).then(
      () => null,
      (error: Error & { pfmError?: PostForMeError }) => error,
    )

    expect(failed?.message).toBe('Post for Me API error: Invalid Request')
    expect(failed?.pfmError?.details).toEqual(['parent must be public', 'child must be text'])
    expect(JSON.stringify(failed?.pfmError?.details)).not.toContain('do-not-copy')
  })

  it('keeps the status when the body cannot be read, and does not retry a 400', async () => {
    vi.stubEnv('POSTFORME_API_KEY', 'unit-test')
    const response = new Response('ignored', { status: 400 })
    vi.spyOn(response, 'text').mockRejectedValue(new Error('body failed'))
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(response)

    const failed = await createPost({ caption: 'Hi', social_accounts: ['acct'] }).then(
      () => null,
      (error: Error & { pfmError?: PostForMeError }) => error,
    )

    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(failed?.pfmError?.status).toBe(400)
    expect(failed?.pfmError?.isAuthError).toBe(false)
    expect(failed?.message).toBe('Post for Me API error: HTTP 400')
  })

  it('treats 401 as an auth error and does not retry it', async () => {
    vi.stubEnv('POSTFORME_API_KEY', 'unit-test')
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      message: 'token has expired',
    }), { status: 401 }))

    const failed = await createPost({ caption: 'Hi', social_accounts: ['acct'] }).then(
      () => null,
      (error: Error & { pfmError?: PostForMeError }) => error,
    )

    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(failed?.pfmError).toMatchObject({ status: 401, isAuthError: true })
  })

  it('retries a 500 and does not retry a readable 400', async () => {
    vi.stubEnv('POSTFORME_API_KEY', 'unit-test')
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('busy', { status: 500 }))
    const pending = createPost({ caption: 'Hi', social_accounts: ['acct'] }).then(
      () => null,
      (error: Error & { pfmError?: PostForMeError }) => error,
    )
    await vi.waitFor(() => expect(fetchSpy.mock.calls.length).toBe(3), { timeout: 8_000 })
    const failed = await pending
    expect(failed?.pfmError?.status).toBe(500)

    fetchSpy.mockClear()
    fetchSpy.mockResolvedValue(new Response(JSON.stringify({ message: 'Invalid Request' }), { status: 400 }))
    await createPost({ caption: 'Hi', social_accounts: ['acct'] }).catch(() => undefined)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })
})
