import { describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import { runImageThumbnailBackfill } from './backfill-image-thumbnails'

const publisherId = '11111111-1111-4111-8111-111111111111'
const row = { id: '22222222-2222-4222-8222-222222222222', publisher_id: publisherId, storage_path: `${publisherId}/image.png`, image_url: null }
function clientFor(rows: typeof row[], active = true) {
  const query = { select: vi.fn(), eq: vi.fn(), is: vi.fn(), order: vi.fn(), gt: vi.fn(), limit: vi.fn(async () => ({ data: rows, error: null })), maybeSingle: vi.fn(async () => ({ data: active ? row : null, error: null })) }
  for (const method of ['select', 'eq', 'is', 'order', 'gt'] as const) query[method].mockReturnValue(query)
  const storage = { createSignedUrls: vi.fn(async () => ({ data: [], error: null })), info: vi.fn(), download: vi.fn(), upload: vi.fn().mockResolvedValue({ error: null }) }
  return { client: { from: vi.fn(() => query), storage: { from: vi.fn(() => storage) } }, query, storage }
}

describe('stored thumbnail backfill', () => {
  it('is read-only by default and excludes foreign owner paths even with a service client', async () => {
    const { client, query, storage } = clientFor([row, { ...row, storage_path: 'other/private.png' }, { ...row, publisher_id: 'other' }])
    const result = await runImageThumbnailBackfill(client as never, { publisherId, limit: 25 })
    expect(query.eq).toHaveBeenCalledWith('publisher_id', publisherId)
    expect(query.is).toHaveBeenCalledWith('deleted_at', null)
    expect(result.pending).toBe(1)
    expect(storage.createSignedUrls).toHaveBeenCalledWith([`${row.storage_path}.thumb.webp`], 600)
    expect(storage.download).not.toHaveBeenCalled()
    expect(storage.info).not.toHaveBeenCalled()
    expect(storage.upload).not.toHaveBeenCalled()
  })

  it('refuses an invalid owner or unbounded batch before any storage or database access', async () => {
    const { client } = clientFor([row])
    await expect(runImageThumbnailBackfill(client as never, { publisherId: 'invalid', limit: 25 })).rejects.toThrow()
    await expect(runImageThumbnailBackfill(client as never, { publisherId, limit: 101 })).rejects.toThrow()
    expect(client.from).not.toHaveBeenCalled()
    expect(client.storage.from).not.toHaveBeenCalled()
  })

  it('writes only the smaller sibling after rechecking that the owner row is still active', async () => {
    const { client, storage } = clientFor([row])
    const original = await sharp({ create: { width: 1200, height: 800, channels: 3, background: '#965d42' } }).png().toBuffer()
    storage.info.mockResolvedValue({ data: { size: original.length }, error: null })
    storage.download.mockResolvedValue({ data: new Blob([new Uint8Array(original)]), error: null })
    const result = await runImageThumbnailBackfill(client as never, { publisherId, limit: 25, apply: true })
    expect(result.created).toBe(1)
    expect(storage.upload).toHaveBeenCalledWith(`${row.storage_path}.thumb.webp`, expect.any(Buffer), { contentType: 'image/webp', cacheControl: '600', upsert: false })
    expect(storage.upload.mock.calls[0][1].length).toBeLessThan(original.length)
  })

  it('does not write after deletion or download an unbounded original', async () => {
    for (const oversized of [false, true]) {
      const { client, storage } = clientFor([row], false)
      const original = await sharp({ create: { width: 1200, height: 800, channels: 3, background: '#965d42' } }).png().toBuffer()
      storage.info.mockResolvedValue({ data: { size: oversized ? 31 * 1024 * 1024 : original.length }, error: null })
      storage.download.mockResolvedValue({ data: new Blob([new Uint8Array(original)]), error: null })
      await runImageThumbnailBackfill(client as never, { publisherId, limit: 25, apply: true })
      expect(storage.upload).not.toHaveBeenCalled()
      if (oversized) expect(storage.download).not.toHaveBeenCalled()
    }
  })
})
