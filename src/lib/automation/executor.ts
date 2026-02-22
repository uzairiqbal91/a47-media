/**
 * Automation executor — runs the full content generation pipeline for an automation.
 * Extracted from /api/automation/execute/route.ts for reuse by:
 *   - Vercel Cron route (scheduled execution)
 *   - "Run Now" endpoint (manual trigger)
 */

import { SupabaseClient } from '@supabase/supabase-js'
import { lensDataToMarkdown } from '@/lib/lens/lens-parser'
import { selectArticle } from './article-selector'
import { selectBestAngle } from './angle-selector'
import {
  generateAnglesForRun,
  generateStoryboardForRun,
  generateContentForRun,
  synthesizeAudioForRun,
  triggerN8nImageGeneration,
} from './pipeline'

export interface ExecutionResult {
  automationId: string
  runId: string | null
  success: boolean
  error?: string
}

interface NotificationParams {
  publisherId: string
  type: 'automation_complete' | 'automation_failed' | 'system'
  title: string
  message: string
  runId?: string
  automationId?: string
  previewData?: Record<string, any>
}

export async function executeAutomation(
  automation: any,
  client: SupabaseClient
): Promise<ExecutionResult> {
  const automationId = automation.id
  console.log(`[AutomationExecute] Running automation "${automation.name}" (${automationId})`)

  try {
    // Guard: check if a run is already in progress for this automation
    const { count: inProgressCount } = await client
      .from('runs')
      .select('*', { count: 'exact', head: true })
      .eq('automation_id', automationId)
      .eq('status', 'generating')

    if (inProgressCount && inProgressCount > 0) {
      console.log(`[AutomationExecute] Skipping "${automation.name}" — run already in progress`)
      return { automationId, runId: null, success: true, error: 'skipped: run in progress' }
    }

    // Step 1: Select article
    const article = await selectArticle(
      automation.selection_criteria,
      automation.publisher_id,
      client
    )

    if (!article) {
      console.log(`[AutomationExecute] No matching articles for "${automation.name}"`)
      await createNotification(client, {
        publisherId: automation.publisher_id,
        type: 'system',
        title: `${automation.name} skipped`,
        message: 'No articles matched your keyword criteria in the selected time period.',
        automationId,
      })
      await updateAutomationStats(automationId, client)
      return { automationId, runId: null, success: true, error: 'skipped: no matching articles' }
    }

    // Guard: check if this article was already used by this automation recently
    const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000)
    const { count: duplicateCount } = await client
      .from('runs')
      .select('*', { count: 'exact', head: true })
      .eq('automation_id', automationId)
      .eq('news_id', article.news_id)
      .gte('created_at', twentyFourHoursAgo.toISOString())

    if (duplicateCount && duplicateCount > 0) {
      console.log(`[AutomationExecute] Skipping "${automation.name}" — duplicate article "${article.title}"`)
      await createNotification(client, {
        publisherId: automation.publisher_id,
        type: 'system',
        title: `${automation.name} skipped`,
        message: `Article "${article.title}" was already used in the last 24 hours.`,
        automationId,
      })
      await updateAutomationStats(automationId, client)
      return { automationId, runId: null, success: true, error: 'skipped: duplicate article' }
    }

    // Step 2: Load the automation's House Lens
    if (!automation.lens_id) {
      console.log(`[AutomationExecute] No lens_id set for "${automation.name}"`)
      await createNotification(client, {
        publisherId: automation.publisher_id,
        type: 'automation_failed',
        title: `${automation.name}: No House Lens`,
        message: 'Edit this automation to select a House Lens.',
        automationId,
      })
      return { automationId, runId: null, success: false, error: 'no House Lens configured' }
    }

    const { data: lensData, error: lensError } = await client
      .from('lenses')
      .select(`
        id, name,
        lens_versions!inner (
          id, version_number, json_payload
        )
      `)
      .eq('id', automation.lens_id)
      .eq('lens_versions.is_current', true)
      .eq('lens_versions.is_definitive', true)
      .single()

    if (lensError || !lensData) {
      console.log(`[AutomationExecute] House Lens not found for "${automation.name}" (lens_id: ${automation.lens_id})`)
      await createNotification(client, {
        publisherId: automation.publisher_id,
        type: 'automation_failed',
        title: `${automation.name}: House Lens not found`,
        message: 'The selected House Lens may have been deleted. Edit this automation to select a new one.',
        automationId,
      })
      return { automationId, runId: null, success: false, error: 'House Lens not found' }
    }

    const lensVersion = lensData.lens_versions[0]

    // Step 3: Create run record
    const { data: run, error: runError } = await client
      .from('runs')
      .insert({
        publisher_id: automation.publisher_id,
        news_id: article.news_id,
        lens_version_id: lensVersion.id,
        format_spec_id: automation.format_spec_id,
        status: 'generating',
        automation_id: automationId,
      })
      .select()
      .single()

    if (runError || !run) {
      throw new Error(`Failed to create run: ${runError?.message}`)
    }

    console.log(`[AutomationExecute] Run created: ${run.id}`)

    // Step 4: Generate angles
    const anglesResult = await generateAnglesForRun(run.id, client)
    console.log(`[AutomationExecute] Angles generated (${anglesResult.data.angle_menu?.length || 0} angles)`)

    // Step 5: AI selects best angle
    const lensMarkdown = lensVersion.json_payload
      ? lensDataToMarkdown(lensVersion.json_payload)
      : '(No creator lens defined)'

    const selectedIndex = await selectBestAngle(anglesResult.data, lensMarkdown)

    await client
      .from('runs')
      .update({ selected_angle_index: selectedIndex })
      .eq('id', run.id)

    console.log(`[AutomationExecute] Angle selected: index ${selectedIndex}`)

    // Step 6: Approve storyboard step (auto-approve for automation)
    await client
      .from('runs')
      .update({ status: 'completed' })
      .eq('id', run.id)

    // Step 7: Generate storyboard
    const storyboardResult = await generateStoryboardForRun(run.id, client)
    console.log(`[AutomationExecute] Storyboard generated`)

    // Step 8: Generate content
    const contentResult = await generateContentForRun(run.id, client)
    console.log(`[AutomationExecute] Content generated (${contentResult.format})`)

    // Step 9: Trigger n8n for carousel image generation
    if (contentResult.isCarousel && contentResult.data.carousel_structure) {
      const storyboard = storyboardResult.data
      await triggerN8nImageGeneration({
        runId: run.id,
        newsId: article.news_id,
        newsTitle: article.title,
        formatSpecName: contentResult.format,
        storyboard: storyboard.graphic_structure || storyboard,
        narrativeStrategy: storyboard.narrative_strategy || [],
        lensVersion: {
          id: lensVersion.id,
          versionNumber: lensVersion.version_number,
          jsonPayload: lensVersion.json_payload,
          lensName: lensData.name,
        },
      })
      console.log(`[AutomationExecute] n8n image generation triggered`)
    }

    // Step 9b: Synthesize audio (TTS) for audio formats
    if (contentResult.isAudio) {
      try {
        const audioMeta = await synthesizeAudioForRun(run.id, automation.publisher_id, client)
        console.log(`[AutomationExecute] Audio synthesized (${audioMeta.total_segments} segments, voice: ${audioMeta.voice_id})`)
      } catch (ttsError) {
        // TTS failure is non-fatal — the script content is still usable
        console.error(`[AutomationExecute] TTS synthesis failed (non-fatal):`, ttsError instanceof Error ? ttsError.message : ttsError)
      }
    }

    // Step 10: Create success notification
    await createNotification(client, {
      publisherId: automation.publisher_id,
      type: 'automation_complete',
      title: `${automation.name} completed`,
      message: `New ${contentResult.format} content ready: "${article.title}"`,
      runId: run.id,
      automationId,
      previewData: {
        article_title: article.title,
        format: contentResult.format,
      },
    })

    // Step 11: Update automation stats
    await updateAutomationStats(automationId, client)

    console.log(`[AutomationExecute] Automation "${automation.name}" completed successfully`)
    return { automationId, runId: run.id, success: true }

  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error'
    console.error(`[AutomationExecute] Automation "${automation.name}" failed:`, errorMessage)

    // Create failure notification
    await createNotification(client, {
      publisherId: automation.publisher_id,
      type: 'automation_failed',
      title: `${automation.name} failed`,
      message: errorMessage,
      automationId,
    }).catch(notifError => {
      console.error('[AutomationExecute] Failed to create error notification:', notifError)
    })

    return { automationId, runId: null, success: false, error: errorMessage }
  }
}

export async function updateAutomationStats(automationId: string, client: SupabaseClient): Promise<void> {
  const { data: automation } = await client
    .from('automations')
    .select('run_count, schedule_type, schedule_time, timezone')
    .eq('id', automationId)
    .single()

  const currentCount = automation?.run_count || 0

  let nextRunAt: string | null = null
  if (automation) {
    if (automation.schedule_type === 'hourly') {
      const nextRun = new Date(Date.now() + 60 * 60 * 1000)
      nextRunAt = nextRun.toISOString()
    } else if (automation.schedule_type === 'daily') {
      const nextRun = new Date(Date.now() + 24 * 60 * 60 * 1000)
      nextRunAt = nextRun.toISOString()
    }
  }

  await client
    .from('automations')
    .update({
      last_run_at: new Date().toISOString(),
      next_run_at: nextRunAt,
      run_count: currentCount + 1,
      updated_at: new Date().toISOString(),
    })
    .eq('id', automationId)
}

export async function createNotification(
  client: SupabaseClient,
  params: NotificationParams
): Promise<void> {
  const { error } = await client
    .from('notifications')
    .insert({
      publisher_id: params.publisherId,
      type: params.type,
      title: params.title,
      message: params.message,
      related_run_id: params.runId || null,
      related_automation_id: params.automationId || null,
      preview_data: params.previewData || {},
      is_read: false,
    })

  if (error) {
    console.error('[AutomationExecute] Notification insert failed:', error)
    console.error('[AutomationExecute] Failed notification data:', {
      publisher_id: params.publisherId,
      type: params.type,
      title: params.title,
    })
    // Don't throw - notifications are best-effort
  }
}
