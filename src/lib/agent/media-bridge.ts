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
 *      current lens + a video format spec.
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
import { categoryForModality, type ContentModality } from '@/lib/content/format-intent'
import type { Source } from '@/lib/content/sources'
import type { ContentClass } from '@/lib/content/content-class'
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

/** Marker so `content_outputs` written by this bridge are identifiable + de-dupable. */
export const AGENT_MEDIA_CONTENT_KIND = 'agent_media'

/** Marker for the multi-scene storyboard feed item the agent creates for review (U5). */
export const AGENT_VIDEO_STORYBOARD_KIND = 'agent_video_storyboard'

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
): Promise<{ id: string; run_id: string } | null> {
  const { data } = await serviceClient
    .from('content_outputs')
    .select('id, run_id')
    .eq('client_workspace_id', workspaceId)
    .eq('content->>source_generation_id', genId)
    .eq('is_current', true)
    // order+limit(1) so a rare duplicate (the check-then-insert has no supporting unique index yet —
    // F-uniq) resolves to the oldest canonical row instead of making .maybeSingle() throw on >1,
    // which would otherwise wedge every future sync for that generation.
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle()
  return (data as { id: string; run_id: string } | null) ?? null
}

/**
 * Resolve the NOT-NULL FK anchors a `runs` row needs (`lens_version_id`, `format_spec_id`) for this
 * workspace + modality. Returns nulls (never throws) when the workspace has no lens or no active
 * spec of the modality's category — the caller degrades to "not linked" rather than 500ing.
 */
async function resolveRunAnchors(
  serviceClient: SupabaseClient,
  workspaceId: string,
  modality: ContentModality,
): Promise<{ lensVersionId: string | null; formatSpecId: string | null }> {
  const { data: ws } = await serviceClient
    .from('client_workspaces')
    .select('lens_id')
    .eq('id', workspaceId)
    .maybeSingle()
  const lensId = (ws as { lens_id?: string | null } | null)?.lens_id ?? null

  let lensVersionId: string | null = null
  if (lensId) {
    const { data: lv } = await serviceClient
      .from('lens_versions')
      .select('id')
      .eq('lens_id', lensId)
      .eq('is_current', true)
      .order('version_number', { ascending: false })
      .limit(1)
      .maybeSingle()
    lensVersionId = (lv as { id?: string } | null)?.id ?? null
  }

  const { data: spec } = await serviceClient
    .from('format_specs')
    .select('id')
    .eq('is_active', true)
    .eq('format', categoryForModality(modality))
    .order('spec_name')
    .limit(1)
    .maybeSingle()
  const formatSpecId = (spec as { id?: string } | null)?.id ?? null

  return { lensVersionId, formatSpecId }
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
}): Promise<LinkGenerationResult> {
  const { serviceClient, workspaceId, actorUserId, generationRef, modality, conversationId, title, sources, researchDerived, contentClass } = params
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
    await serviceClient
      .from('content_outputs')
      .update({ video_status: videoStatus, ...(videoUrl ? { video_url: videoUrl } : {}) })
      .eq('id', existing.id)
    await serviceClient.from('runs').update({ status: videoStatus }).eq('id', existing.run_id)
    return { linked: true, created: false, contentOutputId: existing.id, runId: existing.run_id }
  }

  // 4. Resolve the run anchors; degrade gracefully if the workspace isn't set up for a run.
  const { lensVersionId, formatSpecId } = await resolveRunAnchors(serviceClient, workspaceId, modality)
  if (!lensVersionId || !formatSpecId) {
    return {
      linked: false,
      reason: !lensVersionId ? 'workspace has no current lens version' : 'no active video format spec',
    }
  }

  // 5. Create the lightweight run (anchored to the workspace + human actor) + the feed row.
  const { data: run, error: runErr } = await serviceClient
    .from('runs')
    .insert({
      publisher_id: actorUserId,
      lens_version_id: lensVersionId,
      format_spec_id: formatSpecId,
      // Track the real generation state, not a blanket 'completed': the in-flight run watcher keys
      // its pending-indicator + completion-toast off runs.status ('processing' is in-flight;
      // 'completed'/'failed' are terminal). Later transitions are kept in lockstep via the sync path.
      status: videoStatus,
      client_workspace_id: workspaceId,
      ...(conversationId ? { conversation_id: conversationId } : {}),
      metadata: { agent_media: { table: generationRef.table, id: genId, modality } },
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
      content: {
        kind: AGENT_MEDIA_CONTENT_KIND,
        modality,
        source_generation_id: genId,
        source_table: generationRef.table,
        title: title ?? `${modality} (agent)`,
      },
      video_status: videoStatus,
      ...(videoUrl ? { video_url: videoUrl } : {}),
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
 * the workspace's current lens + the active video format spec. Returns `{ ok: false, reason }` (never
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

  const { lensVersionId, formatSpecId } = await resolveRunAnchors(serviceClient, workspaceId, 'video')
  if (!lensVersionId || !formatSpecId) {
    return {
      ok: false,
      reason: !lensVersionId ? 'workspace has no current lens version' : 'no active video format spec',
    }
  }

  const { data: run, error: runErr } = await serviceClient
    .from('runs')
    .insert({
      publisher_id: actorUserId,
      lens_version_id: lensVersionId,
      format_spec_id: formatSpecId,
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
