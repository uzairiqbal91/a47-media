/**
 * @vitest-environment node
 */
import { describe, expect, it, vi } from 'vitest'
import { mcpMediaContent } from '@/lib/mcp/b2c-media-links'
import {
  fetchOwnedImagePreview,
  imagePreviewDownloadMax,
  MCP_IMAGE_PREVIEW_MAX_BYTES,
  MCP_IMAGE_PREVIEW_TOO_LARGE,
} from '@/lib/mcp/image-preview'
import { encodedPreviewLength } from '@/lib/mcp/preview-fetch'

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

const OWNED = 'https://proj.supabase.co/owned/a.png'
const TOS = 'https://a47-ai-videos.tos-ap-southeast-1.bytepluses.com/owned/a.png'

function pngResponse(bytes: BodyInit, headers?: Record<string, string>): Response {
  return new Response(bytes, {
    status: 200,
    headers: { 'content-type': 'image/png', ...headers },
  })
}

describe('fetchOwnedImagePreview', () => {
  it('returns base64 image bytes under the size cap', async () => {
    const fetchImpl = vi.fn(async () => pngResponse(TINY_PNG))
    await expect(fetchOwnedImagePreview(OWNED, { fetchImpl })).resolves.toEqual({
      image: { data: TINY_PNG.toString('base64'), mimeType: 'image/png' },
    })
    expect(fetchImpl).toHaveBeenCalledWith(OWNED, expect.objectContaining({ redirect: 'manual' }))
  })

  it('accepts this server TOS host', async () => {
    const fetchImpl = vi.fn(async () => pngResponse(TINY_PNG))
    await expect(fetchOwnedImagePreview(TOS, { fetchImpl })).resolves.toMatchObject({
      image: { mimeType: 'image/png' },
    })
  })

  it('does not fetch a host outside Supabase and TOS', async () => {
    const fetchImpl = vi.fn(async () => pngResponse(TINY_PNG))
    await expect(fetchOwnedImagePreview('https://cdn.example/a.png', { fetchImpl })).resolves.toEqual({
      image: null,
    })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('skips the image block when content-length is over budget', async () => {
    const fetchImpl = vi.fn(async () => new Response(new ReadableStream(), {
      status: 200,
      headers: {
        'content-type': 'image/jpeg',
        'content-length': String(imagePreviewDownloadMax(MCP_IMAGE_PREVIEW_MAX_BYTES) + 1),
      },
    }))
    await expect(fetchOwnedImagePreview(OWNED, { fetchImpl })).resolves.toEqual({
      image: null,
      note: MCP_IMAGE_PREVIEW_TOO_LARGE,
    })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('stops a stream that has no content-length once the byte cap is hit', async () => {
    let pulled = 0
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 64
        if (pulled > 8_000) {
          controller.error(new Error('read past the cap'))
          return
        }
        controller.enqueue(new Uint8Array(64))
      },
    })
    const fetchImpl = vi.fn(async () => new Response(stream, {
      status: 200,
      headers: { 'content-type': 'image/png' },
    }))
    await expect(fetchOwnedImagePreview(OWNED, { fetchImpl, maxBytes: 100 })).resolves.toEqual({
      image: null,
      note: MCP_IMAGE_PREVIEW_TOO_LARGE,
    })
    expect(pulled).toBeLessThan(imagePreviewDownloadMax(100) + 256)
  })

  it('does not follow a redirect off the storage allowlist', async () => {
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      if (url === OWNED) {
        return new Response(null, {
          status: 302,
          headers: { location: 'https://evil.example/secret.png' },
        })
      }
      return pngResponse(TINY_PNG)
    })
    await expect(fetchOwnedImagePreview(OWNED, { fetchImpl })).resolves.toEqual({ image: null })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('follows a redirect that stays on an allowed host', async () => {
    const next = 'https://proj.supabase.co/owned/b.png'
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      if (url === OWNED) {
        return new Response(null, { status: 302, headers: { location: next } })
      }
      return pngResponse(TINY_PNG)
    })
    await expect(fetchOwnedImagePreview(OWNED, { fetchImpl })).resolves.toEqual({
      image: { data: TINY_PNG.toString('base64'), mimeType: 'image/png' },
    })
    expect(fetchImpl).toHaveBeenNthCalledWith(2, next, expect.objectContaining({ redirect: 'manual' }))
  })

  it('does not return a block whose base64 is over the budget', async () => {
    const maxBytes = TINY_PNG.byteLength
    expect(encodedPreviewLength(TINY_PNG.byteLength)).toBeGreaterThan(maxBytes)
    const fetchImpl = vi.fn(async () => pngResponse(TINY_PNG))
    const result = await fetchOwnedImagePreview(OWNED, { fetchImpl, maxBytes })
    if (!result.image) {
      expect(result).toEqual({ image: null, note: MCP_IMAGE_PREVIEW_TOO_LARGE })
      return
    }
    expect(result.image.data.length).toBeLessThanOrEqual(maxBytes)
    expect(result.image.data).not.toBe(TINY_PNG.toString('base64'))
  })

  it('falls back without bytes when the url cannot be fetched', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('network down')
    })
    await expect(fetchOwnedImagePreview(OWNED, { fetchImpl })).resolves.toEqual({
      image: null,
    })
  })
})

describe('mcpMediaContent', () => {
  it('keeps both an image block and an audio block', () => {
    expect(mcpMediaContent({
      text: 'Ready\nhttps://proj.supabase.co/owned/a.png\nid: 1',
      image: { data: 'aW1n', mimeType: 'image/png' },
      audio: { data: 'YXVk', mimeType: 'audio/mpeg' },
    })).toEqual([
      { type: 'text', text: 'Ready\nhttps://proj.supabase.co/owned/a.png\nid: 1' },
      { type: 'image', data: 'aW1n', mimeType: 'image/png' },
      { type: 'audio', data: 'YXVk', mimeType: 'audio/mpeg' },
    ])
  })
})
