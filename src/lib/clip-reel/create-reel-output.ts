/**
 * ENG-535 U4v — write the `content_outputs` row that makes a composed reel a publishable piece.
 *
 * ─── What "publishable as an Instagram reel" actually means here ───
 *
 * `getPostablePlatforms(format, specName, output)` looks up `POSTING_REGISTRY['<format>::<spec>'] ??
 * POSTING_REGISTRY['<format>']`. There are no `video::*` keys, so every video spec falls through to
 * the `video` list, whose Instagram entry is
 * `{ postType: 'reel', validator: o => o.video_status === 'completed' && !!o.video_url }`.
 *
 * ─── The caption has to be where the PUBLISHER reads it ───
 *
 * Not where the writer felt like putting it. `extractCaption` (`api/social/post/route.ts`) reads
 * `payload.text` → `payload.caption` → `payload.commentary` → `content.text` → `content.linkedin_post`
 * → `content.blog_post` → `inner.body` → `inner.full_text` → `carousel_copy.caption`. `content.caption`
 * is NOT on that list, and the shared `extractBestText` does not read it either — so a reel whose
 * caption lived only there would have published with an EMPTY caption, which the route then rejects
 * as `caption_required`. The caption goes in `content.text`; `content.caption` is kept as a labelled
 * duplicate for the card, never as the only copy.
 *
 * ─── Modality vs kind ───
 *
 * `content.modality` stays `'video'`, inside the closed `ContentModality` union that
 * `categoryForModality` and the posting registry both key off. The sub-kind is
 * `content.kind = CLIP_REEL_KIND`, which is how the feed already discriminates agent-media rows (a
 * storyboard does the same). A `'clip_reel'` modality would have been a value outside the union that
 * every `categoryForModality` caller silently fails to match.
 *
 * ─── review_status ───
 *
 * `pending_review`, never `published`. ENG-1032: a person approves the FINISHED video on the card
 * (ENG-1039), which approves this row; approving the story from the plan never does.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { appendPieceVersion, creatorLabel, readPieceLogSnapshot } from '@/lib/content/content-log'
import { resolveRunAnchors } from '@/lib/agent/media-bridge'
import { AGENT_MEDIA_CONTENT_KIND, CLIP_REEL_KIND, SLIDESHOW_REEL_KIND, type MadeVideoKind } from '@/lib/content/agent-media-kinds'
import { withNoReaderFacingTextRecord } from '@/lib/content/slop/record'
import { derivePipelineContentClass, hasNonSocialSource } from '@/lib/content/content-class'
import { categoryForModality, presetSpecNameForMediaModality } from '@/lib/content/format-intent'
import type { Source } from '@/lib/content/sources'

export { CLIP_REEL_KIND, SLIDESHOW_REEL_KIND }

/** The registry lookup key this row is built to satisfy. Derived, never re-typed. */
export const REEL_FORMAT_CATEGORY = categoryForModality('video')

export interface ReelFootageProvenance {
  source_post_url: string | null
  owner_handle: string
  licence_note?: string | null
}

export interface CreateReelOutputParams {
  workspaceId: string
  /** The publisher account the routine acts as; becomes `runs.publisher_id`. */
  ownerUserId: string
  headline: string
  caption: string
  /**
   * The NEWS sources of the story — feed-article URLs the pick was written from.
   *
   * NEVER the clip's permalink. That is provenance for the FOOTAGE, it lives in the footage record,
   * and putting it here would make a reel's only "source" an Instagram post: a social-only cited
   * set, which `derivePipelineContentClass` must classify `factual_unverified` and BLOCK.
   */
  sources: Source[]
  videoUrl: string
  /** The reel's poster. Stored on `content`, never on `hero_image` — see the write below. */
  thumbnailUrl?: string | null
  durationSeconds: number
  /** The on-screen credit burned into the still, recorded so review can check it. */
  credit: string
  footage: ReelFootageProvenance
  /** `daily_plan_items.id`, when this reel was made for a plan item. */
  planItemId?: string | null
  conversationId?: string | null
  language?: string | null
  /** ENG-1040 — where in the reel its cover frame is; the publisher hands it to Instagram. */
  coverSeconds?: number | null
  /** ENG-1177 — the poster is a cleaned frame: the publisher sends it as the cover IMAGE. */
  coverCleaned?: boolean
  /** ENG-1033 — where the clip came from. Instagram when not said (every reel before this). */
  platform?: 'instagram' | 'tiktok' | 'x' | 'youtube'
  /** ENG-1178 — a slideshow: its own kind, and its carousel's content class (never recomputed). */
  kind?: MadeVideoKind
  contentClass?: string | null
  /** ENG-1178 — the carousel a slideshow was made from (one slideshow per carousel at a time). */
  slideshowOf?: string | null
  /**
   * ENG-1224 — a MORNING slideshow (ENG-1197): the carousel story's plan item whose slideshow offer a
   * person accepted. Once a person approves the slideshow it takes the next free video slot and
   * posts by itself (`morning-slideshow-slot.ts`). Never set on a slideshow made by hand.
   */
  morningPlanItemId?: string | null
  /** ENG-1179 — a video carousel: the carousel and the reel it was made from, and the carousel's slide images. */
  videoCarouselOf?: { carouselId: string; reelPieceId: string | null } | null
  imageUrls?: string[] | null
  /**
   * ENG-1269 — a style-matched video's own `content` (`styled-video.ts`), written as given instead of
   * the clip reel shape; with `videoUrl` empty the piece is a PLAN still being checked, not a video.
   */
  contentOverride?: Record<string, unknown> | null
  /** ENG-1269 — a styled video's plan is a `draft` (out of the review queue) until its video is made. */
  reviewStatus?: 'draft' | 'pending_review'
  /** ENG-1179 — the carousel's copy, so every carousel publish check runs on a video carousel too. */
  carouselCopy?: unknown
  /**
   * The height the video was cut to, 1350 or 1440. The approval preview reads this because a
   * video carousel has no render-variant row of its own.
   */
  carouselFrameHeight?: number
}

export type CreateReelOutputResult =
  | { ok: true; contentOutputId: string; runId: string }
  | {
      ok: false
      reason: string
      /** Present when a run was created before the failure — the caller deletes it. */
      runId?: string
      /**
       * A TRANSIENT read/write error, not a settled refusal. The caller must NOT delete the
       * uploaded reel on this: a database blip is not a reason to destroy a composed video that
       * a retry could still attach.
       */
      retryable?: boolean
    }

/**
 * The `content` jsonb a clip reel carries. Exported PURE so a test can build the exact row this
 * function writes — including the caption keys the publisher reads — without a database.
 */
export function buildReelContent(params: {
  headline: string
  caption: string
  credit: string
  durationSeconds: number
  footage: ReelFootageProvenance
  thumbnailUrl?: string | null
  planItemId?: string | null
  coverSeconds?: number | null
  coverCleaned?: boolean
  platform?: 'instagram' | 'tiktok' | 'x' | 'youtube'
  kind?: MadeVideoKind
  slideshowOf?: string | null
  morningPlanItemId?: string | null
  videoCarouselOf?: { carouselId: string; reelPieceId: string | null } | null
  /** The cut height of a video carousel, saved so the preview uses that frame. */
  carouselFrameHeight?: number
}): Record<string, unknown> {
  return {
    kind: params.kind ?? CLIP_REEL_KIND,
    ...(params.slideshowOf ? { slideshow_of: params.slideshowOf } : {}),
    ...(params.slideshowOf && params.morningPlanItemId ? { morning_plan_item_id: params.morningPlanItemId } : {}),
    ...(params.videoCarouselOf ? { video_carousel_of: params.videoCarouselOf.carouselId, ...(params.videoCarouselOf.reelPieceId ? { reel_of: params.videoCarouselOf.reelPieceId } : {}) } : {}),
    ...(typeof params.carouselFrameHeight === 'number' ? { carousel_frame_height: params.carouselFrameHeight } : {}),
    // Inside the closed ContentModality union. The sub-kind above is what says "clip reel".
    modality: 'video',
    agent_media_kind: AGENT_MEDIA_CONTENT_KIND,
    title: params.headline,
    headline: params.headline,
    // WHERE THE PUBLISHER LOOKS. See the module docblock; do not move this to `caption` alone.
    text: params.caption,
    caption: params.caption,
    duration_seconds: params.durationSeconds,
    on_screen_credit: params.credit,
    // The poster. NOT `hero_image`: that column is the piece's IMAGE deliverable, read by the
    // posting registry's image validators, the social post route, the WordPress featured image and
    // the detail panel — putting a video's poster there offers the reel as a photo post.
    ...(params.thumbnailUrl ? { thumbnail_url: params.thumbnailUrl } : {}),
    // ENG-1040 — the cover's place in the reel, for the publisher (Post for Me thumbnail_timestamp_ms).
    ...(typeof params.coverSeconds === 'number' ? { cover_seconds: params.coverSeconds } : {}),
    // ENG-1177 — the poster (`thumbnail_url`) is the cleaned cover; it goes to Instagram as the cover image.
    ...(params.coverCleaned && params.thumbnailUrl ? { cover_cleaned: true } : {}),
    // Provenance for the review checklist's third-party-media item.
    footage: {
      platform: params.platform ?? 'instagram',
      source_post_url: params.footage.source_post_url,
      owner_handle: params.footage.owner_handle,
      licence_note: params.footage.licence_note ?? null,
    },
    ...(params.planItemId ? { daily_plan_item_id: params.planItemId } : {}),
  }
}

/**
 * Resolve the format spec the way the agent's media path does: the exact PRESET name for the
 * duration, with the category pick only as a fallback.
 *
 * Without the preset lookup every reel anchors to whichever active video spec sorts first by name —
 * `'1-3 minute video'` — so a 24-second reel is labelled as a piece three times its length
 * everywhere the spec name is shown.
 */
async function resolveReelFormatSpec(
  service: SupabaseClient,
  durationSeconds: number,
): Promise<{ id: string | null; error: string | null }> {
  const presetName = presetSpecNameForMediaModality('video', { seconds: durationSeconds })
  const preset = await service
    .from('format_specs')
    .select('id')
    .eq('is_active', true)
    .eq('spec_name', presetName)
    .maybeSingle()
  if (preset.error) return { id: null, error: preset.error.message }
  const presetId = (preset.data as { id?: string } | null)?.id
  if (presetId) return { id: presetId, error: null }

  const anySpec = await service
    .from('format_specs')
    .select('id')
    .eq('is_active', true)
    .eq('format', REEL_FORMAT_CATEGORY)
    .order('spec_name')
    .limit(1)
    .maybeSingle()
  if (anySpec.error) return { id: null, error: anySpec.error.message }
  return { id: (anySpec.data as { id?: string } | null)?.id ?? null, error: null }
}

export async function createClipReelContentOutput(
  service: SupabaseClient,
  params: CreateReelOutputParams,
): Promise<CreateReelOutputResult> {
  // The lens pin and its reason strings come from the media bridge — one derivation, so this path
  // cannot drift from the one every other agent-media row uses.
  const [anchors, spec] = await Promise.all([
    resolveRunAnchors(service, params.workspaceId, 'video'),
    resolveReelFormatSpec(service, params.durationSeconds),
  ])

  // A READ ERROR is not an absence. Reporting a transient DB failure as "no active video format
  // spec" made the caller delete a perfectly good uploaded reel.
  if (spec.error) {
    return { ok: false, reason: `format_spec_read_failed: ${spec.error}`, retryable: true }
  }
  const formatSpecId = spec.id ?? anchors.formatSpecId
  if (!formatSpecId) return { ok: false, reason: 'no active video format spec' }

  if (anchors.lensVersionId === null) {
    console.warn(`[clip-reel] creating a reel output with NO voice pin: ${anchors.lensReason}`)
  }

  const content = params.contentOverride ?? buildReelContent(params)
  const sources = params.sources ?? []
  // Sources exist but are all social → `factual_unverified`, which BLOCKS. Never `creative`: that
  // is the fail-open direction and it is what a bare `hasNonSocialSource` boolean produced.
  const contentClass = params.contentClass ?? derivePipelineContentClass(null, sources.length > 0, hasNonSocialSource(sources))

  const { data: run, error: runErr } = await service
    .from('runs')
    .insert({
      publisher_id: params.ownerUserId,
      lens_version_id: anchors.lensVersionId,
      format_spec_id: formatSpecId,
      status: 'completed',
      client_workspace_id: params.workspaceId,
      ...(params.conversationId ? { conversation_id: params.conversationId } : {}),
      metadata: withNoReaderFacingTextRecord(
        {
          agent_media: {
            modality: 'video',
            kind: params.kind ?? CLIP_REEL_KIND,
            ...(anchors.lensVersionId === null ? { lens_unpinned_reason: anchors.lensReason } : {}),
          },
          clip_reel: {
            source_post_url: params.footage.source_post_url,
            owner_handle: params.footage.owner_handle,
            ...(params.planItemId ? { daily_plan_item_id: params.planItemId } : {}),
          },
        },
        { payloadKind: AGENT_MEDIA_CONTENT_KIND },
      ),
    })
    .select('id')
    .single()

  if (runErr || !run) {
    return { ok: false, reason: `failed to create run: ${runErr?.message ?? 'unknown'}` }
  }

  const { data: output, error: outErr } = await service
    .from('content_outputs')
    .insert({
      run_id: run.id,
      client_workspace_id: params.workspaceId,
      // ENG-563 — the same voice pin the run carries, recorded on the piece itself. Media pieces
      // are not written against an editorial guideline, so only the lens is stamped here; the
      // guideline column stays NULL, which for this path means "no such document was involved".
      lens_version_id: anchors.lensVersionId,
      content,
      // The registry's Instagram/reel validator reads exactly these two fields.
      video_url: params.videoUrl || null,
      // ENG-1269 — a styled video's plan has no video yet: it is not offered anywhere to post.
      video_status: params.videoUrl ? 'completed' : 'processing',
      // ENG-1179 — a video carousel's slides 2+ (the publisher sends the video first, then these).
      ...(params.imageUrls?.length ? { generated_image_urls: params.imageUrls } : {}),
      ...(params.carouselCopy ? { carousel_copy: params.carouselCopy } : {}),
      sources,
      research_derived: sources.length > 0,
      content_class: contentClass,
      review_status: params.reviewStatus ?? 'pending_review',
      is_current: true,
      ...(params.language ? { language: params.language } : {}),
    })
    .select('id')
    .single()

  if (outErr || !output) {
    // A "completed" run with no output is a row nothing will ever reach. Remove it rather than
    // leaving it to be counted by anything that reads runs.
    const { error: cleanupErr } = await service.from('runs').delete().eq('id', run.id)
    if (cleanupErr) {
      console.warn('[clip-reel] failed to remove the orphaned run row:', cleanupErr.message)
    }
    return {
      ok: false,
      reason: `failed to create content output: ${outErr?.message ?? 'unknown'}`,
      runId: run.id,
    }
  }

  return { ok: true, contentOutputId: output.id, runId: run.id }
}

/**
 * ENG-1039 — a reviewer's change re-renders the SAME piece: the content row is updated in place (new
 * video, cover, headline, caption) and goes back to `pending_review`, because the video a person
 * approved is no longer the one that would post. One row per story, never a second piece in the
 * Library for each edit.
 */
export async function updateClipReelContentOutput(
  service: SupabaseClient,
  contentOutputId: string,
  params: Omit<CreateReelOutputParams, 'workspaceId' | 'ownerUserId' | 'sources' | 'conversationId' | 'language'>,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const content = buildReelContent({
    headline: params.headline,
    caption: params.caption,
    credit: params.credit,
    durationSeconds: params.durationSeconds,
    footage: params.footage,
    thumbnailUrl: params.thumbnailUrl,
    planItemId: params.planItemId,
    coverSeconds: params.coverSeconds,
    coverCleaned: params.coverCleaned,
    platform: params.platform,
  })
  // The row is updated in place. Read the version log first so a reject on the previous
  // video stays on that version when this one replaces it.
  const logBefore = await readPieceLogSnapshot(service, contentOutputId).catch(() => null)
  const { error } = await service
    .from('content_outputs')
    .update({
      content,
      video_url: params.videoUrl,
      video_status: 'completed',
      review_status: 'pending_review',
      reviewed_by: null,
      reviewed_at: null,
    })
    .eq('id', contentOutputId)
  if (error) return { ok: false, reason: error.message }
  const maker = creatorLabel({ unattended: true })
  await appendPieceVersion(service, logBefore, {
    createdBy: maker.createdBy,
    createdByKind: maker.createdByKind,
    changed: 'The video was made again.',
    key: `reel:${params.videoUrl}`,
  })
  return { ok: true }
}
