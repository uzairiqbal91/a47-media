// @vitest-environment node
/**
 * ENG-2511 — the approved post a style round previews on gives the brand's saved photo its painted
 * slides were made from, unless the owner switched that photo off.
 */
import { describe, expect, it } from 'vitest'

import { loadPreviewStory } from '@/lib/brand/style-preview-story'

const WS = '11111111-1111-4111-8111-111111111111'
const SHOE = `${WS}/kit/c63ef8c8.webp`

const paintedPost = {
  id: 'post-1',
  generated_image_urls: ['https://x.supabase.co/storage/v1/object/public/A47/CarouselVariants/r/v/slide-1.png'],
  carousel_copy: {
    slides: [{ content: { headline: 'Our running shoe', image_url: 'https://x.supabase.co/storage/v1/object/public/A47/CarouselVariants/r/v/slide-1.png' } }],
    render_metadata: { qa_snapshot: { slides: [{ content_asset: { asset_type: 'real_photo', source_url: `brand-kit-assets/${SHOE}` } }] } },
  },
}

function fakeService(opts: { switchedOff?: string[]; assetError?: boolean } = {}) {
  const assetQueries: Array<Record<string, unknown>> = []
  const service = {
    from(table: string) {
      if (table === 'content_outputs') {
        const chain = {
          select: () => chain,
          eq: () => chain,
          in: () => chain,
          order: () => chain,
          limit: async () => ({ data: [paintedPost], error: null }),
        }
        return chain
      }
      const query: Record<string, unknown> = { table }
      assetQueries.push(query)
      const chain = {
        select: () => chain,
        eq: (column: string, value: unknown) => { query[column] = value; return chain },
        in: async (column: string, values: string[]) => {
          query[column] = values
          if (opts.assetError) return { data: null, error: { message: 'down' } }
          return { data: values.filter((path) => opts.switchedOff?.includes(path)).map((storage_path) => ({ storage_path })), error: null }
        },
      }
      return chain
    },
  }
  return { service, assetQueries }
}

describe('loadPreviewStory (ENG-2511)', () => {
  it('gives the brand photo a painted post was made from', async () => {
    const { service, assetQueries } = fakeService()
    expect(await loadPreviewStory(service as never, WS)).toMatchObject({ contentOutputId: 'post-1', photos: [SHOE] })
    expect(assetQueries).toEqual([{ table: 'brand_kit_assets', client_workspace_id: WS, is_usable: false, storage_path: [SHOE] }])
  })

  it('leaves out a photo the owner switched off, and every stored photo when that cannot be checked', async () => {
    expect(await loadPreviewStory(fakeService({ switchedOff: [SHOE] }).service as never, WS)).toMatchObject({ contentOutputId: 'post-1', photos: [] })
    expect(await loadPreviewStory(fakeService({ assetError: true }).service as never, WS)).toMatchObject({ contentOutputId: 'post-1', photos: [] })
  })
})
