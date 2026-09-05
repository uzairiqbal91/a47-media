/**
 * ENG-535 — the row this unit writes must be recognised as an Instagram REEL by the registry that
 * decides where a piece can go.
 *
 * The failure this closes is quiet: a reel that composes, uploads and lands in the feed, and then
 * offers no Instagram destination at its slot time because one of `video_status`, `video_url` or the
 * run's format category is not what the registry validator reads. That validator is not re-typed
 * here — the row is built by `createClipReelContentOutput`'s own writer and handed to the real
 * `getPostablePlatforms`.
 */
import { describe, expect, it, vi } from 'vitest'
import { getPostablePlatforms, type ContentOutputDetails } from '@/lib/social/posting-registry'
import { CLIP_REEL_MODALITY, REEL_FORMAT_CATEGORY, buildReelContent, createClipReelContentOutput } from '../create-reel-output'

const FOOTAGE = { source_post_url: 'https://www.instagram.com/p/ABC123/', owner_handle: 'dubaimedia', licence_note: 'Written permission' }

/**
 * A stub service client that records what was inserted. Only the four calls this function makes are
 * modelled; anything else would be a silent pass.
 */
function stubService(overrides?: { formatSpecId?: string | null; lensId?: string | null }) {
  const inserts: Record<string, Record<string, unknown>> = {}
  const client = {
    from(table: string) {
      if (table === 'client_workspaces') {
        return {
          select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { lens_id: overrides?.lensId ?? null }, error: null }) }) }),
        }
      }
      if (table === 'format_specs') {
        const specId = overrides?.formatSpecId === undefined ? 'spec-video-1' : overrides.formatSpecId
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                order: () => ({ limit: () => ({ maybeSingle: async () => ({ data: specId ? { id: specId } : null, error: null }) }) }),
              }),
            }),
          }),
        }
      }
      return {
        insert(row: Record<string, unknown>) {
          inserts[table] = row
          return { select: () => ({ single: async () => ({ data: { id: `${table}-id` }, error: null }) }) }
        },
      }
    },
  }
  return { client, inserts }
}

const PARAMS = {
  workspaceId: 'ws-1',
  ownerUserId: 'user-1',
  headline: 'Dubai Metro Blue Line Opens',
  caption: 'The Blue Line opens today. Source: Gulf News',
  sources: [{ url: 'https://www.gulfnews.com/uae/blue-line', title: 'Blue Line opens', source_name: 'Gulf News' }],
  videoUrl: 'https://projectref.supabase.co/storage/v1/object/public/ai_videos/user-1/reel-1.mp4',
  thumbnailUrl: 'https://projectref.supabase.co/storage/v1/object/public/ai_videos/user-1/reel-1-still.png',
  durationSeconds: 24,
  credit: 'Video: @dubaimedia',
  footage: FOOTAGE,
  planItemId: 'item-9',
}

describe('createClipReelContentOutput', () => {
  it('writes a row getPostablePlatforms offers as an Instagram reel', async () => {
    const { client, inserts } = stubService()
    const result = await createClipReelContentOutput(client as never, PARAMS)
    expect(result).toMatchObject({ ok: true, contentOutputId: 'content_outputs-id' })

    const row = inserts.content_outputs as unknown as ContentOutputDetails
    const spec = 'AI Video'
    const platforms = getPostablePlatforms(REEL_FORMAT_CATEGORY, spec, row)

    const instagram = platforms.find((entry) => entry.platform === 'instagram')
    expect(instagram).toBeDefined()
    expect(instagram!.postType).toBe('reel')
  })

  it('drops out of the reel entry the moment either validated field is missing', async () => {
    const { client, inserts } = stubService()
    await createClipReelContentOutput(client as never, PARAMS)
    const row = inserts.content_outputs as unknown as ContentOutputDetails

    const noUrl = getPostablePlatforms(REEL_FORMAT_CATEGORY, 'AI Video', { ...row, video_url: null })
    const noStatus = getPostablePlatforms(REEL_FORMAT_CATEGORY, 'AI Video', { ...row, video_status: 'processing' })
    expect(noUrl.some((entry) => entry.platform === 'instagram')).toBe(false)
    expect(noStatus.some((entry) => entry.platform === 'instagram')).toBe(false)
  })

  it('leaves the piece pending review — never published', async () => {
    const { client, inserts } = stubService()
    await createClipReelContentOutput(client as never, PARAMS)
    expect(inserts.content_outputs.review_status).toBe('pending_review')
    expect(inserts.content_outputs.is_current).toBe(true)
  })

  it('carries the sources and derives the class from them', async () => {
    const { client, inserts } = stubService()
    await createClipReelContentOutput(client as never, PARAMS)
    expect(inserts.content_outputs.sources).toHaveLength(1)
    expect(inserts.content_outputs.research_derived).toBe(true)
    expect(inserts.content_outputs.content_class).toBe('factual')
  })

  it('does not claim research backing when the only "source" is a social host', async () => {
    const { client, inserts } = stubService()
    await createClipReelContentOutput(client as never, {
      ...PARAMS,
      sources: [{ url: 'https://www.instagram.com/p/ABC123/' }],
    })
    expect(inserts.content_outputs.research_derived).toBe(false)
    expect(inserts.content_outputs.content_class).toBe('creative')
  })

  it('records the footage provenance on the row', () => {
    const content = buildReelContent(PARAMS)
    expect(content.modality).toBe(CLIP_REEL_MODALITY)
    expect(content.footage).toEqual({
      platform: 'instagram',
      source_post_url: FOOTAGE.source_post_url,
      owner_handle: 'dubaimedia',
      licence_note: 'Written permission',
    })
    expect(content.on_screen_credit).toBe('Video: @dubaimedia')
    expect(content.daily_plan_item_id).toBe('item-9')
  })

  it('refuses rather than writing a run it cannot anchor', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { client, inserts } = stubService({ formatSpecId: null })
    const result = await createClipReelContentOutput(client as never, PARAMS)
    expect(result).toEqual({ ok: false, reason: 'no active video format spec' })
    expect(inserts.runs).toBeUndefined()
    expect(inserts.content_outputs).toBeUndefined()
    warn.mockRestore()
  })
})
