import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./tos-client', () => ({ getTosClient: vi.fn(), buildTosPublicUrl: vi.fn() }))

import { downloadAndUploadVideo, isAlreadyStoredError } from './upload-video'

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
