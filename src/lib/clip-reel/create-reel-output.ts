/**
 * ENG-535 U4v — write the `content_outputs` row that makes a composed reel a publishable piece.
 *
 * ─── What "publishable as an Instagram reel" actually means here ───
 *
 * `getPostablePlatforms(format, specName, output)` (`src/lib/social/posting-registry.ts`) looks up
 * `POSTING_REGISTRY['<format>::<spec>'] ?? POSTING_REGISTRY['<format>']`. There are no `video::*`
 * keys, so EVERY video spec falls through to the `video` list, whose Instagram entry is
 * `{ postType: 'reel', validator: o => o.video_status === 'completed' && !!o.video_url }`. That is
 * the whole contract: `format_specs.format = 'video'` on the anchor run, plus a completed status and
 * a URL on the row. A test in `__tests__/create-reel-output.test.ts` asserts it against the row this
 * function builds, so a registry change that drops the reel entry fails here rather than at 13:00
 * on a client's slot.
 *
 * ─── Why a `runs` row is created first ───
 *
 * `content_outputs.run_id` and `content_outputs.content` are both NOT NULL, so a feed row cannot
 * exist without a run. This mirrors `media-bridge.ts`'s POST-SPEND policy exactly: the reel is
 * already composed and stored, so a missing voice pin does NOT refuse the write — the run is created
 * with `lens_version_id: null` and the reason recorded — while a missing active video format spec
 * still refuses, because `runs.format_spec_id` has no meaningful absence and a row without it could
 * never resolve a registry entry anyway.
 *
 * ─── review_status ───
 *
 * `pending_review`, never `published`. The routine's own execution run stamps approval from the plan
 * row's recorded decision and publishes at the slot time; nothing here may shortcut that, and
 * `review_status='published'` is a settlement state that belongs to the webhook/poll path.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { resolveApprovedLensVersion } from '@/lib/lens/approved-lens'
import { AGENT_MEDIA_CONTENT_KIND } from '@/lib/agent/media-bridge'
import { withNoReaderFacingTextRecord } from '@/lib/content/slop/record'
import { deriveMediaContentClass, hasNonSocialSource } from '@/lib/content/content-class'
import type { Source } from '@/lib/content/sources'

/** `content.kind` marker for a clip reel, nested under the agent-media kind the feed already knows. */
export const CLIP_REEL_MODALITY = 'clip_reel'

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
  sources: Source[]
  videoUrl: string
  thumbnailUrl?: string | null
  durationSeconds: number
  /** The on-screen credit that was burned into the still, recorded so review can check it. */
  credit: string
  footage: ReelFootageProvenance
  /** `daily_plan_items.id`, when this reel was made for a plan item. */
  planItemId?: string | null
  conversationId?: string | null
  language?: string | null
}

export type CreateReelOutputResult =
  | { ok: true; contentOutputId: string; runId: string }
  | { ok: false; reason: string }

/** The registry lookup key this row is built to satisfy. Imported by the test — never re-typed there. */
export const REEL_FORMAT_CATEGORY = 'video'

interface LensPin {
  lensVersionId: string | null
  lensReason?: string
}

async function resolveLensPin(client: SupabaseClient, workspaceId: string): Promise<LensPin> {
  const { data, error } = await client
    .from('client_workspaces')
    .select('lens_id')
    .eq('id', workspaceId)
    .maybeSingle()
  if (error) return { lensVersionId: null, lensReason: 'workspace lens lookup failed (retryable)' }
  const lensId = (data as { lens_id?: string | null } | null)?.lens_id ?? null
  if (!lensId) return { lensVersionId: null, lensReason: 'workspace has no lens' }

  const resolution = await resolveApprovedLensVersion(client, lensId)
  switch (resolution.outcome) {
    case 'definitive':
    case 'newest_current':
      return { lensVersionId: resolution.version.id }
    case 'awaiting_promotion':
      return { lensVersionId: null, lensReason: 'master lens is awaiting promotion — refusing to pin a draft' }
    case 'none':
      return { lensVersionId: null, lensReason: 'workspace lens has no versions' }
    default:
      return { lensVersionId: null, lensReason: 'approved-lens resolution failed (retryable)' }
  }
}

/**
 * The `content` jsonb a clip reel carries. Exported PURE so the posting-registry test can build the
 * exact row this function writes without a database.
 */
export function buildReelContent(params: {
  headline: string
  caption: string
  credit: string
  durationSeconds: number
  footage: ReelFootageProvenance
  planItemId?: string | null
}): Record<string, unknown> {
  return {
    kind: AGENT_MEDIA_CONTENT_KIND,
    modality: CLIP_REEL_MODALITY,
    title: params.headline,
    headline: params.headline,
    caption: params.caption,
    duration_seconds: params.durationSeconds,
    on_screen_credit: params.credit,
    // Provenance for the review checklist's third-party-media item: which post, whose account, and
    // the permission note the workspace recorded when it cleared that account.
    footage: {
      platform: 'instagram',
      source_post_url: params.footage.source_post_url,
      owner_handle: params.footage.owner_handle,
      licence_note: params.footage.licence_note ?? null,
    },
    ...(params.planItemId ? { daily_plan_item_id: params.planItemId } : {}),
  }
}

export async function createClipReelContentOutput(
  service: SupabaseClient,
  params: CreateReelOutputParams,
): Promise<CreateReelOutputResult> {
  const [pin, spec] = await Promise.all([
    resolveLensPin(service, params.workspaceId),
    service
      .from('format_specs')
      .select('id')
      .eq('is_active', true)
      .eq('format', REEL_FORMAT_CATEGORY)
      .order('spec_name')
      .limit(1)
      .maybeSingle(),
  ])

  const formatSpecId = ((spec.data ?? null) as { id?: string } | null)?.id ?? null
  if (!formatSpecId) return { ok: false, reason: 'no active video format spec' }
  if (pin.lensVersionId === null) {
    console.warn(`[clip-reel] creating a reel output with NO voice pin: ${pin.lensReason}`)
  }

  const content = buildReelContent(params)
  const researchDerived = hasNonSocialSource(params.sources ?? [])

  const { data: run, error: runErr } = await service
    .from('runs')
    .insert({
      publisher_id: params.ownerUserId,
      lens_version_id: pin.lensVersionId,
      format_spec_id: formatSpecId,
      status: 'completed',
      client_workspace_id: params.workspaceId,
      ...(params.conversationId ? { conversation_id: params.conversationId } : {}),
      metadata: withNoReaderFacingTextRecord(
        {
          agent_media: {
            modality: CLIP_REEL_MODALITY,
            ...(pin.lensVersionId === null ? { lens_unpinned_reason: pin.lensReason } : {}),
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
      content,
      // The registry's Instagram/reel validator reads exactly these two fields.
      video_url: params.videoUrl,
      video_status: 'completed',
      // `content_outputs` has no thumbnail column; `resolveFeedThumbnailUrl` reads `hero_image` as
      // the last link of the feed's picture chain, and no `video` registry entry validates on it,
      // so the reel's still lands there without making the row postable anywhere new.
      ...(params.thumbnailUrl
        ? { hero_image: { status: 'completed', image_url: params.thumbnailUrl } }
        : {}),
      // Sources are carried so the publish path's source gate has something to require. The class
      // is DERIVED from what the sources actually are (a social host is not a source), never
      // asserted — `deriveMediaContentClass` is the one place that decision is made.
      sources: params.sources ?? [],
      research_derived: researchDerived,
      content_class: deriveMediaContentClass(null, researchDerived),
      review_status: 'pending_review',
      is_current: true,
      ...(params.language ? { language: params.language } : {}),
    })
    .select('id')
    .single()

  if (outErr || !output) {
    return { ok: false, reason: `failed to create content output: ${outErr?.message ?? 'unknown'}` }
  }

  return { ok: true, contentOutputId: output.id, runId: run.id }
}
