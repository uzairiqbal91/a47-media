/**
 * Workspace scoping bridge for agent-triggered media generations (U3).
 *
 * Every AI-media surface (AI Videos, AI Avatars, Story Studio) is `publisher_id`-scoped with no
 * workspace boundary. When the agent triggers one of them inside a client workspace, this module is
 * the SINGLE choke point that makes the result workspace-attributable and feed-visible:
 *
 *   1. it stamps `client_workspace_id` on the publisher-scoped generation row, and
 *   2. it creates a workspace-scoped `content_outputs` feed row (the feed's source of truth) —
 *      which, per the schema, is FK-bound to a `runs` row (`content_outputs.run_id`/`content` are both
 *      NOT NULL), so the bridge first creates a lightweight `runs` row anchored to the workspace's
 *      APPROVED lens version (via `resolveApprovedLensVersion`, R40) + a video format spec. When
 *      no approved version exists to pin, a POST-SPEND link still lands — with a NULL voice pin
 *      and the reason recorded — because a paid generation must never vanish from the feed.
 *
 * The generation table stays `publisher_id`-owned; the workspace column + the `content_outputs` row
 * are the workspace boundary. Reads that the agent can reach MUST filter on `client_workspace_id`
 * (see `agent-tools.ts` list/status executors) so a multi-workspace staff actor never sees a sibling
 * workspace's generations (the RAG-leak class).
 *
 * Authorization is NOT re-checked here — `executeAgentTool` already re-runs `resolveWorkspaceActor`
 * on every dispatch; the bridge runs as the resolved human actor (`actorUserId`) with the service
 * client. It is BEST-EFFORT from the caller's view: the paid generation already succeeded, so a
 * feed-linking miss is logged, never fatal.
 */

import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { resolveApprovedLensVersion } from '@/lib/lens/approved-lens'
import {
  categoryForModality,
  presetSpecNameForMediaModality,
  type ContentModality,
} from '@/lib/content/format-intent'
import type { Source } from '@/lib/content/sources'
import type { ContentClass } from '@/lib/content/content-class'
import { withNoReaderFacingTextRecord } from '@/lib/content/slop/record'
import { AGENT_MEDIA_CONTENT_KIND, AGENT_VIDEO_STORYBOARD_KIND } from '@/lib/content/agent-media-kinds'
import type { StoryboardSection } from '@/lib/agent/video/build-storyboard'

export type MediaGenerationTable = 'ai_avatar_generations' | 'ai_video_generations'

export interface GenerationRef {
  table: MediaGenerationTable
  id: string
}

export interface LinkGenerationResult {
  linked: boolean
  reason?: string
  created?: boolean
  contentOutputId?: string
  runId?: string
}

/**
 * The `content.kind` markers this bridge writes. DECLARED in `@/lib/content/agent-media-kinds` and
 * re-exported here so they stay discoverable beside the writer — the declaration has to sit in a
 * dependency-free module because `feed-image-status.ts` reads them and is client-safe, while this
 * file is not.
 */
export {
  AGENT_MEDIA_CONTENT_KIND,
  AGENT_VIDEO_STORYBOARD_KIND,
  CLIP_REEL_KIND,
} from '@/lib/content/agent-media-kinds'

/** Map a generation-row status onto the `content_outputs.video_status` the feed renders. */
function toVideoStatus(status: unknown): 'processing' | 'completed' | 'failed' {
  if (status === 'completed') return 'completed'
  if (status === 'failed' || status === 'cancelled') return 'failed'
  return 'processing'
}

/** Read the minimal shared shape from either generation table (status + completed URL). */
async function readGenerationRow(
  serviceClient: SupabaseClient,
  ref: GenerationRef,
): Promise<{ status: unknown; video_url: string | null } | null> {
  const { data } = await serviceClient
    .from(ref.table)
    .select('status, video_url')
    .eq('id', ref.id)
    .maybeSingle()
  return (data as { status: unknown; video_url: string | null } | null) ?? null
}

/** The existing bridge-written feed row for this generation, if any (idempotency key). */
async function findExistingFeedRow(
  serviceClient: SupabaseClient,
  workspaceId: string,
  genId: string,
): Promise<{ id: string; run_id: string; content_class?: string | null } | null> {
  const { data } = await serviceClient
    .from('content_outputs')
    .select('id, run_id, content_class')
    .eq('client_workspace_id', workspaceId)
    .eq('content->>source_generation_id', genId)
    .eq('is_current', true)
    // order+limit(1) so a rare duplicate (the check-then-insert has no supporting unique index yet —
    // F-uniq) resolves to the oldest canonical row instead of making .maybeSingle() throw on >1,
    // which would otherwise wedge every future sync for that generation.
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle()
  return (data as { id: string; run_id: string; content_class?: string | null } | null) ?? null
}

/**
 * The lens half of a run's anchors, as a discriminated pair: either a pinned APPROVED version or
 * a null pin WITH the reason it is null. The reason lives here — the one derivation — so no call
 * site re-maps outcomes to strings (and no call site can drift).
 */
export type LensPin =
  | { lensVersionId: string; lensReason?: undefined }
  | { lensVersionId: null; lensReason: string }

/**
 * Resolve the workspace's voice pin through `resolveApprovedLensVersion` (R40 · ENG-256): the run
 * is pinned to the APPROVED version. The old newest-`is_current` read meant that after a
 * re-generate, every agent media run — and every downstream reader of the pinned version — ran on
 * an unapproved draft, the exact defect U3 closed for the other two readers. Outcome by outcome:
 *
 *   - `definitive`         → pin it (the approved voice, whether or not it is still current). On
 *                            personal workspaces this INCLUDES the legacy definitive qa/sample
 *                            rows promoted before the master-only rule: personal behavior aligns
 *                            with the shared resolver (R26 — orchestrator and brand-identity have
 *                            served definitive-first since #511), it is not frozen at the old
 *                            newest-current read.
 *   - `newest_current`     → pin it (sample/qa lenses with no definitive version — the ordinary
 *                            personal-workspace arm).
 *   - `awaiting_promotion` → NO pin. A master lens nobody has promoted has no approved voice;
 *                            silently degrading to its draft is the bug this replaces.
 *   - `none` / `error`     → no pin, with the true cause named — a read failure is not "no lens",
 *                            and a discarded `client_workspaces` read error is not "workspace has
 *                            no lens" either (each gets its own reason).
 */
export async function resolveLensPin(
  serviceClient: SupabaseClient,
  workspaceId: string,
): Promise<LensPin> {
  const { data: ws, error: wsError } = await serviceClient
    .from('client_workspaces')
    .select('lens_id')
    .eq('id', workspaceId)
    .maybeSingle()
  if (wsError) {
    console.error('[media-bridge] workspace lens lookup failed', {
      workspaceId,
      error: wsError.message,
    })
    return { lensVersionId: null, lensReason: 'workspace lens lookup failed (transient read error — retryable)' }
  }
  const lensId = (ws as { lens_id?: string | null } | null)?.lens_id ?? null
  if (!lensId) return { lensVersionId: null, lensReason: 'workspace has no lens' }

  const resolution = await resolveApprovedLensVersion(serviceClient, lensId)
  switch (resolution.outcome) {
    case 'definitive':
    case 'newest_current':
      return { lensVersionId: resolution.version.id }
    case 'awaiting_promotion':
      return {
        lensVersionId: null,
        lensReason: 'workspace master lens is awaiting promotion — refusing to pin an unapproved draft',
      }
    case 'none':
      return { lensVersionId: null, lensReason: 'workspace lens has no versions' }
    case 'error':
      return { lensVersionId: null, lensReason: 'approved-lens resolution failed (retryable)' }
  }
}

/**
 * Resolve the anchors a `runs` row needs (`lens_version_id`, `format_spec_id`) for this workspace
 * + modality. Never throws. The two reads are independent, so they run in parallel.
 *
 * `format_spec_id` stays a hard requirement (NOT NULL, no meaningful absence). The lens pin is a
 * {@link LensPin}: `runs.lens_version_id` is nullable (migration
 * `20260807_runs_lens_version_id_nullable.sql`) precisely so a POST-SPEND caller can link a paid
 * generation with no voice pin rather than lose it from the feed — see the policy note at the
 * `linkGenerationToWorkspace` call site.
 */
export async function resolveRunAnchors(
  serviceClient: SupabaseClient,
  workspaceId: string,
  modality: ContentModality,
  /** ENG-2423: when set for video/carousel, prefer the named duration/slide preset over alphabetical first. */
  hints?: { seconds?: number; slides?: number },
): Promise<LensPin & { formatSpecId: string | null }> {
  const preferNamed = modality !== 'text'
    && ((typeof hints?.seconds === 'number' && hints.seconds > 0)
      || (typeof hints?.slides === 'number' && hints.slides > 0))
  const namedPreset = preferNamed
    ? presetSpecNameForMediaModality(modality, {
      ...(typeof hints?.seconds === 'number' ? { seconds: hints.seconds } : {}),
      ...(typeof hints?.slides === 'number' ? { slides: hints.slides } : {}),
    })
    : null

  const [lensPin, named, anySpec] = await Promise.all([
    resolveLensPin(serviceClient, workspaceId),
    namedPreset
      ? serviceClient
        .from('format_specs')
        .select('id')
        .eq('is_active', true)
        .eq('spec_name', namedPreset)
        .maybeSingle()
      : Promise.resolve({ data: null as { id?: string } | null, error: null }),
    serviceClient
      .from('format_specs')
      .select('id')
      .eq('is_active', true)
      .eq('format', categoryForModality(modality))
      .order('spec_name')
      .limit(1)
      .maybeSingle(),
  ])
  const namedId = ((named.data ?? null) as { id?: string } | null)?.id ?? null
  const anyId = ((anySpec.data ?? null) as { id?: string } | null)?.id ?? null
  return { ...lensPin, formatSpecId: namedId ?? anyId }
}

/**
 * Link a publisher-scoped media generation into a client workspace: stamp the workspace id on the
 * generation row AND create-or-sync its `content_outputs` feed row. Idempotent — a second call for
 * the same generation updates the existing feed row instead of creating a duplicate.
 */
export async function linkGenerationToWorkspace(params: {
  serviceClient: SupabaseClient
  workspaceId: string
  actorUserId: string
  generationRef: GenerationRef
  modality: ContentModality
  conversationId?: string | null
  /** Optional feed title/summary; defaults to a modality label. */
  title?: string
  /** Research provenance (#provenance): normalized sources from the backing article, when the media
   *  was generated from research. Persisted so the publish gate can require them in the caption. */
  sources?: Source[]
  researchDerived?: boolean
  /** Internal content class (U5 / R18) — derived from server-side turn state by the media executor.
   *  Absent only on the reconciler backfill leg, which has no research context (lands NULL → the gate
   *  treats a post-migration NULL as unverified, the safe/blocking direction). */
  contentClass?: ContentClass | null
  /** ENG-404 U3 (R3) — the resolved language for this piece; omitted leaves the column NULL. */
  language?: string | null
  /** ENG-2423: clip length so the feed card's format_spec matches (e.g. 15s → "30-second video"). */
  durationSeconds?: number
}): Promise<LinkGenerationResult> {
  const { serviceClient, workspaceId, actorUserId, generationRef, modality, conversationId, title, sources, researchDerived, contentClass, language, durationSeconds } = params
  const genId = generationRef.id

  // 1. Stamp the workspace id on the generation row (idempotent, best-effort). A stamp miss leaves
  //    the generation invisible to the workspace-scoped avatar executors (get/list/delete), so we
  //    surface it rather than swallow the error — the feed row below still makes the item visible.
  const { error: stampErr } = await serviceClient
    .from(generationRef.table)
    .update({ client_workspace_id: workspaceId })
    .eq('id', genId)
  if (stampErr) {
    console.warn(
      `[media-bridge] failed to stamp client_workspace_id on ${generationRef.table}/${genId} — avatar executors won't see it:`,
      stampErr.message,
    )
  }

  // 2. Read the generation's current state so the feed row reflects it.
  const gen = await readGenerationRow(serviceClient, generationRef)
  const videoStatus = toVideoStatus(gen?.status)
  const videoUrl = videoStatus === 'completed' ? gen?.video_url ?? null : null

  // 3. Idempotency: reflect state into an existing feed row rather than duplicating it — and keep the
  //    anchor run's status in lockstep so the in-flight run watcher clears/fires correctly.
  const existing = await findExistingFeedRow(serviceClient, workspaceId, genId)
  if (existing) {
    // ENG-2194: a caller that knows the class fills it in on a card that has none (one the backfill
    // opened first, or one opened before the class was passed). A class already set is never changed.
    const fillClass = contentClass && !existing.content_class ? { content_class: contentClass } : {}
    await serviceClient
      .from('content_outputs')
      .update({ video_status: videoStatus, ...(videoUrl ? { video_url: videoUrl } : {}), ...fillClass })
      .eq('id', existing.id)
    await serviceClient.from('runs').update({ status: videoStatus }).eq('id', existing.run_id)
    return { linked: true, created: false, contentOutputId: existing.id, runId: existing.run_id }
  }

  // 4. Resolve the run anchors. This is a POST-SPEND path — the generation is already paid — so
  //    the policy is: NEVER lose a paid generation from the feed. A missing voice pin does not
  //    refuse the link; the run is created with `lens_version_id: null` and the reason recorded in
  //    its metadata (R40 still holds — no draft is ever pinned; there is simply no voice). Only a
  //    missing format spec still refuses, because `runs.format_spec_id` has no meaningful absence.
  //    Contrast `createStoryboardFeedItem` below: PRE-SPEND, so it refuses instead.
  const anchors = await resolveRunAnchors(
    serviceClient,
    workspaceId,
    modality,
    typeof durationSeconds === 'number' && durationSeconds > 0 ? { seconds: durationSeconds } : undefined,
  )
  if (!anchors.formatSpecId) {
    return { linked: false, reason: 'no active video format spec' }
  }
  if (anchors.lensVersionId === null) {
    console.warn(
      `[media-bridge] linking ${generationRef.table}/${genId} with NO voice pin: ${anchors.lensReason}`,
    )
  }

  // 5. Create the lightweight run (anchored to the workspace + human actor) + the feed row.
  const { data: run, error: runErr } = await serviceClient
    .from('runs')
    .insert({
      publisher_id: actorUserId,
      lens_version_id: anchors.lensVersionId,
      format_spec_id: anchors.formatSpecId,
      // Track the real generation state, not a blanket 'completed': the in-flight run watcher keys
      // its pending-indicator + completion-toast off runs.status ('processing' is in-flight;
      // 'completed'/'failed' are terminal). Later transitions are kept in lockstep via the sync path.
      status: videoStatus,
      client_workspace_id: workspaceId,
      ...(conversationId ? { conversation_id: conversationId } : {}),
      // ENG-447 U4 (R18, KTD9) — the explicit NO-TEXT record, written where the run is created.
      //
      // This payload is a POINTER to a generated media file: `kind`, `modality`,
      // `source_generation_id` and a title, with no reader-facing prose in it at all. It never
      // reaches the pipeline's seam block, so it never writes a filter record — and five completed
      // video runs in the 30 days to 2026-08-29 are exactly this shape.
      //
      // "No record" cannot say whether the piece had no text or whether a field reader is missing
      // for a shape that does. Writing the claim down turns a silence into a checkable fact, which
      // is the same rule this repo applies to a correct skip anywhere else.
      metadata: withNoReaderFacingTextRecord(
        {
          agent_media: {
            table: generationRef.table,
            id: genId,
            modality,
            // The recorded half of the no-pin policy: WHY this run carries no voice. Absent on a
            // pinned run, so its presence is itself the marker.
            ...(anchors.lensVersionId === null ? { lens_unpinned_reason: anchors.lensReason } : {}),
          },
        },
        { payloadKind: AGENT_MEDIA_CONTENT_KIND },
      ),
    })
    .select('id')
    .single()

  if (runErr || !run) {
    return { linked: false, reason: `failed to create run: ${runErr?.message ?? 'unknown'}` }
  }

  const { data: output, error: outErr } = await serviceClient
    .from('content_outputs')
    .insert({
      run_id: run.id,
      client_workspace_id: workspaceId,
      // ENG-563 — the same voice pin the run carries, recorded on the piece itself. Media pieces
      // are not written against an editorial guideline, so only the lens is stamped here; the
      // guideline column stays NULL, which for this path means "no such document was involved".
      lens_version_id: anchors.lensVersionId,
      content: {
        kind: AGENT_MEDIA_CONTENT_KIND,
        modality,
        source_generation_id: genId,
        source_table: generationRef.table,
        title: title ?? `${modality} (agent)`,
      },
      video_status: videoStatus,
      ...(videoUrl ? { video_url: videoUrl } : {}),
      // ENG-404 U3 (R3) — one language per piece, recorded where the piece is created. Chat-origin
      // media is English unless the operator named an allowed language; the caller resolves it
      // through `resolveGenerationLanguage` and passes the result, so nothing here guesses.
      ...(language ? { language } : {}),
      ...(researchDerived ? { sources: sources ?? [], research_derived: true } : {}),
      // Every new row carries an explicit class (U5 / R18) — from server-side turn state, not source
      // length. Always written (null on the context-less backfill leg) so a missed site can't slip.
      content_class: contentClass ?? null,
      review_status: 'draft',
      is_current: true,
    })
    .select('id')
    .single()

  if (outErr || !output) {
    return { linked: false, runId: run.id, reason: `failed to create content output: ${outErr?.message ?? 'unknown'}` }
  }

  return { linked: true, created: true, contentOutputId: output.id, runId: run.id }
}

export interface CreateStoryboardResult {
  ok: boolean
  reason?: string
  contentOutputId?: string
  runId?: string
}

/**
 * Create the multi-scene STORYBOARD feed item (U5): a lightweight `runs` row whose
 * `storyboard.sections` holds the scene plan (the shape `get_video_assembly`/`reorder_video_scenes`
 * parse) + its workspace-scoped `content_outputs` row in `review_status='pending_review'` /
 * `video_status='storyboarding'`. This is the review gate (R4) — NO credits are spent and NO render
 * fires; the render only runs after the operator approves.
 *
 * Reuses {@link resolveRunAnchors} so the run's NOT-NULL `lens_version_id`/`format_spec_id` come from
 * the workspace's approved lens version + the active video format spec. Returns `{ ok: false, reason }` (never
 * throws) when the workspace isn't set up for a run, so the caller surfaces a clear message.
 */
export async function createStoryboardFeedItem(params: {
  serviceClient: SupabaseClient
  workspaceId: string
  /** The human actor (`agent_tasks.triggered_by`) — the run is attributed to them. */
  actorUserId: string
  sections: StoryboardSection[]
  title: string
  /** Aspect ratio + visual style the storyboard was built for — stored so the render (approve route
   *  and the resume cron) uses the SAME settings, not a possibly-changed Brand Kit default. */
  aspectRatio?: string | null
  visualStyle?: string | null
  /** Workspace content language for the `content_outputs.language` column (NOT NULL). */
  language?: string | null
  conversationId?: string | null
  /** Research provenance (#provenance): normalized sources from the backing article, when the video
   *  was generated from research (the agent passed an `article_id`). */
  sources?: Source[]
  researchDerived?: boolean
  /** Internal content class (U5 / R18) — derived from server-side turn state by the media executor. */
  contentClass?: ContentClass | null
}): Promise<CreateStoryboardResult> {
  const { serviceClient, workspaceId, actorUserId, sections, title, aspectRatio, visualStyle, language, conversationId, sources, researchDerived, contentClass } = params

  if (!sections.length) return { ok: false, reason: 'storyboard has no scenes' }
  // Defense in depth for callers/tests that construct sections outside buildAgentStoryboard.
  // Once assigned, IDs survive every whole-array rewrite and are never derived from position.
  const versionedSections = sections.map((section) => ({
    ...section,
    scene_id: section.scene_id || randomUUID(),
  }))

  // PRE-SPEND: no credits have been charged yet (the render fires only after operator approval),
  // so refusing here loses nothing — and the reason is SURFACED, not swallowed: the one caller
  // (`executeGenerateVideo`, multi-scene arm) returns it to the operator as
  // "Storyboard could not be saved: <reason>". Contrast the POST-SPEND link above, which links
  // with a null pin instead.
  const anchors = await resolveRunAnchors(serviceClient, workspaceId, 'video')
  if (anchors.lensVersionId === null) {
    return { ok: false, reason: anchors.lensReason }
  }
  if (!anchors.formatSpecId) {
    return { ok: false, reason: 'no active video format spec' }
  }

  const { data: run, error: runErr } = await serviceClient
    .from('runs')
    .insert({
      publisher_id: actorUserId,
      lens_version_id: anchors.lensVersionId,
      format_spec_id: anchors.formatSpecId,
      status: 'draft',
      client_workspace_id: workspaceId,
      ...(conversationId ? { conversation_id: conversationId } : {}),
      storyboard: { assembly_version: 1, sections: versionedSections },
      metadata: { agent_video: { storyboard: true, aspectRatio: aspectRatio ?? null, visualStyle: visualStyle ?? null } },
    })
    .select('id')
    .single()

  if (runErr || !run) {
    return { ok: false, reason: `failed to create run: ${runErr?.message ?? 'unknown'}` }
  }

  const { data: output, error: outErr } = await serviceClient
    .from('content_outputs')
    .insert({
      run_id: run.id,
      client_workspace_id: workspaceId,
      // ENG-563 — the same voice pin the run carries, recorded on the piece itself. Media pieces
      // are not written against an editorial guideline, so only the lens is stamped here; the
      // guideline column stays NULL, which for this path means "no such document was involved".
      lens_version_id: anchors.lensVersionId,
      content: {
        kind: AGENT_VIDEO_STORYBOARD_KIND,
        modality: 'video',
        title,
        scene_count: sections.length,
      },
      video_status: 'storyboarding',
      review_status: 'pending_review',
      ...(language ? { language } : {}),
      ...(researchDerived ? { sources: sources ?? [], research_derived: true } : {}),
      // Every new row carries an explicit class (U5 / R18) — from server-side turn state, not source
      // length. Always written so the storyboard→render path can't slip through unclassified.
      content_class: contentClass ?? null,
      is_current: true,
    })
    .select('id')
    .single()

  if (outErr || !output) {
    return { ok: false, runId: run.id, reason: `failed to create content output: ${outErr?.message ?? 'unknown'}` }
  }

  return { ok: true, contentOutputId: output.id, runId: run.id }
}

/**
 * ENG-2200: moves a workspace card from one file of a generation to a newer file of the same
 * generation (an ad's captioned copy). Compare-and-swap on the card's current file, so a card that
 * holds any other file is never touched, and a published card is never changed. Returns how many
 * cards moved; zero is normal (no card, or already moved). Throws on a database error.
 */
export async function pointFeedCardAtFile(
  serviceClient: SupabaseClient,
  ref: { generationId: string; workspaceId: string; fromUrl: string; toUrl: string },
): Promise<{ updated: number }> {
  const { data, error } = await serviceClient
    .from('content_outputs')
    .update({ video_url: ref.toUrl })
    .eq('client_workspace_id', ref.workspaceId)
    .eq('content->>source_generation_id', ref.generationId)
    .eq('is_current', true)
    .eq('video_url', ref.fromUrl)
    .neq('review_status', 'published')
    .select('id')
  if (error) throw new Error(error.message)
  return { updated: Array.isArray(data) ? data.length : 0 }
}

/**
 * Feed reconciler for jobs that finalize a generation OUTSIDE a request (the reupload/poll crons).
 * Reflects the generation's latest status + (permanent) video_url into the bridge-written feed row,
 * keeping the anchor run's status in lockstep so the in-flight watcher clears/fires correctly.
 *
 * CREATE-OR-SYNC: when no feed row exists yet AND the caller supplies `actorUserId`, it BACKFILLS the
 * link (the inline bridge may have been missed — process death, a transient throw, or a then-degraded
 * workspace), so a charged clip can't be permanently stranded out of the feed. Without an actor it
 * stays a pure no-op (a non-agent generation, or one we can't attribute). Idempotency is check-then-
 * act against the bridge's `source_generation_id` marker (a supporting partial-unique index is a
 * follow-up); the reupload CAS already serializes a given row, and the inline link ran at submit.
 */
export async function syncGenerationFeedRow(
  serviceClient: SupabaseClient,
  ref: GenerationRef & {
    workspaceId: string
    actorUserId?: string
    conversationId?: string | null
    title?: string
    /** Force the terminal 'failed' state even though the generation row still reads 'completed' —
     *  for a reupload give-up/expiry, where the render succeeded but the deliverable is permanently
     *  lost. Without this, the give-up leaves the run stuck at 'processing' forever. */
    markFailed?: boolean
  },
): Promise<{ synced: boolean; created?: boolean }> {
  const existing = await findExistingFeedRow(serviceClient, ref.workspaceId, ref.id)
  if (!existing) {
    // Backfill leg: the inline link was missed. Create it now if we can attribute the actor. Both
    // media tables (ai_avatar_generations / ai_video_generations) are the 'video' modality here.
    // (A give-up on a never-linked generation is vanishingly rare; the backfill reflects gen.status.)
    if (!ref.actorUserId) return { synced: false }
    const link = await linkGenerationToWorkspace({
      serviceClient,
      workspaceId: ref.workspaceId,
      actorUserId: ref.actorUserId,
      generationRef: { table: ref.table, id: ref.id },
      modality: 'video',
      conversationId: ref.conversationId ?? null,
      title: ref.title,
    })
    return { synced: link.linked, created: link.created }
  }

  const gen = await readGenerationRow(serviceClient, ref)
  const videoStatus = ref.markFailed ? 'failed' : toVideoStatus(gen?.status)
  const videoUrl = videoStatus === 'completed' ? gen?.video_url ?? null : null

  await serviceClient
    .from('content_outputs')
    .update({ video_status: videoStatus, ...(videoUrl ? { video_url: videoUrl } : {}) })
    .eq('id', existing.id)
  await serviceClient.from('runs').update({ status: videoStatus }).eq('id', existing.run_id)
  return { synced: true }
}
