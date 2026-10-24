import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./tos-client', () => ({ getTosClient: vi.fn(), buildTosPublicUrl: vi.fn() }))

import { downloadAndUploadVideo, isAlreadyStoredError, VIDEO_TOO_LARGE_REASON } from './upload-video'

const exists = Object.assign(new Error('The resource already exists'), { statusCode: '409' })

function storage(results: Array<{ error: Error | null }>) {
  const upload = vi.fn(async () => results.shift() ?? { error: null })
  return { client: { storage: { from: () => ({ upload }) } }, upload }
}

const params = { videoUrl: 'https://cdn.example/v.mp4', publisherId: 'u1', rowId: 'v1' }

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://x.supabase.co'
  delete process.env.VIDEO_STORAGE_PROVIDER
  vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), {
    status: 200,
    headers: { 'content-type': 'video/mp4' },
  })))
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('isAlreadyStoredError', () => {
  it('spots the storage refusal for a path that is taken', () => {
    expect(isAlreadyStoredError(exists)).toBe(true)
    expect(isAlreadyStoredError(new Error('Bucket not found'))).toBe(false)
    expect(isAlreadyStoredError(undefined)).toBe(false)
  })
})

describe('downloadAndUploadVideo replaceExisting (ENG-1497)', () => {
  it('replaces a file already at the path from the one download', async () => {
    const { client, upload } = storage([{ error: exists }, { error: null }])
    const replaceExisting = vi.fn(async () => true)

    const result = await downloadAndUploadVideo({ ...params, serviceClient: client as never, replaceExisting })

    expect(result).toMatchObject({ ok: true, storagePath: 'u1/v1.mp4', fileSizeBytes: 3 })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(replaceExisting).toHaveBeenCalledTimes(1)
    expect(upload.mock.calls.map((call) => (call as unknown[])[2])).toEqual([
      expect.objectContaining({ upsert: false }),
      expect.objectContaining({ upsert: true }),
    ])
  })

  it('keeps the existing file when told not to replace it', async () => {
    const { client, upload } = storage([{ error: exists }])

    await expect(downloadAndUploadVideo({
      ...params,
      serviceClient: client as never,
      replaceExisting: async () => false,
    })).rejects.toThrow('already exists')
    expect(upload).toHaveBeenCalledTimes(1)
  })

  it('never replaces a file for a caller that did not ask', async () => {
    const { client, upload } = storage([{ error: exists }])

    await expect(downloadAndUploadVideo({ ...params, serviceClient: client as never })).rejects.toThrow('already exists')
    expect(upload).toHaveBeenCalledTimes(1)
  })

  it('does not ask about other upload errors', async () => {
    const { client } = storage([{ error: new Error('Bucket not found') }])
    const replaceExisting = vi.fn(async () => true)

    await expect(downloadAndUploadVideo({ ...params, serviceClient: client as never, replaceExisting }))
      .rejects.toThrow('Bucket not found')
    expect(replaceExisting).not.toHaveBeenCalled()
  })
})

describe('downloadAndUploadVideo size limit (ENG-1521)', () => {
  const MB = 1024 * 1024

  function video(bytes: number, declared: number | null) {
    const arrayBuffer = vi.fn(async () => new ArrayBuffer(bytes))
    const headers = new Headers({ 'content-type': 'video/mp4' })
    if (declared !== null) headers.set('content-length', String(declared))
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, headers, arrayBuffer })))
    return arrayBuffer
  }

  it('saves a 150 MB video', async () => {
    video(150 * MB, 150 * MB)
    const { client, upload } = storage([{ error: null }])

    const result = await downloadAndUploadVideo({ ...params, serviceClient: client as never })

    expect(result).toMatchObject({ ok: true, storagePath: 'u1/v1.mp4', fileSizeBytes: 150 * MB })
    expect(upload).toHaveBeenCalledTimes(1)
  })

  it('refuses a 250 MB video before downloading it', async () => {
    const arrayBuffer = video(0, 250 * MB)
    const { client, upload } = storage([])

    const result = await downloadAndUploadVideo({ ...params, serviceClient: client as never })

    expect(result).toEqual({ ok: false, reason: 'Video file too large (>200MB)' })
    expect(VIDEO_TOO_LARGE_REASON).toBe('Video file too large (>200MB)')
    expect(arrayBuffer).not.toHaveBeenCalled()
    expect(upload).not.toHaveBeenCalled()
  })

  it('refuses a video over 200 MB that did not say its size', async () => {
    video(200 * MB + 1, null)
    const { client, upload } = storage([])

    const result = await downloadAndUploadVideo({ ...params, serviceClient: client as never })

    expect(result).toEqual({ ok: false, reason: VIDEO_TOO_LARGE_REASON })
    expect(upload).not.toHaveBeenCalled()
  })
})
