/**
 * ENG-535 — the row this unit writes has to be publishable, gated, and readable.
 *
 * Three quiet failures live here: a reel that offers no Instagram destination at its slot time, a
 * reel whose caption never reaches the publisher because it was written to a key nothing reads, and
 * a reel classed `creative` — gate-FREE — because its only "source" was the clip's own permalink.
 */
import { describe, expect, it, vi } from 'vitest'
import { getPostablePlatforms, type ContentOutputDetails } from '@/lib/social/posting-registry'
import { extractBestText } from '@/lib/social/post-capabilities'
import { resolveFeedThumbnailUrl } from '@/lib/content/feed-image-status'
import { CLIP_REEL_KIND } from '@/lib/content/agent-media-kinds'
import { REEL_FORMAT_CATEGORY, buildReelContent, createClipReelContentOutput } from '../create-reel-output'

vi.mock('@/lib/agent/media-bridge', () => ({
  resolveRunAnchors: vi.fn(async () => ({ lensVersionId: 'lens-1', formatSpecId: 'spec-fallback' })),
}))

const FOOTAGE = {
  source_post_url: 'https://www.instagram.com/p/ABC123/',
  owner_handle: 'dubaimedia',
  licence_note: 'Written permission',
}

const NEWS_SOURCE = { url: 'https://www.gulfnews.com/uae/blue-line', title: 'Blue Line opens', source_name: 'Gulf News' }

const PARAMS = {
  workspaceId: 'ws-1',
  ownerUserId: 'user-1',
  headline: 'Dubai Metro Blue Line Opens',
  caption: 'The Blue Line opens today. Source: Gulf News',
  sources: [NEWS_SOURCE],
  videoUrl: 'https://projectref.supabase.co/storage/v1/object/public/ai_videos/user-1/reel-1.mp4',
  thumbnailUrl: 'https://projectref.supabase.co/storage/v1/object/public/ai_videos/user-1/reel-1-still.png',
  durationSeconds: 24,
  credit: 'Video: @dubaimedia',
  footage: FOOTAGE,
  planItemId: 'item-9',
}

/** A stub that records every insert and can be told to fail one read or one write. */
function stubService(opts?: {
  specRows?: Record<string, { id: string } | null>
  specError?: string
  failOutputInsert?: boolean
}) {
  const inserts: Record<string, Record<string, unknown>> = {}
  const deletes: Array<{ table: string; id: string }> = []
  const specRows = opts?.specRows ?? { '30-second video': { id: 'spec-30s' } }

  const client = {
    from(table: string) {
      if (table === 'format_specs') {
        let specName: string | null = null
        const chain: Record<string, unknown> = {
          select: () => chain,
          order: () => chain,
          limit: () => chain,
          eq: (col: string, value: string) => {
            if (col === 'spec_name') specName = value
            return chain
          },
          maybeSingle: async () =>
            opts?.specError
              ? { data: null, error: { message: opts.specError } }
              : { data: specName ? specRows[specName] ?? null : specRows.__fallback ?? null, error: null },
        }
        return chain
      }
      return {
        insert(row: Record<string, unknown>) {
          inserts[table] = row
          const fail = table === 'content_outputs' && opts?.failOutputInsert
          return {
            select: () => ({
              single: async () =>
                fail
                  ? { data: null, error: { message: 'insert exploded' } }
                  : { data: { id: `${table}-id` }, error: null },
            }),
          }
        },
        delete: () => ({
          eq: async (_col: string, id: string) => {
            deletes.push({ table, id })
            return { error: null }
          },
        }),
      }
    },
  }
  return { client, inserts, deletes }
}

describe('createClipReelContentOutput', () => {
  it('writes a row getPostablePlatforms offers as an Instagram reel', async () => {
    const { client, inserts } = stubService()
    const result = await createClipReelContentOutput(client as never, PARAMS)
    expect(result).toMatchObject({ ok: true, contentOutputId: 'content_outputs-id' })

    const row = inserts.content_outputs as unknown as ContentOutputDetails
    const instagram = getPostablePlatforms(REEL_FORMAT_CATEGORY, 'AI Video', row)
      .find((entry) => entry.platform === 'instagram')
    expect(instagram).toBeDefined()
    expect(instagram!.postType).toBe('reel')
  })

  it('drops out of the reel entry the moment either validated field is missing', async () => {
    const { client, inserts } = stubService()
    await createClipReelContentOutput(client as never, PARAMS)
    const row = inserts.content_outputs as unknown as ContentOutputDetails
    const broken: ContentOutputDetails[] = [
      { ...row, video_url: null } as ContentOutputDetails,
      { ...row, video_status: 'processing' } as ContentOutputDetails,
    ]
    for (const output of broken) {
      expect(getPostablePlatforms(REEL_FORMAT_CATEGORY, 'AI Video', output)
        .some((entry) => entry.platform === 'instagram')).toBe(false)
    }
  })

  it('puts the caption where the PUBLISHER reads it', async () => {
    // `extractCaption` (api/social/post/route.ts) reads `content.text` as its fourth field and does
    // NOT read `content.caption`; `extractBestText` — the shared reader this asserts on — takes the
    // same key. A caption written only to `content.caption` would publish empty and be rejected as
    // `caption_required`.
    const { client, inserts } = stubService()
    await createClipReelContentOutput(client as never, PARAMS)
    const row = inserts.content_outputs as unknown as ContentOutputDetails
    expect((row.content as { text?: string }).text).toBe(PARAMS.caption)
    expect(extractBestText(row)).toBe(PARAMS.caption)
  })

  it('gives the feed a poster WITHOUT claiming the piece is an image', async () => {
    // `hero_image` is the piece's IMAGE deliverable — the registry's single-image validators, the
    // social post route and the WordPress featured image all read it, so a video's poster there
    // offers the reel as a photo post.
    const { client, inserts } = stubService()
    await createClipReelContentOutput(client as never, PARAMS)
    const row = inserts.content_outputs
    expect(row.hero_image).toBeUndefined()
    expect(resolveFeedThumbnailUrl({
      generatedImageUrls: null,
      heroImage: null,
      content: row.content,
    })).toBe(PARAMS.thumbnailUrl)
  })

  it('stays inside the closed modality union, with the sub-kind on `kind`', () => {
    const content = buildReelContent(PARAMS)
    expect(content.modality).toBe('video')
    expect(content.kind).toBe(CLIP_REEL_KIND)
    expect(content.footage).toEqual({
      platform: 'instagram',
      source_post_url: FOOTAGE.source_post_url,
      owner_handle: 'dubaimedia',
      licence_note: 'Written permission',
    })
  })

  it('ENG-1224 — a morning slideshow names its carousel story; nothing else carries the key', () => {
    expect(buildReelContent({ ...PARAMS, kind: 'slideshow_reel', slideshowOf: 'car-1', morningPlanItemId: 'item-1' }).morning_plan_item_id).toBe('item-1')
    expect('morning_plan_item_id' in buildReelContent({ ...PARAMS, kind: 'slideshow_reel', slideshowOf: 'car-1' })).toBe(false)
    expect('morning_plan_item_id' in buildReelContent(PARAMS)).toBe(false)
  })

  it('a video carousel records the height its video was cut to', () => {
    expect(buildReelContent({
      ...PARAMS,
      kind: 'video_carousel',
      videoCarouselOf: { carouselId: 'car-1', reelPieceId: 'reel-1' },
      carouselFrameHeight: 1350,
    }).carousel_frame_height).toBe(1350)
    expect('carousel_frame_height' in buildReelContent(PARAMS)).toBe(false)
  })

  it('anchors the exact duration preset, not whichever spec sorts first', async () => {
    // Without the preset lookup every reel anchors to '1-3 minute video' — a 24-second piece
    // labelled as one three times its length everywhere the spec name is shown.
    const { client, inserts } = stubService({
      specRows: { '30-second video': { id: 'spec-30s' }, __fallback: { id: 'spec-1-3-min' } },
    })
    await createClipReelContentOutput(client as never, PARAMS)
    expect(inserts.runs.format_spec_id).toBe('spec-30s')
  })

  it('falls back to a category pick when the preset is retired', async () => {
    const { client, inserts } = stubService({ specRows: { __fallback: { id: 'spec-any-video' } } })
    await createClipReelContentOutput(client as never, PARAMS)
    expect(inserts.runs.format_spec_id).toBe('spec-any-video')
  })

  it('leaves the piece pending review — never published', async () => {
    const { client, inserts } = stubService()
    await createClipReelContentOutput(client as never, PARAMS)
    expect(inserts.content_outputs.review_status).toBe('pending_review')
    expect(inserts.content_outputs.is_current).toBe(true)
  })

  it('classes a real news source `factual`', async () => {
    const { client, inserts } = stubService()
    await createClipReelContentOutput(client as never, PARAMS)
    expect(inserts.content_outputs.sources).toHaveLength(1)
    expect(inserts.content_outputs.research_derived).toBe(true)
    expect(inserts.content_outputs.content_class).toBe('factual')
  })

  it('BLOCKS a social-only cited set instead of dropping to gate-free `creative`', async () => {
    // The fail-open shape: a bare `hasNonSocialSource` boolean returned false for a set whose only
    // entry was the Instagram permalink, and the row landed `creative`, which nothing gates. The
    // repo's rule (derivePipelineContentClass) is that sources-but-none-corroborating BLOCKS.
    const { client, inserts } = stubService()
    await createClipReelContentOutput(client as never, {
      ...PARAMS,
      sources: [{ url: 'https://www.instagram.com/p/ABC123/' }],
    })
    expect(inserts.content_outputs.content_class).toBe('factual_unverified')
    expect(inserts.content_outputs.content_class).not.toBe('creative')
  })

  it('classes a source-less reel `creative`, which is the only honest reading of no sources', async () => {
    const { client, inserts } = stubService()
    await createClipReelContentOutput(client as never, { ...PARAMS, sources: [] })
    expect(inserts.content_outputs.content_class).toBe('creative')
    expect(inserts.content_outputs.research_derived).toBe(false)
  })

  it('reports a transient spec READ error as retryable, and writes nothing', async () => {
    // A DB blip reported as "no active video format spec" made the caller DELETE the uploaded reel.
    const { client, inserts } = stubService({ specError: 'connection reset' })
    const result = await createClipReelContentOutput(client as never, PARAMS)
    expect(result).toMatchObject({ ok: false, retryable: true })
    expect(result.ok === false && result.reason).toContain('format_spec_read_failed')
    expect(inserts.runs).toBeUndefined()
  })

  it('removes the run it created when the output insert fails', async () => {
    // A "completed" run with zero outputs is a row nothing will ever reach.
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { client, deletes } = stubService({ failOutputInsert: true })
    const result = await createClipReelContentOutput(client as never, PARAMS)
    expect(result).toMatchObject({ ok: false, runId: 'runs-id' })
    expect(deletes).toEqual([{ table: 'runs', id: 'runs-id' }])
    warn.mockRestore()
  })
})
