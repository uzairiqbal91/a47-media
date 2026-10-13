/**
 * @vitest-environment node
 */
import { describe, expect, it, vi } from 'vitest'
import {
  fetchOwnedImagePreview,
  MCP_IMAGE_PREVIEW_MAX_BYTES,
  MCP_IMAGE_PREVIEW_TOO_LARGE,
} from '@/lib/mcp/image-preview'

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

describe('fetchOwnedImagePreview', () => {
  it('returns base64 image bytes under the size cap', async () => {
    const fetchImpl = vi.fn(async () => new Response(TINY_PNG, {
      status: 200,
      headers: { 'content-type': 'image/png' },
    }))
    await expect(fetchOwnedImagePreview('https://cdn.example/a.png', { fetchImpl })).resolves.toEqual({
      image: { data: TINY_PNG.toString('base64'), mimeType: 'image/png' },
    })
  })

  it('skips the image block when content-length is far over budget', async () => {
    const fetchImpl = vi.fn(async () => new Response(null, {
      status: 200,
      headers: {
        'content-type': 'image/jpeg',
        'content-length': String(MCP_IMAGE_PREVIEW_MAX_BYTES * 5),
      },
    }))
    await expect(fetchOwnedImagePreview('https://cdn.example/huge.jpg', { fetchImpl })).resolves.toEqual({
      image: null,
      note: MCP_IMAGE_PREVIEW_TOO_LARGE,
    })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('falls back without bytes when the url cannot be fetched', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('network down')
    })
    await expect(fetchOwnedImagePreview('https://cdn.example/missing.png', { fetchImpl })).resolves.toEqual({
      image: null,
    })
  })
})
