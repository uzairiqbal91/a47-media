/**
 * Queue drain — submits pending video jobs to providers as slots open.
 *
 * Called from:
 * - Webhook route (after video completes/fails — a slot just opened)
 * - Polling GET route (after video completes/fails)
 * - Cron safety net (every 60s, catches anything missed)
 *
 * CAS guard prevents double-submission when multiple drain calls run concurrently.
 * Provider-aware: dispatches to BytePlus (Seedance) or DashScope (Wan) based on row's provider column.
 */

import { SupabaseClient } from '@supabase/supabase-js'
import { submitSeedanceJob, submitSeedance2Job } from '@/lib/ai/ai-video-providers'
import { withConstraintTail } from '@/lib/ai/seedance-prompt-kit'
import type { SeedanceOptions, Seedance2Options } from '@/lib/ai/ai-video-providers'
import { isSeedance2, AI_VIDEO_MODELS } from '@/lib/ai/ai-video-models'
import { submitWanJob, buildWanInput, buildWanOptions } from '@/lib/ai/dashscope-video-provider'
import type { WanModel } from '@/lib/ai/dashscope-video-provider'
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'
import { getAccountCounts, pickLeastLoadedAccount, getKeyForAccount, getMaxGlobalConcurrent } from '@/lib/ai/byteplus-accounts'

export interface DrainResult {
  submitted: number
  failed: number
  skipped: number
}

// Max concurrent DashScope submissions per drain cycle to avoid rate limits
const MAX_DASHSCOPE_PER_DRAIN = 3

export async function drainPendingJobs(client: SupabaseClient): Promise<DrainResult> {
  const result: DrainResult = { submitted: 0, failed: 0, skipped: 0 }

  const maxGlobal = getMaxGlobalConcurrent()

  // 1. Count currently active jobs (processing + downloading) — across ALL providers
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

  // 2. Get per-account active counts for BytePlus least-loaded selection
  const accountCounts = await getAccountCounts(client)

  // 3. Fetch oldest pending rows that haven't been submitted yet (ALL providers)
  const { data: pendingRows, error } = await client
    .from('ai_video_generations')
    .select('id, publisher_id, prompt, negative_prompt, model, provider, options, credit_cost')
    .eq('status', 'pending')
    .is('external_task_id', null)
    .order('created_at', { ascending: true })
    .limit(availableSlots)

  if (error || !pendingRows || pendingRows.length === 0) {
    return result
  }

  console.log(`[drain] ${pendingRows.length} pending, ${availableSlots} slots available`)

  // 4. Submit each pending row to its provider
  for (const row of pendingRows) {
    const rowProvider = (row as Record<string, unknown>).provider as string | undefined
    if (!rowProvider || !['byteplus', 'dashscope'].includes(rowProvider)) {
      console.error(`[drain] Invalid or missing provider '${rowProvider}' for job ${row.id}, skipping`)
      result.skipped++
      continue
    }

    if (rowProvider === 'byteplus') {
      // BytePlus: least-loaded account selection
      const accountIndex = pickLeastLoadedAccount(accountCounts)
      if (accountIndex === null) {
        console.log('[drain] All BytePlus accounts at capacity, skipping remaining BytePlus jobs')
        result.skipped++
        continue
      }

      const apiKey = getKeyForAccount(accountIndex)

      // CAS guard: claim the row by transitioning pending → processing + set account_index
      // If another drain call already claimed it, this returns null
      const { data: claimed } = await client
        .from('ai_video_generations')
        .update({ status: 'processing', account_index: accountIndex, processing_started_at: new Date().toISOString() })
        .eq('id', row.id)
        .eq('status', 'pending')
        .select('id')
        .maybeSingle()

      if (!claimed) {
        result.skipped++
        continue
      }

      const opts = (row.options && typeof row.options === 'object')
        ? row.options as Record<string, unknown>
        : {}

      // Ensure a webhook callback. AI Videos stores callbackUrl in options;
      // Story Studio's routeShot doesn't — without it BytePlus is never told to
      // call /api/webhook/byteplus-video and the job can never complete on its
      // own (the poll-byteplus cron is the secondary safety net).
      if (!opts.callbackUrl) {
        const webhookSecret = process.env.BYTEPLUS_WEBHOOK_SECRET
        const siteUrl = process.env.NEXT_PUBLIC_SITE_URL
          || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '')
        if (webhookSecret && siteUrl) {
          opts.callbackUrl = `${siteUrl}/api/webhook/byteplus-video?token=${webhookSecret}`
        }
      }

      try {
        let taskId: string
        if (isSeedance2(row.model)) {
          const modelConfig = AI_VIDEO_MODELS[row.model as keyof typeof AI_VIDEO_MODELS]
          if (!modelConfig) {
            throw new Error(`Unknown Seedance 2.0 model slug: ${row.model}`)
          }
          taskId = await submitSeedance2Job(modelConfig.modelId, withConstraintTail(row.prompt), opts as unknown as Seedance2Options, apiKey)
        } else {
          const seedanceOpts = { ratio: '16:9', duration: 5, resolution: '720p', generate_audio: true, watermark: false, ...opts } as SeedanceOptions
          taskId = await submitSeedanceJob(row.prompt, seedanceOpts, row.negative_prompt, apiKey)
        }
        await client
          .from('ai_video_generations')
          .update({ external_task_id: taskId })
          .eq('id', row.id)

        accountCounts.set(accountIndex, (accountCounts.get(accountIndex) || 0) + 1)
        result.submitted++
        console.log(`[drain] Submitted Seedance job ${row.id} → task ${taskId} (account ${accountIndex})`)
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        const is429 = message.includes('429')

        if (is429) {
          await client
            .from('ai_video_generations')
            .update({ status: 'pending', account_index: null })
            .eq('id', row.id)
          accountCounts.set(accountIndex, Infinity)
          result.skipped++
          console.warn(`[drain] 429 for job ${row.id} on account ${accountIndex}`)
          continue
        } else {
          await client
            .from('ai_video_generations')
            .update({ status: 'failed', error_message: `Queue submission failed: ${message.slice(0, 200)}` })
            .eq('id', row.id)
          await refundVideoCredits(client, row.id, row.publisher_id, row.credit_cost, 'queue submission failed')
          result.failed++
          console.error(`[drain] Failed job ${row.id}:`, message)
        }
      }
    } else if (rowProvider === 'dashscope') {
      // DashScope: single API key, bounded submissions per drain to avoid rate limits
      if (result.submitted >= MAX_DASHSCOPE_PER_DRAIN) {
        result.skipped++
        continue
      }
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

      try {
        const opts = (row.options && typeof row.options === 'object') ? row.options as Record<string, unknown> : {}
        const wanModel = row.model as WanModel
        const negPrompt = row.negative_prompt || undefined
        const wanOpts = buildWanOptions(opts)
        const wanInput = buildWanInput(wanModel, row.prompt, negPrompt, opts)

        const taskId = await submitWanJob(wanModel, wanInput, wanOpts)
        await client
          .from('ai_video_generations')
          .update({ external_task_id: taskId })
          .eq('id', row.id)

        result.submitted++
        console.log(`[drain] Submitted DashScope job ${row.id} → task ${taskId}`)
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        const is429 = message.includes('429') || message.includes('Throttling')

        if (is429) {
          // Rate limited — reset to pending for next drain cycle
          await client
            .from('ai_video_generations')
            .update({ status: 'pending' })
            .eq('id', row.id)
          result.skipped++
          console.warn(`[drain] DashScope 429 for job ${row.id}, deferring to next cycle`)
          continue
        }

        await client
          .from('ai_video_generations')
          .update({ status: 'failed', error_message: `Queue submission failed: ${message.slice(0, 200)}` })
          .eq('id', row.id)
        await refundVideoCredits(client, row.id, row.publisher_id, row.credit_cost, 'queue submission failed')
        result.failed++
        console.error(`[drain] Failed DashScope job ${row.id}:`, message)
      }
    } else {
      // Unknown provider — skip
      result.skipped++
      console.warn(`[drain] Unknown provider '${rowProvider}' for job ${row.id}`)
    }
  }

  return result
}
