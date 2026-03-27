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
import { getAccountCounts, pickLeastLoadedAccount, getKeyForAccount, getMaxGlobalConcurrent } from '@/lib/ai/byteplus-accounts'

export interface DrainResult {
  submitted: number
  failed: number
  skipped: number
}

export async function drainPendingJobs(client: SupabaseClient): Promise<DrainResult> {
  const result: DrainResult = { submitted: 0, failed: 0, skipped: 0 }

  const maxGlobal = getMaxGlobalConcurrent()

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

  // 2. Get per-account active counts for least-loaded selection
  const accountCounts = await getAccountCounts(client)

  // 3. Fetch oldest pending rows that haven't been submitted yet
  // external_task_id IS NULL = never sent to BytePlus (queued by us)
  const { data: pendingRows, error } = await client
    .from('ai_video_generations')
    .select('id, publisher_id, prompt, negative_prompt, model, options, credit_cost')
    .eq('status', 'pending')
    .eq('model', 'seedance-1-5')
    .is('external_task_id', null)
    .order('created_at', { ascending: true })
    .limit(availableSlots)

  if (error || !pendingRows || pendingRows.length === 0) {
    return result
  }

  console.log(`[drain] ${pendingRows.length} pending, ${availableSlots} slots available`)

  // 4. Submit each pending row with least-loaded account
  for (const row of pendingRows) {
    // Pick least-loaded account — stop if all accounts are full
    const accountIndex = pickLeastLoadedAccount(accountCounts)
    if (accountIndex === null) {
      console.log('[drain] All accounts at capacity, stopping drain')
      break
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

    // Read pre-built SeedanceOptions stored by POST handler (#268 — single source of truth)
    const seedanceOpts = (row.options && typeof row.options === 'object')
      ? row.options as SeedanceOptions
      : { ratio: '16:9', duration: 5, resolution: '720p', generate_audio: true, watermark: false } as SeedanceOptions

    try {
      const taskId = await submitSeedanceJob(
        row.prompt,
        seedanceOpts,
        row.negative_prompt,
        apiKey
      )

      await client
        .from('ai_video_generations')
        .update({ external_task_id: taskId })
        .eq('id', row.id)

      // Update in-memory counts (avoid re-querying DB for each row)
      accountCounts.set(accountIndex, (accountCounts.get(accountIndex) || 0) + 1)

      result.submitted++
      console.log(`[drain] Submitted job ${row.id} → task ${taskId} (account ${accountIndex})`)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      const is429 = message.includes('429')

      if (is429) {
        // BytePlus rate limited — revert to pending and clear account_index
        // so next drain cycle can try a different account
        await client
          .from('ai_video_generations')
          .update({ status: 'pending', account_index: null })
          .eq('id', row.id)
        // Mark this account as exhausted so pickLeastLoadedAccount skips it
        accountCounts.set(accountIndex, Infinity)
        result.skipped++
        console.warn(`[drain] 429 for job ${row.id} on account ${accountIndex}, trying other accounts`)
        continue
      } else {
        // Non-retryable error — mark failed and refund
        await client
          .from('ai_video_generations')
          .update({ status: 'failed', error_message: `Queue submission failed: ${message.slice(0, 200)}` })
          .eq('id', row.id)
        await refundVideoCredits(client, row.id, row.publisher_id, row.credit_cost, 'queue submission failed')
        result.failed++
        console.error(`[drain] Failed job ${row.id} on account ${accountIndex}:`, message)
      }
    }
  }

  return result
}
