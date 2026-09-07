// @vitest-environment node
/**
 * ENG-567 — LIVE smoke (gated): a real Instagram carousel resolved through Apify, every image slide
 * fetched from the CDN, and ONE labelled Gemini call returning per-slide JSON. INERT unless
 * LIVE_SMOKE=1 AND both OPENROUTER_API_KEY and an Apify token are present. Costs about a cent.
 *
 * Exercises the same pieces the executor composes (resolve → slide bytes → labelled vision call →
 * parse) without the storage re-host, which the unit test covers with a mock.
 */
import { describe, it, expect } from 'vitest'
import { resolveSocialPostMedia } from '@/lib/ingest/social-post-media'
import { downloadImageAsBase64 } from '@/lib/net/safe-fetch'
import { callOpenRouterVision, GEMINI_FLASH_MODEL } from '@/lib/ai/openrouter'

const LIVE =
  process.env.LIVE_SMOKE === '1' &&
  Boolean(process.env.OPENROUTER_API_KEY) &&
  Boolean(process.env.APIFY_TOKEN || process.env.APIFY_API_KEY)

// An @a47news.ai carousel (8 slides on 2026-09-07).
const CAROUSEL = process.env.SMOKE_CAROUSEL_URL || 'https://www.instagram.com/p/Dc8TZ_hDmk8/'

describe('read_image_url carousel LIVE smoke (LIVE_SMOKE=1)', () => {
  it.runIf(LIVE)('resolves every slide, reads them in order as JSON', async () => {
    const media = await resolveSocialPostMedia(CAROUSEL)
    expect(media).not.toBeNull()
    if (!media) return
    expect(media.slides.length).toBeGreaterThan(1)
    // eslint-disable-next-line no-console
    console.log(`[carousel · ${media.authorHandle} · ${media.slides.length} slides]`)

    const parts: Array<{ base64: string; mimeType?: string; label: string }> = []
    for (const slide of media.slides) {
      if (slide.kind !== 'image') continue
      const img = await downloadImageAsBase64(slide.url)
      expect(img, `slide ${slide.index} downloads`).not.toBeNull()
      if (img) parts.push({ base64: img.base64, mimeType: img.mime, label: `Slide ${slide.index} of ${media.slides.length}:` })
    }

    const raw = await callOpenRouterVision(
      'You are given every slide of a social-media carousel in order, each introduced by "Slide k of N:". Reply with ONE JSON object: {"slides":[{"index":1,"on_screen_text":"verbatim","description":"one sentence"}],"narrative":"...","style":"..."}. Include one entry per slide shown, in order.',
      parts,
      `Read all ${parts.length} slides and return the JSON.`,
      { model: GEMINI_FLASH_MODEL, maxTokens: 4096, responseFormat: { type: 'json_object' } },
    )
    const parsed = JSON.parse(raw) as { slides: Array<{ index: number; on_screen_text: string }> }
    // eslint-disable-next-line no-console
    console.log(parsed.slides.map((s) => `  ${s.index}: ${s.on_screen_text.slice(0, 80)}`).join('\n'))
    expect(parsed.slides.length).toBe(parts.length)
    expect(parsed.slides.map((s) => s.index)).toEqual(parts.map((_, i) => i + 1))
    // A carousel is its text: at least the cover has words on it.
    expect(parsed.slides[0].on_screen_text.length).toBeGreaterThan(3)
  }, 300_000)
})
