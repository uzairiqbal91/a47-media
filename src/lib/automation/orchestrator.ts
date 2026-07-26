/**
 * Pipeline orchestrator — shared functions extracted from executeAutomation()
 * for reuse by both the automation cron and the agent loop.
 *
 * TRIAGE #296: Parallel extraction track, no dependency on workspace migrations.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { lensDataToMarkdown } from '@/lib/lens/lens-parser'
import { selectArticle } from './article-selector'
import {
  generateAnglesForRun,
  generateStoryboardForRun,
  generateContentForRun,
  synthesizeAudioForRun,
} from './pipeline'
import { selectBestAngle } from './angle-selector'
import { bindRunIntoComplianceGate } from '@/lib/compliance/gate-intake'
import { renderNativeGraphicForRun } from '@/lib/content/render-native-graphic'
import { IN_FLIGHT_RUN_STATUSES } from '@/lib/content/graphics-queue-status'
import type { FormatIntent } from '@/lib/content/format-intent'

// ─── Types ───

export interface PrepareRunInput {
  publisherId: string
  lensId: string
  formatSpecId: string
  /**
   * #369: free-form format for agent runs. When present, it's stamped onto
   * `runs.metadata.format_intent` and the generator honors it directly instead
   * of the fixed spec. Absent for every automation/wizard run (unchanged path).
   */
  formatIntent?: FormatIntent
  videoTypeId?: string
  automationId?: string
  /** For article selection — selection criteria from automation or agent request */
  selectionCriteria?: Record<string, unknown>
  /** Optional: pre-selected article (skips selectArticle()) */
  articleNewsId?: string
  /** Optional: pre-selected article title (for logging) */
  articleTitle?: string
  /** Optional: workspace ID to scope the run */
  clientWorkspaceId?: string
  /** Optional: the agent conversation that triggered this run (chat-scoped feed). */
  conversationId?: string
  /**
   * Plan 2026-07-22-004 (R10/KTD2): ad-hoc reference images for the render, as normalized
   * `{bucket}/{path}` strings ALREADY validated against `clientWorkspaceId` by the caller
   * (`resolveWorkspaceReferences`). Stamped onto `runs.metadata.ad_hoc_references` — the render
   * context is rebuilt from the run by `runId`, so an in-memory param would be dropped; the run
   * row is the carriage. The read side re-validates (`sanitizeAdHocReferencePaths`) because
   * `runs.metadata` is client-writable under `runs_update_own` RLS.
   */
  adHocReferences?: string[]
}

export interface PrepareRunResult {
  runId: string
  article: { news_id: string; title: string; summary?: string }
  lensVersion: { id: string; version_number: number; json_payload: Record<string, unknown> | null; lensName: string }
  lensMarkdown: string
  brandContext: string | null
  skipped?: false
}

export interface PrepareRunSkipped {
  skipped: true
  reason: string
}

export type PrepareRunOutput = PrepareRunResult | PrepareRunSkipped

export interface RouteByFormatResult {
  format: string
  isCarousel: boolean
  isAudio: boolean
  contentData: Record<string, unknown>
  storyboardData: Record<string, unknown>
  /** True when the piece entered the compliance gate and now awaits a human approval. */
  gatedForApproval: boolean
  /**
   * ENG-179 (R2/R6): the copy and caption landed but the PICTURE is queued for
   * `/api/cron/graphics-queue`. Callers must report "queued", never a finished graphic.
   */
  isGraphicQueued: boolean
}

// ─── prepareRun() ───

/**
 * Prepares a pipeline run: validates lens, selects article, creates run record,
 * fetches brand context. Used by both executeAutomation() and agent tool executors.
 *
 * Handles:
 * - Stale run cleanup (if automationId provided)
 * - In-progress guard (if automationId provided)
 * - Lens validation and loading
 * - Article selection (or accepts pre-selected article)
 * - Duplicate article guard (if automationId provided)
 * - Run record creation
 * - Brand context caching
 */
export async function prepareRun(
  input: PrepareRunInput,
  client: SupabaseClient
): Promise<PrepareRunOutput> {
  const {
    publisherId,
    lensId,
    formatSpecId,
    formatIntent,
    videoTypeId,
    automationId,
    selectionCriteria,
    articleNewsId,
    articleTitle: inputArticleTitle,
    clientWorkspaceId,
    conversationId,
    adHocReferences,
  } = input

  // If automation-scoped, clean up stale runs and check for in-progress
  if (automationId) {
    const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString()
    await client
      .from('runs')
      .update({ status: 'failed', skip_reason: 'Expired: stuck in generating for over 10 minutes' })
      .eq('automation_id', automationId)
      .eq('status', 'generating')
      .lt('created_at', tenMinutesAgo)

    // ENG-179: the queued graphic states count as in progress too.
    //
    // This guard is what stops a per-minute automation stacking runs on top of itself. A graphic run
    // now ends its turn at `awaiting_image` rather than `completed`, so a `generating`-only check
    // would see "nothing in progress" every single minute and enqueue another graphic — a runaway
    // queue that a one-render-per-tick worker could never drain.
    const { count: inProgressCount } = await client
      .from('runs')
      .select('*', { count: 'exact', head: true })
      .eq('automation_id', automationId)
      .in('status', Array.from(IN_FLIGHT_RUN_STATUSES))

    if (inProgressCount && inProgressCount > 0) {
      return { skipped: true, reason: 'run already in progress' }
    }
  }

  // Load House Lens
  const { data: lensData, error: lensError } = await client
    .from('lenses')
    .select(`
      id, name,
      lens_versions!inner (
        id, version_number, json_payload
      )
    `)
    .eq('id', lensId)
    .is('archived_at', null)
    .eq('lens_versions.is_current', true)
    .eq('lens_versions.is_definitive', true)
    .single()

  if (lensError || !lensData) {
    throw new Error('House Lens not found or archived')
  }

  const lensWithVersions = lensData as unknown as { name: string; lens_versions: Array<{ id: string; version_number: number; json_payload: Record<string, unknown> | null }> }
  const lensVersion = lensWithVersions.lens_versions[0]
  const lensMarkdown = lensVersion.json_payload
    ? lensDataToMarkdown(lensVersion.json_payload as unknown as Parameters<typeof lensDataToMarkdown>[0])
    : '(No creator lens defined)'

  // Select or validate article
  let article: { news_id: string; title: string; summary?: string }

  if (articleNewsId) {
    // Pre-selected article — validate it exists
    const { data: existingArticle } = await client
      .from('news')
      .select('news_id, title, summary')
      .eq('news_id', articleNewsId)
      .single()

    if (!existingArticle) {
      throw new Error(`Article not found: ${articleNewsId}`)
    }
    article = existingArticle
  } else if (selectionCriteria) {
    // Auto-select article
    const selected = await selectArticle(selectionCriteria, publisherId, client, lensMarkdown)
    if (!selected) {
      return { skipped: true, reason: 'no matching articles' }
    }
    article = selected
  } else {
    throw new Error('Either articleNewsId or selectionCriteria is required')
  }

  // Duplicate guard (automation only)
  if (automationId) {
    const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
    const { count: duplicateCount } = await client
      .from('runs')
      .select('*', { count: 'exact', head: true })
      .eq('automation_id', automationId)
      .eq('news_id', article.news_id)
      .gte('created_at', twentyFourHoursAgo)
      .neq('status', 'failed')

    if (duplicateCount && duplicateCount > 0) {
      return { skipped: true, reason: `duplicate article "${article.title}"` }
    }
  }

  // Create run record
  const runInsert: Record<string, unknown> = {
    publisher_id: publisherId,
    news_id: article.news_id,
    lens_version_id: lensVersion.id,
    format_spec_id: formatSpecId,
    status: 'generating',
  }

  if (automationId) runInsert.automation_id = automationId
  if (videoTypeId) runInsert.video_type_id = videoTypeId
  if (clientWorkspaceId) runInsert.client_workspace_id = clientWorkspaceId
  if (conversationId) runInsert.conversation_id = conversationId
  // #369: stamp the free-form intent so generateContentForRun honors it. Only
  // set for free-form runs; automation/wizard runs leave metadata at its '{}'
  // default, which is exactly what keeps their generation path unchanged.
  // Plan 2026-07-22-004: the ad-hoc reference rides the same metadata seam (KTD2) — the render
  // context is rebuilt from the run by runId, so an in-memory param would not survive.
  const metadata: Record<string, unknown> = {}
  if (formatIntent) metadata.format_intent = formatIntent
  if (adHocReferences && adHocReferences.length > 0) metadata.ad_hoc_references = adHocReferences
  if (Object.keys(metadata).length > 0) runInsert.metadata = metadata

  const { data: run, error: runError } = await client
    .from('runs')
    .insert(runInsert)
    .select()
    .single()

  if (runError || !run) {
    throw new Error(`Failed to create run: ${runError?.message}`)
  }

  // Brand RAG is gone — its index pooled a PUBLISHER's documents across every client they
  // worked on, and any staff member can now act in any client workspace. `runs
  // .brand_context_cache` is left in place, unwritten: it is the seam the Editorial
  // Guideline refills, per client, once the brand kit lands.
  const brandContext = ''

  return {
    runId: run.id,
    article,
    lensVersion: {
      id: lensVersion.id,
      version_number: lensVersion.version_number,
      json_payload: lensVersion.json_payload,
      lensName: lensWithVersions.name,
    },
    lensMarkdown,
    brandContext,
    skipped: false,
  }
}

// ─── routeByFormat() ───

/**
 * Runs the full content generation pipeline for a prepared run:
 * angles → best angle → storyboard → content → n8n images / TTS audio
 *
 * Returns the generated content data and metadata.
 */
export async function routeByFormat(
  runId: string,
  lensMarkdown: string,
  lensVersion: { id: string; version_number: number; json_payload: Record<string, unknown> | null; lensName: string },
  publisherId: string,
  client: SupabaseClient
): Promise<RouteByFormatResult> {
  // Step 1: Generate angles
  const anglesResult = await generateAnglesForRun(runId, client)

  // Step 2: AI selects best angle
  const selectedIndex = await selectBestAngle(anglesResult.data, lensMarkdown)
  await client.from('runs').update({ selected_angle_index: selectedIndex }).eq('id', runId)

  // Step 3: Generate storyboard
  const storyboardResult = await generateStoryboardForRun(runId, client)

  // Step 4: Generate content (sets status to 'completed' internally)
  const contentResult = await generateContentForRun(runId, client)

  // Step 4b: Enter the compliance gate. Both callers of routeByFormat — the automation
  // cron and the agent's generate_full_pipeline — go through here, so this is the one
  // intake for both. (The 6-step wizard calls the generators directly and runs its own
  // intake via intakeAfterGeneration; all three share bindRunIntoComplianceGate.)
  //
  // Without this, a regulated workspace's automation content resolves a jurisdiction,
  // finds no compliance piece, and dies on the publish guard's fail-closed
  // `no_compliance_piece` — landing U1 alone would take a working publish path and
  // break it. Strict no-op for non-regulated runs.
  //
  // Best-effort, like the other two intake sites: the publish guard is fail-closed, so
  // an unbound piece is merely unpublishable, and failing an already-successful
  // generation over an intake blip is the worse outcome.
  let gatedForApproval = false
  try {
    const intake = await bindRunIntoComplianceGate(client, runId, publisherId)
    gatedForApproval = intake.created
    if (intake.created) {
      console.log(`[Orchestrator] bound run ${runId} into the compliance gate (draft)`)
    }
  } catch (intakeError) {
    console.error(
      `[Orchestrator] compliance intake failed for run ${runId}:`,
      intakeError instanceof Error ? intakeError.message : intakeError
    )
  }

  // Step 5: Render carousel imagery NATIVELY from the client's brand references (Seedream + a
  // brand-derived text layer) — no Figma templates, no n8n. Runs inline because neither the cron nor
  // the agent has a browser to poll on their behalf. Non-fatal: the copy + storyboard are already
  // saved and the run is 'completed', so a render failure leaves publishable text with no imagery
  // (re-render from the editor) rather than failing an otherwise-successful generation. Runs AFTER
  // compliance intake, but onContentEdited() on a fresh draft is a no-op, so the order is safe.
  if (contentResult.isCarousel) {
    try {
      const render = await renderNativeGraphicForRun(runId, client)
      if (render.ok) {
        console.log(`[Orchestrator] rendered ${render.rendered}/${render.total} native carousel slides for run ${runId}`)
      } else if (!render.skipped) {
        console.error(`[Orchestrator] native carousel render failed for run ${runId}: ${render.error}`)
      }
    } catch (renderError) {
      console.error(
        `[Orchestrator] native carousel render threw for run ${runId} (non-fatal):`,
        renderError instanceof Error ? renderError.message : renderError
      )
    }
  }

  // Step 6: TTS for audio formats (non-fatal)
  if (contentResult.isAudio) {
    try {
      await synthesizeAudioForRun(runId, publisherId, client)
    } catch (ttsError) {
      console.error(
        `[Orchestrator] TTS synthesis failed (non-fatal):`,
        ttsError instanceof Error ? ttsError.message : ttsError
      )
    }
  }

  return {
    format: contentResult.format,
    isCarousel: contentResult.isCarousel,
    isAudio: contentResult.isAudio,
    contentData: contentResult.data,
    storyboardData: storyboardResult.data,
    gatedForApproval,
    isGraphicQueued: contentResult.isGraphicQueued,
  }
}
