import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { CarouselRenderSlide } from '@/lib/content/carousel-render-contract'
import { materializeResolvedContentReferences } from '@/lib/content/render-ai-reference-carousel'

const ONE_PIXEL_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

describe('AI carousel content reference materialization', () => {
  it('uses a signed provider-readable URL instead of a public storage URL', async () => {
    const upload = vi.fn().mockResolvedValue({ error: null })
    const createSignedUrl = vi.fn().mockResolvedValue({
      data: { signedUrl: 'https://storage.example/signed-content.png?token=provider' },
      error: null,
    })
    const getPublicUrl = vi.fn()
    const from = vi.fn().mockReturnValue({ upload, createSignedUrl, getPublicUrl })
    const client = { storage: { from } } as unknown as SupabaseClient

    const urls = await materializeResolvedContentReferences({
      runId: 'run-1',
      variantId: 'variant-1',
      slides: [{ resolvedImageUrl: ONE_PIXEL_PNG } as CarouselRenderSlide],
      client,
    })

    expect(upload).toHaveBeenCalledWith(
      'CarouselVariants/run-1/variant-1/references/slide-1-content.png',
      expect.any(Buffer),
      { contentType: 'image/png', upsert: true },
    )
    expect(createSignedUrl).toHaveBeenCalledWith(
      'CarouselVariants/run-1/variant-1/references/slide-1-content.png',
      3_600,
    )
    expect(getPublicUrl).not.toHaveBeenCalled()
    expect(urls).toEqual(['https://storage.example/signed-content.png?token=provider'])
  })
})
