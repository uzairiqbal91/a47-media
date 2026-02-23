/**
 * Automation execution endpoint.
 * Triggered by Vercel Cron (defined in vercel.json).
 * Runs the full content generation pipeline for each due automation.
 *
 * Auth: Vercel sends Authorization: Bearer <CRON_SECRET> automatically.
 * All DB operations use createServiceClient() to bypass RLS.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { lensDataToMarkdown } from '@/lib/lens/lens-parser'
import {
  getDueAutomations,
  selectArticle,
  selectBestAngle,
  generateAnglesForRun,
  generateStoryboardForRun,
  generateContentForRun,
  synthesizeAudioForRun,
  triggerN8nImageGeneration,
} from '@/lib/automation'

export async function GET(request: NextRequest) {
  try {
    // Auth: verify Vercel Cron secret
    const authHeader = request.headers.get('authorization')
    if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const client = await createServiceClient()
    console.log('[AutomationExecute] Starting execution cycle')

    // 1. Find automations due to run
    const dueAutomations = await getDueAutomations(client)
    console.log(`[AutomationExecute] Found ${dueAutomations.length} automation(s) due to run`)

    if (dueAutomations.length === 0) {
      return NextResponse.json({ success: true, executed: 0, message: 'No automations due' })
    }

    const results: Array<{ automationId: string; success: boolean; error?: string }> = []

    // 2. Execute each automation sequentially
    for (const automation of dueAutomations) {
      const result = await executeAutomation(automation, client)
      results.push(result)
    }

    const successCount = results.filter(r => r.success).length
    console.log(`[AutomationExecute] Cycle complete: ${successCount}/${results.length} succeeded`)

    return NextResponse.json({
      success: true,
      executed: results.length,
      succeeded: successCount,
      results,
    })
  } catch (error) {
    console.error('[AutomationExecute] Fatal error:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    )
  }
}

async function executeAutomation(
  automation: any,
  client: any
): Promise<{ automationId: string; success: boolean; error?: string }> {
  const automationId = automation.id
  console.log(`[AutomationExecute] Running automation "${automation.name}" (${automationId})`)

  let runId: string | null = null

  try {
    // Guard: check if a run is already in progress for this automation
    const { count: inProgressCount } = await client
      .from('runs')
      .select('*', { count: 'exact', head: true })
      .eq('automation_id', automationId)
      .eq('status', 'generating')

    if (inProgressCount && inProgressCount > 0) {
      console.log(`[AutomationExecute] Skipping "${automation.name}" — run already in progress`)
      return { automationId, success: true, error: 'skipped: run in progress' }
    }

    // Step 1: Resolve House Lens (needed for all run records, including skipped)
    if (!automation.lens_id) {
      console.log(`[AutomationExecute] No lens_id set for "${automation.name}"`)
      await createNotification(client, {
        publisherId: automation.publisher_id,
        type: 'automation_failed',
        title: `${automation.name}: No House Lens`,
        message: 'Edit this automation to select a House Lens.',
        automationId,
      })
      return { automationId, success: false, error: 'no House Lens configured' }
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
      return { automationId, success: false, error: 'House Lens not found' }
    }

    const lensVersion = lensData.lens_versions[0]

    // Step 2: Select article
    const article = await selectArticle(
      automation.selection_criteria,
      automation.publisher_id,
      client
    )

    if (!article) {
      console.log(`[AutomationExecute] No matching articles for "${automation.name}"`)
      // Create skipped run record (news_id is null — no article was found)
      const { error: skipInsertError } = await client.from('runs').insert({
        publisher_id: automation.publisher_id,
        news_id: null,
        lens_version_id: lensVersion.id,
        format_spec_id: automation.format_spec_id,
        status: 'skipped',
        skip_reason: 'No articles matched keyword criteria in the selected time period.',
        automation_id: automationId,
      })
      if (skipInsertError) {
        console.error(`[AutomationExecute] Failed to insert skipped run for "${automation.name}":`, skipInsertError)
      }
      await createNotification(client, {
        publisherId: automation.publisher_id,
        type: 'system',
        title: `${automation.name} skipped`,
        message: 'No articles matched your keyword criteria in the selected time period.',
        automationId,
      })
      await updateAutomationStats(automationId, client)
      return { automationId, success: true, error: 'skipped: no matching articles' }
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
      // Create skipped run record
      const { error: dupSkipError } = await client.from('runs').insert({
        publisher_id: automation.publisher_id,
        news_id: article.news_id,
        lens_version_id: lensVersion.id,
        format_spec_id: automation.format_spec_id,
        status: 'skipped',
        skip_reason: `Article "${article.title}" was already used in the last 24 hours.`,
        automation_id: automationId,
      })
      if (dupSkipError) {
        console.error(`[AutomationExecute] Failed to insert skipped run for "${automation.name}":`, dupSkipError)
      }
      await createNotification(client, {
        publisherId: automation.publisher_id,
        type: 'system',
        title: `${automation.name} skipped`,
        message: `Article "${article.title}" was already used in the last 24 hours.`,
        automationId,
      })
      await updateAutomationStats(automationId, client)
      return { automationId, success: true, error: 'skipped: duplicate article' }
    }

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

    runId = run.id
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

    // Step 6: Approve storyboard step (set run status to 'complete' so content gen proceeds)
    // In the wizard, the user manually approves. For automation, we auto-approve.
    await client
      .from('runs')
      .update({ status: 'complete' })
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
    return { automationId, success: true }

  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error'
    console.error(`[AutomationExecute] Automation "${automation.name}" failed:`, errorMessage)

    // Mark the run as failed so it doesn't block future executions
    if (runId) {
      await client
        .from('runs')
        .update({ status: 'failed' })
        .eq('id', runId)
        .then(({ error: updateError }: { error: any }) => {
          if (updateError) {
            console.error('[AutomationExecute] Failed to mark run as failed:', updateError)
          }
        })
    }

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

    return { automationId, success: false, error: errorMessage }
  }
}

async function updateAutomationStats(automationId: string, client: any): Promise<void> {
  // Fetch current automation data
  const { data: automation } = await client
    .from('automations')
    .select('run_count, schedule_type, schedule_time, timezone, schedule_days')
    .eq('id', automationId)
    .single()

  const currentCount = automation?.run_count || 0

  // Calculate next_run_at based on schedule type
  let nextRunAt: string | null = null
  if (automation) {
    if (automation.schedule_type === 'hourly') {
      // Next run is 1 hour from now
      const nextRun = new Date(Date.now() + 60 * 60 * 1000)
      nextRunAt = nextRun.toISOString()
    } else if (automation.schedule_type === 'daily') {
      // Next run is 24 hours from now
      // Note: This is approximate - actual scheduling uses getCurrentHourInTimezone()
      // to match the exact hour in the user's timezone
      const nextRun = new Date(Date.now() + 24 * 60 * 60 * 1000)
      nextRunAt = nextRun.toISOString()
    } else if (automation.schedule_type === 'weekly' && automation.schedule_days?.length) {
      // Find next scheduled day
      const currentDay = new Date().getDay() // 0=Sun
      const sortedDays = [...automation.schedule_days].sort((a: number, b: number) => a - b)

      let daysUntilNext = 7
      for (const day of sortedDays) {
        const diff = (day - currentDay + 7) % 7
        if (diff > 0 && diff < daysUntilNext) {
          daysUntilNext = diff
        }
      }
      // If no future day found this week, wrap to first day next week
      if (daysUntilNext === 7) {
        daysUntilNext = (sortedDays[0] - currentDay + 7) % 7 || 7
      }

      const nextRun = new Date(Date.now() + daysUntilNext * 24 * 60 * 60 * 1000)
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

async function createNotification(
  client: any,
  params: {
    publisherId: string
    type: 'automation_complete' | 'automation_failed' | 'system'
    title: string
    message: string
    runId?: string
    automationId?: string
    previewData?: Record<string, any>
  }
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
    // Don't throw - notifications are best-effort, don't block automation execution
  }
}
