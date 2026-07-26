/**
 * ENG-179 U4 — a caption on a graphic must not disturb how the compliance gate reads the row.
 *
 * The caption lives on the `infographic_image` jsonb precisely so `content` can stay the
 * `'INFOGRAPHIC_FORMAT'` sentinel that `loadPieceArtifact` classifies by (KD5). These tests pin that
 * the classification, the scanned content and the disclaimer target are all exactly what they were
 * before the caption existed — the caption only enters the artifact HASH, via `media`, which is
 * correct: the picture and its caption are both part of what gets published.
 */
import { describe, it, expect } from 'vitest'
import { loadPieceArtifact } from '@/lib/compliance/gate'

function clientFor(row: Record<string, unknown>): never {
  return {
    from: () => ({
      select: () => ({ eq: () => ({ single: async () => ({ data: row, error: null }) }) }),
      update: () => ({ eq: async () => ({ error: null }) }),
    }),
  } as never
}

const BASE = {
  id: 'co-1',
  content: 'INFOGRAPHIC_FORMAT',
  carousel_copy: null,
  carousel_structure: null,
  language: 'en',
  generated_image_urls: null,
  hero_image: null,
  video_url: null,
  audio_file: null,
}

describe('loadPieceArtifact on a graphic carrying a caption', () => {
  it('still classifies it as a non-carousel piece — the sentinel decides, not the jsonb', async () => {
    const artifact = await loadPieceArtifact(
      clientFor({ ...BASE, infographic_image: { caption: 'A caption', status: 'completed', image_url: 'u' } }),
      'co-1',
    )
    expect(artifact.format).not.toBe('carousel')
    expect(artifact.hasVideo).toBe(false)
  })

  it('does not leak the caption into the scanned content — `content` is still the sentinel', async () => {
    const artifact = await loadPieceArtifact(
      clientFor({ ...BASE, infographic_image: { caption: 'A caption', status: 'completed' } }),
      'co-1',
    )
    // A string `content` is not an object, so the scan surface is empty — exactly as it was before
    // the caption existed. (Note for a future change: this is also why a regulated graphic's caption
    // is not disclaimer-scanned today; widening that is a gate change, not a queue change.)
    expect(artifact.scanContent).toEqual({})
  })

  it('a queued graphic (no image yet) loads without error', async () => {
    const artifact = await loadPieceArtifact(
      clientFor({ ...BASE, infographic_image: { caption: 'A caption', status: 'pending' } }),
      'co-1',
    )
    expect(artifact.language).toBe('en')
    expect((artifact.hashInput as { media: { infographic_image: unknown } }).media.infographic_image).toMatchObject({
      status: 'pending',
    })
  })

  it('the hash covers the picture once it lands — a post-approval attach must be detectable', async () => {
    const queued = await loadPieceArtifact(
      clientFor({ ...BASE, infographic_image: { caption: 'A caption', status: 'pending' } }),
      'co-1',
    )
    const rendered = await loadPieceArtifact(
      clientFor({
        ...BASE,
        infographic_image: { caption: 'A caption', status: 'completed', image_url: 'https://cdn/x.png' },
      }),
      'co-1',
    )
    expect(JSON.stringify(queued.hashInput)).not.toBe(JSON.stringify(rendered.hashInput))
  })
})
