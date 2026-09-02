import { describe, expect, it } from 'vitest'
import { mapCarouselRenderVariant } from './carousel-render-variants'

/**
 * ENG-454 — the read mapper must keep empty URL gaps.
 *
 * The renderer started writing a position-aligned `image_urls` array (PR #777), but
 * `mapCarouselRenderVariant` → `asUrls` still did `filter(… && item.length > 0)`. Every consumer
 * that loads a variant from the DB — detail API, regenerate-slide, Canva prep — compacted the
 * array again, so the panel never saw the '' gaps its labelled-failure UI depends on.
 *
 * Mutation: restoring the length > 0 filter reds the gap test and leaves the dense-array one green.
 */
function row(imageUrls: unknown) {
  return {
    id: 'variant-454',
    content_output_id: 'output-454',
    run_id: 'run-454',
    client_workspace_id: 'ws-454',
    method: 'ai_reference',
    status: 'failed',
    attempt_number: 1,
    is_selected: false,
    image_urls: imageUrls,
    qa_snapshot: null,
    render_metadata: {},
    model: 'gpt-image-2',
    prompt_version: 'v1',
    created_at: '2026-09-02T00:00:00.000Z',
    updated_at: '2026-09-02T00:00:00.000Z',
  }
}

describe('ENG-454 — mapCarouselRenderVariant preserves URL gaps', () => {
  it('keeps empty strings so surviving slides stay at their own index', () => {
    // Prod shape after the write-path fix: slides 1, 2 and 5 failed (variant 52c13615).
    const mapped = mapCarouselRenderVariant(row([
      '',
      '',
      'https://storage.example/slide-3.png',
      'https://storage.example/slide-4.png',
      '',
    ]))

    expect(mapped.imageUrls).toEqual([
      '',
      '',
      'https://storage.example/slide-3.png',
      'https://storage.example/slide-4.png',
      '',
    ])
  })

  it('a complete render stays dense — no invented gaps', () => {
    const mapped = mapCarouselRenderVariant(row([
      'https://storage.example/slide-1.png',
      'https://storage.example/slide-2.png',
    ]))

    expect(mapped.imageUrls).toEqual([
      'https://storage.example/slide-1.png',
      'https://storage.example/slide-2.png',
    ])
    expect(mapped.imageUrls.some((url) => url === '')).toBe(false)
  })

  it('coerces non-string entries to empty rather than dropping them', () => {
    // Dropping a null would shift later slides — same defect, different input.
    const mapped = mapCarouselRenderVariant(row([
      'https://storage.example/slide-1.png',
      null,
      'https://storage.example/slide-3.png',
    ]))

    expect(mapped.imageUrls).toEqual([
      'https://storage.example/slide-1.png',
      '',
      'https://storage.example/slide-3.png',
    ])
  })
})
