/**
 * ENG-787 — one Instagram post saved as a style set: read synchronously with the chat's bounded
 * single-post reader (`apify/instagram-scraper`, one result, 75 s wait, ≤ $0.05), mirrored under an
 * ingest run so every slide gets a `brand_kit_asset_sources` row with its position, and made into a
 * set. A video slide inside a carousel is kept as its cover frame (Andre's decision 03); a post that
 * is itself a video is refused after the read (the row is the only way to know).
 *
 * Shared by the Look screen's post link (which then selects the set as the brand's style) and, from
 * ENG-1760, by a style round started from a post that is not saved yet (which does not).
 *
 * Text density is not scored here: a set member is never switched off by the grader (ENG-788), so
 * the read would only be spend.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { hashLockKey, withAdvisoryLock } from '@/lib/api/advisory-lock'
import { materialiseCarouselSet, type ReferenceSet } from '@/lib/brand/reference-sets'
import { mirrorAll, mirrorRunUpdate, type MirrorInput } from '@/lib/ingest/mirror-images'
import type { CostSink } from '@/lib/clip-reel/fetch-instagram-clip'
import { resolveSocialPostMedia } from '@/lib/ingest/social-post-media'

/** ENG-787 — what the Look screen says when a reel link is pasted as a style. Refused for free. */
export const REEL_REFUSAL = "Reels can't be a style. Paste a photo or carousel post."
/** A `/p/` link that turns out to be a single video, found out after the (bounded, ≤ $0.05) read. */
export const VIDEO_POST_REFUSAL = 'That post is a video, not a photo or carousel — it can\'t be a style.'

export type PostSetImport =
  | { ok: true; set: ReferenceSet; itemCount: number; videoCoverCount: number; runStatus: ReturnType<typeof mirrorRunUpdate>['status'] }
  | { ok: false; failureReason: string; error: string; httpStatus: 400 | 502 }

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** Reads the post into the given ingest run and makes it a set. Marks the run failed on a refusal. */
export async function importInstagramPostAsSet(
  service: SupabaseClient,
  input: { brandKitId: string; workspaceId: string; actorUserId: string; ingestRunId: string; postUrl: string },
): Promise<PostSetImport> {
  const fail = async (failureReason: string, error: string, httpStatus: 400 | 502): Promise<PostSetImport> => {
    await service
      .from('brand_kit_ingest_runs')
      .update({ status: 'failed', failure_reason: failureReason, item_count: 0, updated_at: new Date().toISOString() })
      .eq('id', input.ingestRunId)
    return { ok: false, failureReason, error, httpStatus }
  }
  try {
    const costs: Array<{ cost_usd: number }> = []
    // The chat's own cost sink writes `workspace_cost_ledger`; the run row records the same number.
    const sink: CostSink = {
      service: {
        from: (table: string) => ({
          insert: async (row: { cost_usd?: number }) => {
            if (typeof row.cost_usd === 'number') costs.push({ cost_usd: row.cost_usd })
            return service.from(table).insert(row)
          },
        }),
      } as unknown as SupabaseClient,
      workspaceId: input.workspaceId,
      actorUserId: input.actorUserId,
    }
    const media = await resolveSocialPostMedia(input.postUrl, sink)
    const costUsd = costs.reduce((total, row) => total + row.cost_usd, 0)
    if (costs.length > 0) {
      await service.from('brand_kit_ingest_runs').update({ cost_usd: costUsd }).eq('id', input.ingestRunId)
    }
    if (!media) return fail('private_or_unavailable', 'That post could not be read — it may be private or unavailable.', 502)
    if (media.kind === 'video') return fail('not_a_photo_post', VIDEO_POST_REFUSAL, 400)

    const slides = media.slides
      .map((slide) => (slide.kind === 'image'
        ? { url: slide.url, fromVideo: false }
        : slide.posterUrl ? { url: slide.posterUrl, fromVideo: true } : null))
      .filter((slide): slide is { url: string; fromVideo: boolean } => slide !== null)
    if (slides.length === 0) return fail('no_images', 'That post has no picture to use as a style.', 400)
    const videoCoverCount = slides.filter((slide) => slide.fromVideo).length

    const inputs: MirrorInput[] = slides.map((slide, index) => ({
      brandKitId: input.brandKitId,
      clientWorkspaceId: input.workspaceId,
      ingestRunId: input.ingestRunId,
      sourceUrl: slide.url,
      kind: 'image',
      caption: media.caption ?? null,
      sourceType: 'instagram_post',
      sourcePostUrl: input.postUrl,
      sourcePostKey: input.postUrl,
      sourceTimestamp: media.postedAt ?? null,
      slideIndex: index,
      slideCount: slides.length,
    }))
    const mirrored = await mirrorAll(service, inputs)
    const runUpdate = mirrorRunUpdate(mirrored)
    await service
      .from('brand_kit_ingest_runs')
      .update({ ...runUpdate, item_count: slides.length, updated_at: new Date().toISOString() })
      .eq('id', input.ingestRunId)
    if (mirrored.mirrored + mirrored.reused === 0) {
      return fail('mirror_failed', 'The post was read but none of its pictures could be saved.', 502)
    }

    const when = media.postedAt ? new Date(media.postedAt) : new Date()
    const name = `${media.authorHandle ?? 'Instagram post'} · ${when.getUTCDate()} ${MONTHS[when.getUTCMonth()]}`
    const made = await materialiseCarouselSet(service, {
      workspaceId: input.workspaceId,
      brandKitId: input.brandKitId,
      ingestRunId: input.ingestRunId,
      postKey: input.postUrl,
      name,
      origin: 'instagram_post',
    })
    return { ok: true, set: made.set, itemCount: slides.length, videoCoverCount, runStatus: runUpdate.status }
  } catch (error) {
    console.error('[instagram-post-set] post link read failed:', error)
    return fail('post_read_failed', error instanceof Error ? error.message : 'The post could not be read.', 502)
  }
}

/**
 * ENG-1760 — a post saved as a set with its own ingest run, one read per brand at a time (the same
 * lock and in-flight check as the Look screen's link). `busy` when another post read is running.
 */
export type PostSetSave = PostSetImport | { ok: false; failureReason: 'busy'; error: string; httpStatus: 409 }

const BUSY = 'Another Instagram post is being read for this brand. Try again in a minute.'
/** A post read still "running" after this was abandoned: the read waits at most 75 s. */
const STALE_READ_MS = 10 * 60_000

export async function savePostLinkAsSet(
  service: SupabaseClient,
  input: { brandKitId: string; workspaceId: string; actorUserId: string; postUrl: string },
): Promise<PostSetSave> {
  const busy = { ok: false as const, failureReason: 'busy' as const, error: BUSY, httpStatus: 409 as const }
  const locked = await withAdvisoryLock(service, hashLockKey(`brand-kit-ingest:${input.brandKitId}:instagram_post`), async (): Promise<PostSetSave> => {
    const { data: inFlight } = await service
      .from('brand_kit_ingest_runs')
      .select('id, updated_at')
      .eq('brand_kit_id', input.brandKitId)
      .eq('source_type', 'instagram_post')
      .in('status', ['running', 'ingesting'])
      .limit(1)
      .maybeSingle()
    if (inFlight) {
      // A read the function never finished (it was stopped mid-read) must not block the brand for
      // good: the reconcile cron only finishes runs that have an Apify run id, and these have none.
      if (Date.parse((inFlight as { updated_at: string }).updated_at) > Date.now() - STALE_READ_MS) return busy
      await service.from('brand_kit_ingest_runs')
        .update({ status: 'failed', failure_reason: 'abandoned', updated_at: new Date().toISOString() })
        .eq('id', (inFlight as { id: string }).id)
    }
    const { data: run, error } = await service
      .from('brand_kit_ingest_runs')
      .insert({
        brand_kit_id: input.brandKitId,
        client_workspace_id: input.workspaceId,
        actor_user_id: input.actorUserId,
        source_type: 'instagram_post',
        source_ref: input.postUrl,
        status: 'running',
      })
      .select('id')
      .single()
    if (error || !run) throw new Error(`Failed to record ingest run: ${error?.message}`)
    return importInstagramPostAsSet(service, { ...input, ingestRunId: (run as { id: string }).id })
  })
  return locked.acquired ? locked.result : busy
}
