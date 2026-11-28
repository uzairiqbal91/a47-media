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
 * NOTE: `google` (Gemini Omni Flash) is DELIBERATELY not drained here — it completes synchronously
 * in-request with no submit/poll leg (see the google branch in api/ai-videos/route.ts). Its only
 * failure mode is a hard-killed request leaving a stuck 'pending' row; `recoverStuckGoogleJobs`
 * (below, cron-driven) is that row's recovery leg — fail + refund once it's provably orphaned.
 */

import { SupabaseClient } from '@supabase/supabase-js'
import { seedance2OptionsFromStored, submitSeedanceJob, submitSeedance2Job, submitSeedance25DraftFinal, withSeedanceRuntimeOptions, type Seedance2Reference, type SeedanceOptions } from '@/lib/ai/ai-video-providers'
import { foldNegativeIntoPrompt, seedancePromptWithNegatives } from '@/lib/ai/seedance-prompt-kit'
import { contentBlockedMessage, isModelReadyForSubmission, isSeedance2, isValidModelId, AI_VIDEO_MODELS } from '@/lib/ai/ai-video-models'
import { submitWanJob, storeWanTaskUnlessCancelled, buildWanInput, buildWanOptions } from '@/lib/ai/dashscope-video-provider'
import type { WanModel } from '@/lib/ai/dashscope-video-provider'
import { submitKlingJob, classifyKlingFailure, klingSubmitOptionsFromStored, type KlingModelId } from '@/lib/ai/kling-video-provider'
import { FalKlingApiError, falCallbackUrlForRow, falKlingEndpointFromStored, getKlingTransport, submitFalKlingJob, type FalKlingEndpointId } from '@/lib/ai/fal-kling-video-provider'
import { minimaxH3OptionsFromStored, resolveMinimaxH3Endpoint, submitFalMinimaxH3Job } from '@/lib/ai/fal-minimax-h3-video'
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'
import { PREVIEW_MOCK_FILTER_COLUMN } from '@/lib/ai/preview-mock-video-flag'
import { admitChargedRows, CHARGE_HELD_FILTER_COLUMN } from '@/lib/ai/queue-charge-check'
import { callbackUrlForRow, isIndeterminateSubmitError, isSubmitIndeterminate, markSubmitIndeterminate } from '@/lib/ai/submit-indeterminate'
import { reportBrokenVideoAccount } from '@/lib/ops/report-provider-quota'
import { attemptModerationFallback, type FallbackRow } from '@/lib/ai/moderation-fallback'
import { accountForSeedanceJob, getAccountCount, getAccountCounts, getKeyForAccount, pickFillFirstAccount, portraitAccountCandidates } from '@/lib/ai/byteplus-accounts'
import { existingPortraitAccount, portraitAssetIds, prepareStaffSeedanceReferences, settlePendingLibraryOptions } from '@/lib/ai/byteplus-library'
import { ASSET_POOL_GAVE_UP_MESSAGE, assetPoolWaitExpired, FACE_UPLOAD_LIMITED_GAVE_UP_MESSAGE, registerDetectedFacePortraits, retrySeedanceReferencesAsPortraits, uploadScannedPortraits, waitForAssetPool } from '@/lib/ai/seedance-face-portrait'
import { isFaceBlockError } from '@/lib/story-studio/model-routing'
import { countActiveByProvider, countActiveFalLanes, falAdmissionLane, getFalH3MaxConcurrent, getFalKlingMaxConcurrent, getProviderConcurrencyCap } from '@/lib/ai/provider-concurrency'
import { countByteplusSeedanceSlots, countHiggsfieldActive, HIGGSFIELD_SHARED_SLOTS, overflowCreditReturn, seedanceFaceVendor, staffFaceJobsFirst, storedByteplusCreditCost } from '@/lib/ai/seedance-face-route'
import { falSeedanceFaceEndpoint, submitFalSeedanceFace } from '@/lib/ai/fal-seedance-video'
import { higgsfieldCustomerCallbackUrl, submitHiggsfieldSeedanceFace } from '@/lib/ai/higgsfield-seedance-video'
import { ownAiVideoStoragePath } from '@/lib/ai/upload-url-guard'
import { HiggsfieldError, isAmbiguousSubmitFailure } from '@/lib/studio/higgsfield-client'
import { hasGoogleNonterminalJobs, hasPendingUnsubmittedJobs } from '@/lib/ai/video-generation-idle'
import { foreignObjectIn } from '@/lib/storage/owned-media-url'
import { refuseForeignFileRow } from '@/lib/ai/refuse-foreign-file-row'

export interface DrainResult {
  submitted: number
  failed: number
  skipped: number
}

// A google row is synchronous: generateGeminiVideo self-bounds to ~280s and the route's
// maxDuration is 300s, so ANY google request is dead within ~5 min. A google row still
// non-terminal after this TTL can therefore ONLY be a hard-killed request (never a
// still-running one), making fail+refund unambiguously safe — no race with a late completion.
const GOOGLE_STALE_MS = 10 * 60 * 1000

/**
 * Recovery leg for stranded synchronous `google` rows. The drain loop deliberately skips
 * google (no submit/poll leg), so a request killed mid-flight (Vercel timeout, crash) would
 * otherwise leave the row 'pending' with the upfront charge held until the user happens to
 * POST again (the per-user inline cleanupStaleJobs). Runs every 60s from the ai-video-queue
 * cron. CAS-claims each still-non-terminal row before refunding, so it can't race or double-refund.
 */
export async function recoverStuckGoogleJobs(serviceClient: SupabaseClient): Promise<{ recovered: number }> {
  if (!(await hasGoogleNonterminalJobs(serviceClient))) {
    return { recovered: 0 }
  }

  const cutoff = new Date(Date.now() - GOOGLE_STALE_MS).toISOString()
  const { data: stuck } = await serviceClient
    .from('ai_video_generations')
    .select('id, publisher_id, credit_cost, options')
    .eq('provider', 'google')
    .in('status', ['pending', 'processing', 'downloading'])
    // Age the CURRENT attempt from processing_started_at, not created_at. A stage-2 moderation-fallback
    // row carries the OLD created_at from its Seedance attempt (it is "born stale"), so a created_at
    // cutoff would fail+refund a live Gemini render the instant it re-routes — discarding a paid clip.
    // Rows still `pending` for the synchronous google leg (fallback_stage ≥ 2, clock cleared) are owned
    // by submitGoogleFallbackJobs (which renders or fail+refunds each on its turn) — exclude them here.
    // Only stage-0/1 direct rows with no clock fall back to created_at (recovery's original purpose:
    // a directly-picked Gemini row killed mid-flight).
    .or(
      `processing_started_at.lt.${cutoff},and(processing_started_at.is.null,fallback_stage.lt.2,created_at.lt.${cutoff})`,
    )

  if (!stuck || stuck.length === 0) return { recovered: 0 }

  let recovered = 0
  for (const row of stuck) {
    // An unanswered Gemini request may still have been billed; ops decide it, never this timer (ENG-1335).
    if (isSubmitIndeterminate(row.options)) continue
    // CAS: only act on a row still non-terminal, so a late completion write (or a second cron)
    // can't be double-processed. maybeSingle() returns null when another writer already claimed it.
    const { data: claimed } = await serviceClient
      .from('ai_video_generations')
      .update({ status: 'failed', error_message: 'Generation timed out — no result within the expected window' })
      .eq('id', row.id)
      .in('status', ['pending', 'processing', 'downloading'])
      .select('id')
      .maybeSingle()
    if (!claimed) continue
    // Idempotent per row (refund_credits one-shot); a no-op if the row was somehow already refunded.
    await refundVideoCredits(serviceClient, row.id, row.publisher_id, row.credit_cost, 'timed out')
    recovered++
  }
  return { recovered }
}

// Max concurrent DashScope submissions per drain cycle to avoid rate limits
const MAX_DASHSCOPE_PER_DRAIN = 3

const DRAINED_PROVIDERS = ['byteplus', 'dashscope', 'kling', 'fal', 'higgsfield'] as const

/** Higgsfield and fal fetch the portrait themselves. The ai_videos bucket is private, so the
 *  public object link 404s. A one-hour signed link is enough for them to copy the file. */
async function fetchableReferenceUrl(client: SupabaseClient, publisherId: string, imageUrl: string): Promise<string> {
  const path = ownAiVideoStoragePath(imageUrl, publisherId)
  if (!path) return imageUrl
  const { data, error } = await client.storage.from('ai_videos').createSignedUrl(path, 60 * 60)
  if (error || !data?.signedUrl) {
    throw new Error('Could not prepare the reference image for the overflow vendor.')
  }
  return data.signedUrl
}

/**
 * ENG-1779: sends a Seedance face row to fal. The endpoint and fal transport are stored first so
 * the poll, the callback and a cancel can read the request, and fal gets the row's signed callback
 * so a submit that got no answer can be claimed. A failed store throws before anything is sent.
 */
async function sendSeedanceFaceToFal(
  client: SupabaseClient,
  row: { id: string; model: string; prompt: string; negative_prompt?: string | null },
  options: Record<string, unknown>,
  args: { imageUrl: string; duration: number; resolution: string },
): Promise<string> {
  const { data: stored, error } = await client
    .from('ai_video_generations')
    .update({ provider: 'fal', options: { ...options, transport: 'fal', falEndpointId: falSeedanceFaceEndpoint(row.model) } })
    .eq('id', row.id)
    .eq('status', 'processing')
    .select('id')
    .maybeSingle()
  if (error || !stored) throw new Error(`Could not save the fal endpoint for ${row.id}`)
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL
  return submitFalSeedanceFace({
    model: row.model,
    prompt: foldNegativeIntoPrompt(row.prompt, row.negative_prompt),
    ...args,
    webhookUrl: falCallbackUrlForRow(siteUrl ? `${siteUrl}/api/webhook/fal-kling-video` : undefined, row.id),
  })
}

/**
 * ENG-2426: a face upload can take up to its call budget (`PORTRAIT_UPLOAD_CALL_BUDGET_MS`). Past
 * this point of a drain, rows that still need one wait for the next minute's run, so the
 * 300 s queue cron always has room to finish the upload it is in.
 */
export const DRAIN_FACE_UPLOAD_CUTOFF_MS = 150_000

export async function drainPendingJobs(client: SupabaseClient): Promise<DrainResult> {
  const result: DrainResult = { submitted: 0, failed: 0, skipped: 0 }
  const drainStarted = Date.now()

  // ENG-623: skip the global status=ANY count when the pending FIFO is empty.
  if (!(await hasPendingUnsubmittedJobs(client))) {
    return result
  }

  // 1. Count active (slot-holding) jobs PER PROVIDER (ENG-205 KTD1). One shared counter
  // cannot express both Kling's 5-slot package ceiling and BytePlus's hundreds — a global
  // count would admit Kling rows whenever total activity was low, and starve everyone when
  // any one provider was saturated.
  const activeByProvider = await countActiveByProvider(client)
  if (!activeByProvider) {
    console.error('[drain] Failed to count active jobs')
    return result
  }

  const remaining = new Map<string, number>()
  for (const p of DRAINED_PROVIDERS) {
    if (p === 'fal') continue
    const cap = getProviderConcurrencyCap(p)
    remaining.set(p, Math.max(0, (cap ?? 0) - (activeByProvider.get(p) ?? 0)))
  }
  // H3 and Kling both persist as provider fal. Separate counters so an H3 burst
  // cannot fill Kling's ceiling (ENG-1135). A failed lane count admits nothing.
  const falLanes = await countActiveFalLanes(client)
  remaining.set('fal-kling', falLanes ? Math.max(0, getFalKlingMaxConcurrent() - falLanes.kling) : 0)
  remaining.set('fal-h3', falLanes ? Math.max(0, getFalH3MaxConcurrent() - falLanes.h3) : 0)
  const higgsfieldActive = await countHiggsfieldActive(client)
  remaining.set(
    'higgsfield',
    higgsfieldActive === null ? 0 : Math.max(0, HIGGSFIELD_SHARED_SLOTS - higgsfieldActive),
  )
  const totalSlots = Array.from(remaining.values()).reduce((a, b) => a + b, 0)
  if (totalSlots <= 0) {
    return result
  }

  // 2. Get per-account active counts for BytePlus least-loaded selection
  const accountCounts = await getAccountCounts(client)

  // 3. Oldest pending rows that have not been submitted. A long BytePlus line must not hide
  // a Higgsfield or fal video behind the 50-row window, so those two are fetched again
  // for the slots they still have.
  const pendingColumns = 'id, publisher_id, media_request_id, prompt, negative_prompt, model, provider, options, credit_cost, fallback_stage, seedance_draft_role, seedance_draft_task_id, account_index, created_at'
  // ENG-1688: a face video waiting for BytePlus asset room stays out of the window until its
  // retry time, so a full pool cannot hold the front of the line.
  const { data: oldestPending, error } = await client
    .from('ai_video_generations')
    .select(pendingColumns)
    .eq('status', 'pending')
    .is('external_task_id', null)
    .is(PREVIEW_MOCK_FILTER_COLUMN, null)
    .is(CHARGE_HELD_FILTER_COLUMN, null)
    .or(`options->>portraitPoolRetryAt.is.null,options->>portraitPoolRetryAt.lt.${new Date().toISOString()}`)
    .order('created_at', { ascending: true })
    .limit(Math.min(totalSlots, 50))

  if (error || !oldestPending) {
    return result
  }

  const queuedRows = [...oldestPending]
  const seenPending = new Set(queuedRows.map(row => row.id))
  for (const provider of ['higgsfield'] as const) {
    const room = remaining.get(provider) ?? 0
    if (room <= 0) continue
    const { data: overflowPending, error: overflowError } = await client
      .from('ai_video_generations')
      .select(pendingColumns)
      .eq('status', 'pending')
      .eq('provider', provider)
      .is('external_task_id', null)
      .is(PREVIEW_MOCK_FILTER_COLUMN, null)
      .is(CHARGE_HELD_FILTER_COLUMN, null)
      .order('created_at', { ascending: true })
      .limit(room)
    if (overflowError || !overflowPending) continue
    for (const row of overflowPending) {
      if (seenPending.has(row.id)) continue
      seenPending.add(row.id)
      queuedRows.push(row)
    }
  }
  for (const lane of ['fal-kling', 'fal-h3'] as const) {
    const room = remaining.get(lane) ?? 0
    if (room <= 0) continue
    const laneQuery = client
      .from('ai_video_generations')
      .select(pendingColumns)
      .eq('status', 'pending')
      .eq('provider', 'fal')
      .is('external_task_id', null)
      .is(PREVIEW_MOCK_FILTER_COLUMN, null)
      .is(CHARGE_HELD_FILTER_COLUMN, null)
      .order('created_at', { ascending: true })
      .limit(room)
    const { data: overflowPending, error: overflowError } = await (
      lane === 'fal-h3'
        ? laneQuery.like('model', 'minimax-h3%')
        : laneQuery.not('model', 'like', 'minimax-h3%')
    )
    if (overflowError || !overflowPending) continue
    for (const row of overflowPending) {
      if (seenPending.has(row.id)) continue
      seenPending.add(row.id)
      queuedRows.push(row)
    }
  }

  // ENG-2374: only rows with a recorded charge, or a known free path, may reach a paid vendor.
  const pendingRows = await admitChargedRows(client, queuedRows)
  result.skipped += queuedRows.length - pendingRows.length
  if (pendingRows.length === 0) {
    return result
  }

  const faceSlots = await countByteplusSeedanceSlots(client)
  const staffPublishers = new Set<string>()
  if (faceSlots && faceSlots.activeStaffSeedanceJobs >= 0) {
    const ids = [...new Set(pendingRows.map(row => row.publisher_id))]
    const { data: publishers } = await client.from('publishers').select('id, is_staff').in('id', ids)
    for (const publisher of publishers ?? []) {
      if (publisher.is_staff === true) staffPublishers.add(publisher.id)
    }
  }
  const orderedRows = staffFaceJobsFirst(pendingRows, row => {
    const options = row.options as { referenceFaceScans?: { verdict?: string }[] } | null
    const hasFace = Array.isArray(options?.referenceFaceScans)
      && options.referenceFaceScans.some(scan => scan?.verdict === 'portrait')
    return hasFace && staffPublishers.has(row.publisher_id)
  })

  console.log(`[drain] ${orderedRows.length} pending; slots: ${Array.from(remaining.entries()).map(([p, n]) => `${p}=${n}`).join(' ')}`)

  // Per-cycle DashScope pacing counter (see the dashscope branch below).
  let dashscopeSubmitted = 0

  // 4. Submit each pending row to its provider
  for (const row of orderedRows) {
    if (!isValidModelId(row.model) || !isModelReadyForSubmission(row.model)) {
      result.skipped++
      continue
    }
    const rowProvider = (row as Record<string, unknown>).provider as string | undefined
    if (!rowProvider || !(DRAINED_PROVIDERS as readonly string[]).includes(rowProvider)) {
      console.error(`[drain] Invalid or missing provider '${rowProvider}' for job ${row.id}, skipping`)
      result.skipped++
      continue
    }

    // ENG-2367: the row's options are its owner's to edit, and the submit signs every file they name. A file of
    // somebody else is never sent.
    if (foreignObjectIn(row.options, row.publisher_id)) {
      if (await refuseForeignFileRow(client, row)) result.failed++
      else result.skipped++
      continue
    }

    // Provider out of slots this cycle — leave the row pending, FIFO order preserved.
    // fal rows spend the lane that matches the model, not one shared fal counter.
    const slotKey = rowProvider === 'fal' ? falAdmissionLane(row.model) : rowProvider
    if ((remaining.get(slotKey) ?? 0) <= 0) {
      result.skipped++
      continue
    }

    if (rowProvider === 'byteplus') {
      const options = (row.options && typeof row.options === 'object') ? row.options as { referenceFaceScans?: { verdict?: string }[] } : {}
      const hasFace = Array.isArray(options.referenceFaceScans)
        && options.referenceFaceScans.some(scan => scan?.verdict === 'portrait')
      if (hasFace && faceSlots && seedanceFaceVendor({
        hasFace,
        isStaff: staffPublishers.has(row.publisher_id),
        activeSeedanceJobs: faceSlots.activeSeedanceJobs,
        activeStaffSeedanceJobs: faceSlots.activeStaffSeedanceJobs,
        higgsfieldActive: higgsfieldActive ?? HIGGSFIELD_SHARED_SLOTS,
      }) !== 'byteplus') {
        result.skipped++
        continue
      }

      const storedOptions = (row.options && typeof row.options === 'object')
        ? { ...(row.options as Record<string, unknown>) }
        : {}
      const pinnedAccount = typeof (row as { account_index?: unknown }).account_index === 'number'
        ? (row as { account_index: number }).account_index
        : null
      let portraitAccount = pinnedAccount

      if (
        isSeedance2(row.model)
        && storedOptions.facePortraitChecked !== true
        && Array.isArray(storedOptions.references)
        && storedOptions.references.length > 0
        && typeof client.rpc === 'function'
      ) {
        if (Date.now() - drainStarted > DRAIN_FACE_UPLOAD_CUTOFF_MS) {
          console.log(`[drain] out of time for face uploads, ${row.id} waits for the next run`)
          result.skipped++
          continue
        }
        try {
          const references = storedOptions.references.filter((entry): entry is Seedance2Reference => {
            if (!entry || typeof entry !== 'object') return false
            const ref = entry as Seedance2Reference
            return typeof ref.url === 'string' && (ref.type === 'image' || ref.type === 'video' || ref.type === 'audio')
          })
          const scanned = await registerDetectedFacePortraits(client, row.publisher_id, references, undefined, false)
          const hasFace = scanned.scans.some(scan => scan.verdict === 'portrait')
          if (hasFace && portraitAccount === null) {
            portraitAccount = await existingPortraitAccount(client, row.publisher_id, references)
          }
          const chosen = accountForSeedanceJob({
            counts: accountCounts,
            hasPortrait: hasFace,
            existingPortraitAccount: hasFace ? portraitAccount : null,
            pinnedAccount,
            portraitCandidates: portraitAccountCandidates(getAccountCount()),
          })
          if (chosen === null) {
            console.log('[drain] All BytePlus accounts at capacity, skipping remaining BytePlus jobs')
            result.skipped++
            continue
          }
          portraitAccount = chosen
          const registered = hasFace
            ? await uploadScannedPortraits(client, row.publisher_id, references, scanned.scans, chosen)
            : { rejected: null as string | null, quotaFull: false, rateLimited: false }
          if (registered.rateLimited) {
            // ENG-2426: write QPM — keep faces already Active; try again on the next cron. Like a
            // full asset pool, the row was never sent, so after 6 hours it fails and is refunded.
            if (assetPoolWaitExpired(row.created_at)) {
              const { data: failed } = await client
                .from('ai_video_generations')
                .update({ status: 'failed', error_message: FACE_UPLOAD_LIMITED_GAVE_UP_MESSAGE })
                .eq('id', row.id)
                .eq('status', 'pending')
                .is('external_task_id', null)
                .select('id')
                .maybeSingle()
              if (failed) {
                await refundVideoCredits(client, row.id, row.publisher_id, row.credit_cost, 'BytePlus face upload stayed rate-limited')
                result.failed++
              } else {
                result.skipped++
              }
              continue
            }
            if (portraitAccount !== null) {
              await client
                .from('ai_video_generations')
                .update({ account_index: portraitAccount })
                .eq('id', row.id)
                .eq('status', 'pending')
            }
            console.log(`[drain] CreateAsset rate-limited, ${row.id} waits for portrait finish`)
            result.skipped++
            continue
          }
          if (registered.quotaFull) {
            // ENG-1688: BytePlus has no asset room for the portrait. Like a full line, the row
            // waits with its charge held and is looked at again in 10 minutes. Never sent, so
            // after 6 hours its outcome is known: it fails and the usage goes back.
            if (assetPoolWaitExpired(row.created_at)) {
              const { data: failed } = await client
                .from('ai_video_generations')
                .update({ status: 'failed', error_message: ASSET_POOL_GAVE_UP_MESSAGE })
                .eq('id', row.id)
                .eq('status', 'pending')
                .is('external_task_id', null)
                .select('id')
                .maybeSingle()
              if (failed) {
                await refundVideoCredits(client, row.id, row.publisher_id, row.credit_cost, 'BytePlus asset room stayed full')
                result.failed++
              } else {
                result.skipped++
              }
              continue
            }
            await client
              .from('ai_video_generations')
              .update({ options: waitForAssetPool(storedOptions) as typeof row.options })
              .eq('id', row.id)
              .eq('status', 'pending')
            console.log(`[drain] BytePlus asset room full, ${row.id} waits for its portrait`)
            result.skipped++
            continue
          }
          const prepared = registered.rejected
            ? null
            : await prepareStaffSeedanceReferences(client, row.publisher_id, references, hasFace ? chosen : 0)
          const rejected = registered.rejected ?? prepared?.rejected ?? null
          if (rejected) {
            const { data: failed } = await client
              .from('ai_video_generations')
              .update({ status: 'failed', error_message: rejected.slice(0, 200) })
              .eq('id', row.id)
              .eq('status', 'pending')
              .select('id')
              .maybeSingle()
            if (!failed) {
              result.skipped++
              continue
            }
            await refundVideoCredits(client, row.id, row.publisher_id, row.credit_cost, 'face library rejected the photo')
            result.failed++
            continue
          }
          if (prepared) {
            const holdsPortrait = prepared.references.some(ref => ref.url.startsWith('asset://'))
            const next = {
              ...storedOptions,
              references: prepared.references,
              facePortraitChecked: true,
              referenceFaceScans: scanned.scans,
              ...(prepared.pending ? { byteplusLibraryPending: true } : {}),
              ...(holdsPortrait ? { virtualPortraitRelease: 'pending' } : {}),
            }
            if (!prepared.pending) delete next.byteplusLibraryPending
            delete storedOptions.portraitPoolRetryAt
            Object.assign(storedOptions, next)
            row.options = storedOptions as typeof row.options
            await client
              .from('ai_video_generations')
              .update({ options: storedOptions as typeof row.options, account_index: portraitAccount })
              .eq('id', row.id)
              .eq('status', 'pending')
          }
        } catch (err) {
          console.error(`[drain] face portrait check failed for ${row.id}:`, err)
        }
      }
      if (storedOptions.byteplusLibraryPending === true) {
        let settled: Awaited<ReturnType<typeof settlePendingLibraryOptions>>
        try {
          settled = await settlePendingLibraryOptions(client, row.publisher_id, storedOptions, portraitAccount ?? 0)
        } catch (err) {
          console.error(`[drain] Face library check failed for ${row.id}:`, err)
          result.skipped++
          continue
        }
        if (settled.state === 'wait') {
          result.skipped++
          continue
        }
        if (settled.state === 'failed') {
          const { data: failed } = await client
            .from('ai_video_generations')
            .update({ status: 'failed', error_message: settled.message.slice(0, 200) })
            .eq('id', row.id)
            .eq('status', 'pending')
            .select('id')
            .maybeSingle()
          if (!failed) {
            result.skipped++
            continue
          }
          await refundVideoCredits(client, row.id, row.publisher_id, row.credit_cost, 'face library rejected the photo')
          result.failed++
          continue
        }
        row.options = settled.options as typeof row.options
        await client
          .from('ai_video_generations')
          .update({ options: settled.options as typeof row.options })
          .eq('id', row.id)
          .eq('status', 'pending')
      }

      if (
        portraitAccount === null
        && (portraitAssetIds(storedOptions).length > 0
          || storedOptions.virtualPortraitRelease === 'pending'
          || storedOptions.byteplusLibraryPending === true)
      ) {
        portraitAccount = 0
      }
      const accountIndex = portraitAccount !== null
        ? pickFillFirstAccount(accountCounts, { only: [portraitAccount] })
        : pickFillFirstAccount(accountCounts)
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
        ? { ...(row.options as Record<string, unknown>) }
        : {}

      // Ensure a webhook callback. NOTHING stores callbackUrl in options any more — the AI
      // Videos route stopped, because `options` is returned to the browser by its list endpoint
      // and the URL carries the shared webhook secret — so this is now the only place a queued
      // BytePlus row gets one. Without it BytePlus is never told to call
      // /api/webhook/byteplus-video and the job can never complete on its own (the
      // poll-byteplus cron is the secondary safety net). Only the in-memory `opts` is amended;
      // the row's stored options are never written back, which is what keeps the secret out.
      if (!opts.callbackUrl) {
        const webhookSecret = process.env.BYTEPLUS_WEBHOOK_SECRET
        const siteUrl = process.env.NEXT_PUBLIC_SITE_URL
          || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '')
        if (webhookSecret && siteUrl) {
          opts.callbackUrl = `${siteUrl}/api/webhook/byteplus-video?token=${webhookSecret}`
        }
      }

      const draftRole = (row as { seedance_draft_role?: string | null }).seedance_draft_role
      try {
        let taskId: string
        if (isSeedance2(row.model)) {
          const modelConfig = AI_VIDEO_MODELS[row.model as keyof typeof AI_VIDEO_MODELS]
          if (!modelConfig) {
            throw new Error(`Unknown Seedance 2.0 model slug: ${row.model}`)
          }
          const callbackUrl = callbackUrlForRow(typeof opts.callbackUrl === 'string' ? opts.callbackUrl : undefined, row.id)
          if (draftRole === 'final') {
            const draftTaskId = (row as { seedance_draft_task_id?: string | null }).seedance_draft_task_id
            if (!draftTaskId) throw new Error('Seedance 2.5 draft final is missing its preview task id')
            taskId = await submitSeedance25DraftFinal(
              modelConfig.modelId,
              draftTaskId,
              {
                callbackUrl,
                safetyIdentifier: row.publisher_id.replace(/-/g, '').slice(0, 64),
              },
              apiKey,
            )
          } else {
            const stored = seedance2OptionsFromStored(opts)
            taskId = await submitSeedance2Job(
              modelConfig.modelId,
              seedancePromptWithNegatives(row.prompt, row.negative_prompt),
              withSeedanceRuntimeOptions(
                draftRole === 'preview' ? { ...stored, draft: true, resolution: '480p' } : stored,
                row.publisher_id,
                callbackUrl,
              ),
              apiKey,
            )
          }
        } else {
          const seedanceOpts = { ratio: '16:9', duration: 5, resolution: '720p', generate_audio: true, watermark: false, ...opts } as SeedanceOptions
          taskId = await submitSeedanceJob(row.prompt, seedanceOpts, row.negative_prompt, apiKey)
        }
        await client
          .from('ai_video_generations')
          .update({ external_task_id: taskId })
          .eq('id', row.id)

        accountCounts.set(accountIndex, (accountCounts.get(accountIndex) || 0) + 1)
        remaining.set('byteplus', (remaining.get('byteplus') ?? 1) - 1)
        result.submitted++
        console.log(`[drain] Submitted Seedance job ${row.id} → task ${taskId} (account ${accountIndex})`)
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        if (isIndeterminateSubmitError(err)) {
          // BytePlus may have the job: it holds its slot, keeps its charge and is never resent or
          // re-routed. The settle step adopts it, refunds it once it provably doesn't exist, or alerts (ENG-1335).
          await markSubmitIndeterminate(client, row.id, { provider: 'byteplus', accountIndex, reason: message })
          accountCounts.set(accountIndex, (accountCounts.get(accountIndex) || 0) + 1)
          remaining.set('byteplus', (remaining.get('byteplus') ?? 1) - 1)
          result.skipped++
          continue
        }
        const is429 = message.includes('429')

        if (is429) {
          // A 1080p final can only run on the account that holds its draft.
          const keepAccount = draftRole === 'final'
            || portraitAssetIds(opts).length > 0
            || opts.virtualPortraitRelease === 'pending'
          await client
            .from('ai_video_generations')
            .update({ status: 'pending', account_index: keepAccount ? accountIndex : null })
            .eq('id', row.id)
          accountCounts.set(accountIndex, Infinity)
          result.skipped++
          console.warn(`[drain] 429 for job ${row.id} on account ${accountIndex}`)
          continue
        }
        let portraitGiveUp = false
        if (isSeedance2(row.model) && isFaceBlockError(message)) {
          try {
            const recovered = await retrySeedanceReferencesAsPortraits(client, row.publisher_id, opts, accountIndex)
            if (recovered.ok) {
              await client
                .from('ai_video_generations')
                .update({
                  status: 'pending',
                  account_index: accountIndex,
                  processing_started_at: null,
                  error_message: null,
                  options: recovered.options,
                })
                .eq('id', row.id)
              result.skipped++
              console.log(`[drain] real-person block on ${row.id}; queued the virtual portrait retry`)
              continue
            }
            if (recovered.quotaFull) {
              // ENG-1688: BytePlus has no asset room. Back to the queue with the charge held; the
              // portrait check runs again in 10 minutes, never a fallback model. BytePlus refused
              // the job, so after 6 hours it fails and the usage goes back.
              if (assetPoolWaitExpired(row.created_at)) {
                const { data: failed } = await client
                  .from('ai_video_generations')
                  .update({ status: 'failed', error_message: ASSET_POOL_GAVE_UP_MESSAGE })
                  .eq('id', row.id)
                  .eq('status', 'processing')
                  .is('external_task_id', null)
                  .select('id')
                  .maybeSingle()
                if (failed) {
                  await refundVideoCredits(client, row.id, row.publisher_id, row.credit_cost, 'BytePlus asset room stayed full')
                  result.failed++
                } else {
                  result.skipped++
                }
                continue
              }
              await client
                .from('ai_video_generations')
                .update({
                  status: 'pending',
                  account_index: accountIndex,
                  processing_started_at: null,
                  error_message: null,
                  options: waitForAssetPool((row.options ?? {}) as Record<string, unknown>),
                })
                .eq('id', row.id)
                .eq('status', 'processing')
              result.skipped++
              console.log(`[drain] real-person block on ${row.id}; BytePlus asset room full, waiting`)
              continue
            }
            portraitGiveUp = recovered.giveUp
          } catch (recoverErr) {
            console.error(`[drain] virtual portrait retry failed for ${row.id}:`, recoverErr)
          }
        }
        if (
          !portraitGiveUp
          && draftRole !== 'preview'
          && draftRole !== 'final'
          && await attemptModerationFallback(client, { ...row, account_index: accountIndex } as unknown as FallbackRow, message)
        ) {
          // HappyHorse is only the backup after a virtual-portrait retry cannot run.
          // Charge stays. The next drain cycle resubmits. Do not fail or refund here.
          // Draft previews and 1080p finals stay on Seedance: another model cannot keep the take.
          result.skipped++
          console.log(`[drain] moderation fallback re-routed job ${row.id} (was ${row.model})`)
          continue
        }
        await reportBrokenVideoAccount(client, message)
        await client
          .from('ai_video_generations')
          .update({ status: 'failed', error_message: `Queue submission failed: ${message.slice(0, 200)}` })
          .eq('id', row.id)
        await refundVideoCredits(client, row.id, row.publisher_id, row.credit_cost, 'queue submission failed')
        result.failed++
        console.error(`[drain] Failed job ${row.id}:`, message)
      }
    } else if (rowProvider === 'dashscope') {
      // DashScope: single API key, bounded submissions per drain to avoid rate limits.
      // Counted per-provider — the old `result.submitted` check counted BytePlus (and would
      // have counted Kling) submissions against DashScope's pacing budget, so a busy cycle
      // for another provider starved DashScope for no reason.
      if (dashscopeSubmitted >= MAX_DASHSCOPE_PER_DRAIN) {
        result.skipped++
        continue
      }
      const { data: claimed } = await client
        .from('ai_video_generations')
        // Stamp processing_started_at (like the BytePlus branch): the stale-cleanup measures THIS
        // attempt's age from it, not created_at. A moderation-fallback row re-routed here carries an
        // old created_at (it spent time on Seedance first), so a created_at-based timeout would kill a
        // fresh HappyHorse render prematurely.
        .update({ status: 'processing', processing_started_at: new Date().toISOString() })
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
        const stored = await storeWanTaskUnlessCancelled(client, row.id, taskId, 'processing')
        if (stored === 'missed') {
          result.skipped++
          continue
        }

        remaining.set('dashscope', (remaining.get('dashscope') ?? 1) - 1)
        dashscopeSubmitted++
        result.submitted++
        console.log(`[drain] Submitted DashScope job ${row.id} → task ${taskId}`)
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        const is429 = message.includes('429') || message.includes('Throttling')

        if (is429) {
          // Rate limited. Reset only the row this drain claimed, never a cancel.
          await client
            .from('ai_video_generations')
            .update({ status: 'pending', processing_started_at: null })
            .eq('id', row.id)
            .eq('status', 'processing')
            .is('external_task_id', null)
          result.skipped++
          console.warn(`[drain] DashScope 429 for job ${row.id}, deferring to next cycle`)
          continue
        }

        // A HappyHorse fallback row (fallback_stage ≥ 1) that fails escalates to the next model
        // (Gemini Omni). A stage-0 DashScope row (a normal HappyHorse/Wan job) is only escalated on a
        // genuine face-block — otherwise this is a no-op and we fail+refund as before.
        if (await attemptModerationFallback(client, row as unknown as FallbackRow, message)) {
          result.skipped++
          console.log(`[drain] moderation fallback re-routed DashScope job ${row.id} (was ${row.model})`)
          continue
        }

        const { data: failed } = await client
          .from('ai_video_generations')
          .update({ status: 'failed', error_message: `Queue submission failed: ${message.slice(0, 200)}` })
          .eq('id', row.id)
          .eq('status', 'processing')
          .is('external_task_id', null)
          .select('id')
          .maybeSingle()
        if (failed) {
          await refundVideoCredits(client, row.id, row.publisher_id, row.credit_cost, 'queue submission failed')
          result.failed++
        } else {
          result.skipped++
        }
        console.error(`[drain] Failed DashScope job ${row.id}:`, message)
      }
    } else if (rowProvider === 'higgsfield' && isSeedance2(row.model)) {
      const opts = (row.options && typeof row.options === 'object') ? row.options as Record<string, unknown> : {}
      const scans = Array.isArray(opts.referenceFaceScans) ? opts.referenceFaceScans as { verdict?: string }[] : []
      const hasFace = scans.some(scan => scan?.verdict === 'portrait')
      const cheap = storedByteplusCreditCost(opts)
      const premium = overflowCreditReturn(row.credit_cost, cheap)
      // ENG-1688: sent here because BytePlus had no room for the portrait. A free video slot does
      // not make asset room, so this row runs where the person confirmed it.
      const assetPoolFull = opts.overflowReason === 'asset_pool_full'
      const byteplusFree = hasFace && !assetPoolFull && premium != null && faceSlots != null && seedanceFaceVendor({
        hasFace: true,
        isStaff: staffPublishers.has(row.publisher_id),
        activeSeedanceJobs: faceSlots.activeSeedanceJobs,
        activeStaffSeedanceJobs: faceSlots.activeStaffSeedanceJobs,
        higgsfieldActive: higgsfieldActive ?? HIGGSFIELD_SHARED_SLOTS,
      }) === 'byteplus'
      if (byteplusFree && faceSlots) {
        // Claim the row back only while it is still pending, then return the extra
        // credits in that same transaction. A row already sent to Higgsfield is not
        // refunded. The return uses its own dedupe id and leaves adjust_ai_video_credits
        // free for the later Seedance token reconcile.
        let movedBack = false
        if (premium > 0) {
          const { data: returned, error: returnError } = await client.rpc('return_seedance_overflow_to_byteplus', {
            p_publisher_id: row.publisher_id,
            p_video_gen_id: row.id,
            p_amount: premium,
          })
          if (returnError) {
            console.error(`[drain] Could not return overflow usage for ${row.id}:`, returnError.message)
          }
          movedBack = !returnError && returned !== -1 && returned != null
        } else {
          const { data: moved } = await client
            .from('ai_video_generations')
            .update({ provider: 'byteplus' })
            .eq('id', row.id)
            .eq('provider', 'higgsfield')
            .eq('status', 'pending')
            .is('external_task_id', null)
            .select('id')
            .maybeSingle()
          movedBack = !!moved
        }
        if (movedBack) {
          faceSlots.activeSeedanceJobs += 1
          if (staffPublishers.has(row.publisher_id)) faceSlots.activeStaffSeedanceJobs += 1
        }
        result.skipped++
        continue
      }

      const { data: claimed } = await client
        .from('ai_video_generations')
        .update({ status: 'processing', processing_started_at: new Date().toISOString() })
        .eq('id', row.id)
        .eq('provider', 'higgsfield')
        .eq('status', 'pending')
        .select('id')
        .maybeSingle()
      if (!claimed) {
        result.skipped++
        continue
      }
      const references = Array.isArray(opts.references) ? opts.references as { url?: string }[] : []
      const storedImageUrl = references.find(reference => typeof reference.url === 'string' && !reference.url.startsWith('asset://'))?.url
      const faceArgs = {
        model: row.model,
        prompt: foldNegativeIntoPrompt(row.prompt, row.negative_prompt),
        imageUrl: storedImageUrl ?? '',
        duration: typeof opts.duration === 'number' ? opts.duration : 5,
        resolution: typeof opts.resolution === 'string' ? opts.resolution : '720p',
      }
      try {
        if (!storedImageUrl) throw new Error(`Seedance Higgsfield row ${row.id} has no image url`)
        faceArgs.imageUrl = await fetchableReferenceUrl(client, row.publisher_id, storedImageUrl)
        // A missing public host still submits. The minute check finishes the file.
        let webhookUrl: string | undefined
        try {
          webhookUrl = higgsfieldCustomerCallbackUrl(row.id)
        } catch (callbackError) {
          console.warn(`[drain] No Higgsfield callback URL for ${row.id}; the minute check will finish it`, callbackError instanceof Error ? callbackError.message : callbackError)
        }
        const taskId = await submitHiggsfieldSeedanceFace({ ...faceArgs, webhookUrl })
        await client.from('ai_video_generations').update({ external_task_id: taskId }).eq('id', row.id)
        result.submitted++
        remaining.set('higgsfield', (remaining.get('higgsfield') ?? 1) - 1)
      } catch (err) {
        if (isAmbiguousSubmitFailure(err)) {
          await markSubmitIndeterminate(client, row.id, {
            provider: 'higgsfield',
            accountIndex: null,
            reason: err instanceof Error ? err.message : String(err),
            fromStatuses: ['processing'],
          })
          result.skipped++
          continue
        }
        if (err instanceof HiggsfieldError) {
          const falRoom = remaining.get('fal-kling') ?? 0
          if (falRoom <= 0) {
            await client.from('ai_video_generations').update({ status: 'pending', provider: 'fal' }).eq('id', row.id)
            result.skipped++
            continue
          }
          try {
            if (!faceArgs.imageUrl) throw new Error(`Seedance fal row ${row.id} has no image url`)
            const taskId = await sendSeedanceFaceToFal(client, row, opts, faceArgs)
            await client.from('ai_video_generations').update({ provider: 'fal', external_task_id: taskId }).eq('id', row.id)
            remaining.set('fal-kling', falRoom - 1)
            result.submitted++
          } catch (falErr) {
            const message = falErr instanceof Error ? falErr.message : String(falErr)
            if (falErr instanceof FalKlingApiError && falErr.failureClass === 'indeterminate') {
              await client.from('ai_video_generations').update({ provider: 'fal' }).eq('id', row.id)
              await markSubmitIndeterminate(client, row.id, { provider: 'fal', accountIndex: null, reason: message, fromStatuses: ['processing'] })
              remaining.set('fal-kling', falRoom - 1)
              result.skipped++
              continue
            }
            await client.from('ai_video_generations').update({
              status: 'failed',
              provider: 'fal',
              error_message: message.slice(0, 200),
            }).eq('id', row.id)
            await refundVideoCredits(client, row.id, row.publisher_id, row.credit_cost, 'queue submission failed')
            result.failed++
          }
          continue
        }
        const message = err instanceof Error ? err.message : String(err)
        await client.from('ai_video_generations').update({ status: 'failed', error_message: message.slice(0, 200) }).eq('id', row.id)
        await refundVideoCredits(client, row.id, row.publisher_id, row.credit_cost, 'queue submission failed')
        result.failed++
      }
      continue
    } else if (rowProvider === 'fal' && isSeedance2(row.model)) {
      const { data: claimed } = await client
        .from('ai_video_generations')
        .update({ status: 'processing', processing_started_at: new Date().toISOString() })
        .eq('id', row.id)
        .eq('status', 'pending')
        .select('id')
        .maybeSingle()
      if (!claimed) {
        result.skipped++
        continue
      }
      const opts = (row.options && typeof row.options === 'object') ? row.options as Record<string, unknown> : {}
      const references = Array.isArray(opts.references) ? opts.references as { url?: string }[] : []
      const storedImageUrl = references.find(reference => typeof reference.url === 'string' && !reference.url.startsWith('asset://'))?.url
      try {
        if (!storedImageUrl) throw new Error(`Seedance fal row ${row.id} has no image url`)
        const imageUrl = await fetchableReferenceUrl(client, row.publisher_id, storedImageUrl)
        const taskId = await sendSeedanceFaceToFal(client, row, opts, {
          imageUrl,
          duration: typeof opts.duration === 'number' ? opts.duration : 5,
          resolution: typeof opts.resolution === 'string' ? opts.resolution : '720p',
        })
        await client.from('ai_video_generations').update({ external_task_id: taskId }).eq('id', row.id)
        result.submitted++
        remaining.set('fal-kling', (remaining.get('fal-kling') ?? 1) - 1)
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        if (err instanceof FalKlingApiError && err.failureClass === 'indeterminate') {
          await markSubmitIndeterminate(client, row.id, { provider: 'fal', accountIndex: null, reason: message, fromStatuses: ['processing'] })
          remaining.set('fal-kling', (remaining.get('fal-kling') ?? 1) - 1)
          result.skipped++
          continue
        }
        await client.from('ai_video_generations').update({ status: 'failed', error_message: message.slice(0, 200) }).eq('id', row.id)
        await refundVideoCredits(client, row.id, row.publisher_id, row.credit_cost, 'queue submission failed')
        result.failed++
      }
      continue
    } else if (rowProvider === 'kling' || rowProvider === 'fal') {
      // Kling (ENG-205 U6): single key, package-level slot ceiling. CAS claim mirrors the
      // other branches; Kling is deliberately NOT in the moderation-fallback chain (R16).
      const { data: claimed } = await client
        .from('ai_video_generations')
        .update({ status: 'processing', processing_started_at: new Date().toISOString() })
        .eq('id', row.id)
        .eq('status', 'pending')
        .select('id')
        .maybeSingle()

      if (!claimed) {
        result.skipped++
        continue
      }

      const opts = (row.options && typeof row.options === 'object') ? row.options as Record<string, unknown> : {}
      const klingTransport = getKlingTransport(opts)

      // Ensure a webhook callback (same reason as the BytePlus block: a row created without
      // one could otherwise only ever complete via the poll cron).
      if (klingTransport === 'direct' && !opts.callbackUrl) {
        const webhookSecret = process.env.KLING_WEBHOOK_SECRET
        const siteUrl = process.env.NEXT_PUBLIC_SITE_URL
          || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '')
        if (webhookSecret && siteUrl) {
          opts.callbackUrl = `${siteUrl}/api/webhook/kling-video?token=${webhookSecret}`
        }
      }

      try {
        if (rowProvider === 'fal' && klingTransport !== 'fal') {
          throw new Error(`FAL row ${row.id} is missing FAL transport metadata`)
        }
        const modelConfig = AI_VIDEO_MODELS[row.model as keyof typeof AI_VIDEO_MODELS]
        const isMinimaxRow = modelConfig?.provider === 'minimax'
        if (!modelConfig || (modelConfig.provider !== 'kling' && !isMinimaxRow)) {
          throw new Error(`Unknown Kling model slug: ${row.model}`)
        }
        if (isMinimaxRow && klingTransport !== 'fal') {
          throw new Error(`MiniMax row ${row.id} is missing FAL transport metadata`)
        }
        // Shared stored→client mapper (same one the POST dispatch uses) — field-name drift
        // between the DB shape and KlingSubmitOptions must not diverge per caller.
        const klingOptions = klingSubmitOptionsFromStored(opts, { externalTaskId: row.id })
        const siteUrl = process.env.NEXT_PUBLIC_SITE_URL
          || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '')
        const falWebhookUrl = falCallbackUrlForRow(siteUrl ? `${siteUrl}/api/webhook/fal-kling-video` : undefined, row.id)
        const taskId = isMinimaxRow
          ? await submitFalMinimaxH3Job({
              endpointId: resolveMinimaxH3Endpoint(row.model, minimaxH3OptionsFromStored(opts).references),
              prompt: row.prompt,
              options: minimaxH3OptionsFromStored(opts),
              negativePrompt: row.negative_prompt,
              webhookUrl: falWebhookUrl,
            })
          : klingTransport === 'fal'
          ? await submitFalKlingJob({
              endpointId: falKlingEndpointFromStored(opts) as FalKlingEndpointId,
              prompt: row.prompt,
              options: klingOptions,
              negativePrompt: row.negative_prompt,
              webhookUrl: falWebhookUrl,
            })
          : await submitKlingJob(modelConfig.modelId as KlingModelId, row.prompt, klingOptions, row.negative_prompt)
        await client
          .from('ai_video_generations')
          .update({ external_task_id: taskId })
          .eq('id', row.id)

        remaining.set(slotKey, (remaining.get(slotKey) ?? 1) - 1)
        result.submitted++
        console.log(`[drain] Submitted Kling job ${row.id} → task ${taskId}`)
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        if (err instanceof FalKlingApiError && err.failureClass === 'indeterminate') {
          await markSubmitIndeterminate(client, row.id, { provider: 'fal', accountIndex: null, reason: message })
          remaining.set(slotKey, 0)
          result.skipped++
          continue
        }
        const failureClass = err instanceof FalKlingApiError ? err.failureClass : classifyKlingFailure({
          message,
          serviceCode: (err as { serviceCode?: number })?.serviceCode,
          httpStatus: (err as { httpStatus?: number })?.httpStatus,
        })

        if (failureClass === 'retryable') {
          // Rate limit / concurrency / 5xx — revert to pending with the charge held and stop
          // draining Kling this cycle (R9: never a generation failure, never a refusal).
          await client
            .from('ai_video_generations')
            .update({ status: 'pending' })
            .eq('id', row.id)
          remaining.set(slotKey, 0)
          result.skipped++
          console.warn(`[drain] Kling transient failure for job ${row.id}, deferring: ${message.slice(0, 120)}`)
          continue
        }

        await reportBrokenVideoAccount(client, message)
        const errMsg = failureClass === 'moderation'
          ? contentBlockedMessage(row.model, message)
          : `Queue submission failed: ${message.slice(0, 200)}`
        await client
          .from('ai_video_generations')
          .update({ status: 'failed', error_message: errMsg })
          .eq('id', row.id)
        await refundVideoCredits(client, row.id, row.publisher_id, row.credit_cost, 'queue submission failed')
        result.failed++
        console.error(`[drain] Failed Kling job ${row.id}:`, message)
      }
    } else {
      // Unknown provider — skip
      result.skipped++
      console.warn(`[drain] Unknown provider '${rowProvider}' for job ${row.id}`)
    }
  }

  return result
}
