/**
 * Queue drain — submits pending video jobs to BytePlus as slots open.
 *
 * Called from:
 * - Webhook route (after video completes/fails — a slot just opened)
 * - Polling GET route (after video completes/fails)
 * - Cron safety net (every 60s, catches anything missed)
 *
 * CAS guard prevents double-submission when multiple drain calls run concurrently.
 */

import { SupabaseClient } from '@supabase/supabase-js'
import { submitSeedanceJob } from '@/lib/ai/ai-video-providers'
import type { SeedanceOptions } from '@/lib/ai/ai-video-providers'
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'

export interface DrainResult {
  submitted: number
  failed: number
  skipped: number
}

export async function drainPendingJobs(client: SupabaseClient): Promise<DrainResult> {
  const result: DrainResult = { submitted: 0, failed: 0, skipped: 0 }

  const maxGlobal = Number(process.env.MAX_GLOBAL_CONCURRENT_JOBS ?? 10)

  // 1. Count currently active jobs (processing + downloading)
  const { count: activeCount } = await client
    .from('ai_video_generations')
    .select('*', { count: 'exact', head: true })
    .in('status', ['processing', 'downloading'])

  if (activeCount === null) {
    console.error('[drain] Failed to count active jobs')
    return result
  }

  const availableSlots = maxGlobal - activeCount
  if (availableSlots <= 0) {
    return result
  }

  // 2. Fetch oldest pending rows that haven't been submitted yet
  // external_task_id IS NULL = never sent to BytePlus (queued by us)
  const { data: pendingRows, error } = await client
    .from('ai_video_generations')
    .select('id, publisher_id, prompt, negative_prompt, model, options, credit_cost')
    .eq('status', 'pending')
    .is('external_task_id', null)
    .order('created_at', { ascending: true })
    .limit(availableSlots)

  if (error || !pendingRows || pendingRows.length === 0) {
    return result
  }

  console.log(`[drain] ${pendingRows.length} pending, ${availableSlots} slots available`)

  // 3. Submit each pending row
  for (const row of pendingRows) {
    // CAS guard: claim the row by transitioning pending → processing
    // If another drain call already claimed it, this returns null
    const { data: claimed } = await client
      .from('ai_video_generations')
      .update({ status: 'processing' })
      .eq('id', row.id)
      .eq('status', 'pending')
      .select('id')
      .maybeSingle()

    if (!claimed) {
      result.skipped++
      continue
    }

    // Build SeedanceOptions from stored row data
    const opts = (row.options && typeof row.options === 'object') ? row.options as Record<string, unknown> : {}
    const seedanceOpts: SeedanceOptions = {
      ratio: typeof opts.ratio === 'string' ? opts.ratio : '16:9',
      duration: typeof opts.duration === 'number' ? opts.duration : 5,
      resolution: typeof opts.resolution === 'string' ? opts.resolution : '720p',
      generate_audio: typeof opts.generateAudio === 'boolean' ? opts.generateAudio : true,
      watermark: false,
    }

    // Add frame URLs if present
    if (typeof opts.firstFrameUrl === 'string' && opts.firstFrameUrl) {
      seedanceOpts.firstFrameUrl = opts.firstFrameUrl
    }
    if (typeof opts.lastFrameUrl === 'string' && opts.lastFrameUrl) {
      seedanceOpts.lastFrameUrl = opts.lastFrameUrl
    }

    // Webhook callback URL
    const webhookSecret = process.env.BYTEPLUS_WEBHOOK_SECRET
    if (webhookSecret) {
      const siteUrl = process.env.NEXT_PUBLIC_SITE_URL
        || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '')
      if (siteUrl) {
        seedanceOpts.callbackUrl = `${siteUrl}/api/webhook/byteplus-video?token=${webhookSecret}`
      }
    }

    try {
      const taskId = await submitSeedanceJob(
        row.prompt,
        seedanceOpts,
        row.negative_prompt
      )

      await client
        .from('ai_video_generations')
        .update({ external_task_id: taskId })
        .eq('id', row.id)

      result.submitted++
      console.log(`[drain] Submitted job ${row.id} → task ${taskId}`)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      const is429 = message.includes('429')

      if (is429) {
        // BytePlus rate limited — revert to pending for next drain cycle
        await client
          .from('ai_video_generations')
          .update({ status: 'pending' })
          .eq('id', row.id)
        result.skipped++
        console.warn(`[drain] 429 for job ${row.id}, reverted to pending`)
        // Stop trying more — BytePlus is at capacity
        break
      } else {
        // Non-retryable error — mark failed and refund
        await client
          .from('ai_video_generations')
          .update({ status: 'failed', error_message: `Queue submission failed: ${message.slice(0, 200)}` })
          .eq('id', row.id)
        await refundVideoCredits(client, row.id, row.publisher_id, row.credit_cost, 'queue submission failed')
        result.failed++
        console.error(`[drain] Failed job ${row.id}:`, message)
      }
    }
  }

  return result
}
