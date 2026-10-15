/**
 * @vitest-environment node
 */
import { describe, expect, it, vi } from 'vitest'
import {
  fetchOwnedVideoPosterPreview,
  resolveVideoPosterUrl,
} from '@/lib/mcp/video-preview'

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

describe('resolveVideoPosterUrl', () => {
  it('prefers an explicit posterUrl', () => {
    expect(resolveVideoPosterUrl(
      { firstFrameUrl: 'https://cdn.example/frame.png' },
      'https://cdn.example/poster.jpg',
    )).toBe('https://cdn.example/poster.jpg')
  })

  it('uses a library still such as referenceImageUrl', () => {
    expect(resolveVideoPosterUrl({
      referenceImageUrl: 'https://proj.supabase.co/owned/still.jpg',
    })).toBe('https://proj.supabase.co/owned/still.jpg')
  })

  it('uses firstFrameUrl from options when no posterUrl', () => {
    expect(resolveVideoPosterUrl({ firstFrameUrl: 'https://cdn.example/frame.png' })).toBe(
      'https://cdn.example/frame.png',
    )
  })

  it('uses a first_frame reference when top-level frame keys are absent', () => {
    expect(resolveVideoPosterUrl({
      references: [
        { type: 'reference_image', url: 'https://cdn.example/ref.png' },
        { role: 'first_frame', url: 'https://cdn.example/open.png' },
      ],
    })).toBe('https://cdn.example/open.png')
  })

  it('returns null when nothing honest exists', () => {
    expect(resolveVideoPosterUrl({ ratio: '16:9', duration: 3 })).toBeNull()
    expect(resolveVideoPosterUrl(null)).toBeNull()
  })
})

describe('fetchOwnedVideoPosterPreview', () => {
  it('returns an MCP image block for a fetchable poster', async () => {
    const fetchImpl = vi.fn(async () => new Response(TINY_PNG, {
      status: 200,
      headers: { 'content-type': 'image/png' },
    }))
    await expect(fetchOwnedVideoPosterPreview('https://proj.supabase.co/owned/poster.png', { fetchImpl })).resolves.toEqual({
      image: { data: TINY_PNG.toString('base64'), mimeType: 'image/png' },
    })
  })
})
