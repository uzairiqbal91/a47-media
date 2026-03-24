/**
 * Pipeline orchestrator — shared functions extracted from executeAutomation()
 * for reuse by both the automation cron and the agent loop.
 *
 * TRIAGE #296: Parallel extraction track, no dependency on workspace migrations.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { lensDataToMarkdown } from '@/lib/lens/lens-parser'
import { selectArticle } from './article-selector'
import { fetchBrandContext } from '@/lib/rag/brand-context'
import {
  generateAnglesForRun,
  generateStoryboardForRun,
  generateContentForRun,
  synthesizeAudioForRun,
  triggerN8nImageGeneration,
} from './pipeline'
import { selectBestAngle } from './angle-selector'

// ─── Types ───

export interface PrepareRunInput {
  publisherId: string
  lensId: string
  formatSpecId: string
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
    videoTypeId,
    automationId,
    selectionCriteria,
    articleNewsId,
    articleTitle: inputArticleTitle,
    clientWorkspaceId,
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

    const { count: inProgressCount } = await client
      .from('runs')
      .select('*', { count: 'exact', head: true })
      .eq('automation_id', automationId)
      .eq('status', 'generating')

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

  const { data: run, error: runError } = await client
    .from('runs')
    .insert(runInsert)
    .select()
    .single()

  if (runError || !run) {
    throw new Error(`Failed to create run: ${runError?.message}`)
  }

  // Fetch brand context
  const brandQueryText = [article.title, article.summary].filter(Boolean).join(' ').slice(0, 500)
  const brandContext = await fetchBrandContext(brandQueryText, publisherId)
  if (brandContext) {
    await client.from('runs').update({ brand_context_cache: brandContext }).eq('id', run.id)
  }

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

  // Step 5: Trigger n8n for carousel images
  if (contentResult.isCarousel && contentResult.data.carousel_structure) {
    const storyboard = storyboardResult.data
    await triggerN8nImageGeneration({
      runId,
      newsId: '', // Fetched internally by triggerN8nImageGeneration
      newsTitle: '',
      formatSpecName: contentResult.format,
      storyboard: storyboard.graphic_structure || storyboard,
      narrativeStrategy: storyboard.narrative_strategy || [],
      lensVersion: {
        id: lensVersion.id,
        versionNumber: lensVersion.version_number,
        jsonPayload: lensVersion.json_payload,
        lensName: lensVersion.lensName,
      },
    })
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
  }
}
