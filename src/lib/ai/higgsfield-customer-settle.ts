/**
 * Finish a customer Seedance clip that overflowed to Higgsfield (ENG-919).
 *
 * Studio's webhook writes `studio_generations`. This writes `ai_video_generations`.
 * The callback is only a wake-up: the file URL in the body is ignored, and Higgsfield's
 * status endpoint is the only source for a refund or a save. A leaked URL can make us
 * look, and cannot aim the copy at a host the attacker chose.
 *
 * The file is copied into our bucket before the gallery sees it, so no new browser host
 * is required. A copy that fails goes back to `processing` (Higgsfield keeps the file
 * for about seven days). It is not refunded. The minute check retries it.
 */

import { NextRequest, NextResponse, after } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createServiceClient } from '@/lib/supabase/server'
import { getGenerationStatus, type HiggsfieldStatusResult } from '@/lib/studio/higgsfield-client'
import { higgsfieldCustomerWebhookAuth } from '@/lib/ai/higgsfield-seedance-video'
import { drainPendingJobs } from '@/lib/ai/drain-pending-jobs'
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'
import { syncGenerationFeedRow } from '@/lib/agent/media-bridge'
import { assertUrlSafeToFetch } from '@/lib/net/safe-fetch'
import { downloadAndUploadVideo } from '@/lib/storage/upload-video'
import { recordVideoGenerationCost } from '@/lib/costs/video-cost'
import { adoptProviderCallback } from '@/lib/ai/settle-indeterminate-submits'
import { submitIndeterminateMarker } from '@/lib/ai/submit-indeterminate'

const ROW_COLUMNS = 'id, publisher_id, credit_cost, external_task_id, client_workspace_id, status, provider'

/** Inside Higgsfield's ten-second callback budget, after the row read. */
const WEBHOOK_STATUS_TIMEOUT_MS = 6_000
const POLL_STATUS_TIMEOUT_MS = 15_000
/** Let the callback land before the minute check asks. */
const PROCESSING_WAIT_MS = 30_000
/** A live copy may take the full download budget. Don't start a second one over it. */
const COPY_WAIT_MS = 3 * 60_000
const POLL_BATCH = 10

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const KNOWN_STATUSES = new Set(['queued', 'in_progress', 'completed', 'failed', 'nsfw', 'canceled'])
const FAILURE_STATUSES = new Set(['failed', 'nsfw', 'canceled'])

interface CustomerVideoRow {
  id: string
  publisher_id: string
  credit_cost: number
  external_task_id: string | null
  client_workspace_id: string | null
  status: string
  provider: string
}

export interface HiggsfieldCustomerPollResult {
  checked: number
  completed: number
  failed: number
}

type SettleOutcome = 'completed' | 'failed' | 'waiting' | 'reset' | 'ignored'

const callAgain = (error: string) => NextResponse.json({ error }, { status: 503 })
const ignored = () => NextResponse.json({ received: true, ignored: true })

function failureMessage(status: HiggsfieldStatusResult): string {
  if (status.status === 'nsfw') return 'Higgsfield blocked this clip'
  if (status.status === 'canceled') return 'Higgsfield canceled this clip'
  const detail = status.error?.replace(/\s+/g, ' ').trim().slice(0, 160)
  return detail ? `Higgsfield: ${detail}` : 'Higgsfield generation failed'
}

function classify(status: HiggsfieldStatusResult): 'progress' | 'success' | 'failure' | 'retry' {
  if (!KNOWN_STATUSES.has(status.status)) return 'retry'
  if (status.status === 'queued' || status.status === 'in_progress') return 'progress'
  if (status.status === 'completed') return status.outputUrls.length > 0 ? 'success' : 'retry'
  if (FAILURE_STATUSES.has(status.status)) return 'failure'
  return 'retry'
}

async function syncFeed(client: SupabaseClient, row: CustomerVideoRow): Promise<void> {
  if (!row.client_workspace_id) return
  await syncGenerationFeedRow(client, {
    table: 'ai_video_generations',
    id: row.id,
    workspaceId: row.client_workspace_id,
    actorUserId: row.publisher_id,
  }).catch((error) => {
    console.warn('[higgsfield-customer] feed sync miss', row.id, error instanceof Error ? error.message : error)
  })
}

async function openSlot(client: SupabaseClient, jobId: string): Promise<void> {
  await drainPendingJobs(client).catch((error) => {
    console.error('[higgsfield-customer] drain after settle failed', jobId, error instanceof Error ? error.message : error)
  })
}

async function failCustomerVideo(
  client: SupabaseClient,
  row: CustomerVideoRow,
  message: string,
  from: 'processing' | 'downloading',
): Promise<SettleOutcome> {
  const { data } = await client
    .from('ai_video_generations')
    .update({ status: 'failed', error_message: message.slice(0, 200) })
    .eq('id', row.id)
    .eq('status', from)
    .select('id')
    .maybeSingle()
  if (!data) return 'ignored'
  await refundVideoCredits(client, row.id, row.publisher_id, row.credit_cost ?? 0, message)
  await syncFeed(client, row)
  return 'failed'
}

async function resetCopy(client: SupabaseClient, jobId: string): Promise<void> {
  await client
    .from('ai_video_generations')
    .update({ status: 'processing' })
    .eq('id', jobId)
    .eq('status', 'downloading')
}

/** The row is already `downloading`. One writer wins the move to `completed`. */
export async function saveClaimedHiggsfieldCustomerFile(
  client: SupabaseClient,
  row: CustomerVideoRow,
  sourceUrl: string,
  via: 'webhook' | 'poll',
): Promise<SettleOutcome> {
  try {
    await assertUrlSafeToFetch(sourceUrl)
    const saved = await downloadAndUploadVideo({
      videoUrl: sourceUrl,
      publisherId: row.publisher_id,
      rowId: row.id,
      serviceClient: client,
      upsert: true,
    })
    if (!saved.ok) {
      console.error('[higgsfield-customer] copy failed; leaving it to the minute check', { jobId: row.id, reason: saved.reason })
      await resetCopy(client, row.id)
      return 'reset'
    }
    const { data: wrote } = await client
      .from('ai_video_generations')
      .update({
        status: 'completed',
        video_url: saved.videoUrl,
        provider_video_url: sourceUrl,
        storage_path: saved.storagePath,
        storage_provider: saved.storageProvider,
        ...(saved.durationSec ? { duration_sec: saved.durationSec } : {}),
        reupload_status: 'completed',
        reupload_completed_at: new Date().toISOString(),
        completed_at: new Date().toISOString(),
        completed_via: via,
      })
      .eq('id', row.id)
      .eq('status', 'downloading')
      .select('id')
      .maybeSingle()
    if (!wrote) return 'ignored'
    recordVideoGenerationCost(client, row.id)
    await syncFeed(client, row)
    return 'completed'
  } catch (error) {
    console.error('[higgsfield-customer] copy threw; leaving it to the minute check', {
      jobId: row.id,
      error: error instanceof Error ? error.message : error,
    })
    await resetCopy(client, row.id)
    return 'reset'
  }
}

async function claimDownloading(client: SupabaseClient, row: CustomerVideoRow): Promise<boolean> {
  const { data } = await client
    .from('ai_video_generations')
    .update({ status: 'downloading' })
    .eq('id', row.id)
    .eq('status', 'processing')
    .select('id')
    .maybeSingle()
  return !!data
}

async function loadRow(client: SupabaseClient, jobId: string): Promise<{ row: (CustomerVideoRow & { options?: unknown }) | null; error: boolean }> {
  const { data, error } = await client
    .from('ai_video_generations')
    .select(`${ROW_COLUMNS}, options`)
    .eq('id', jobId)
    .maybeSingle()
  if (error) return { row: null, error: true }
  return { row: data as (CustomerVideoRow & { options?: unknown }) | null, error: false }
}

/**
 * The request a callback names: the documented envelope's `request_id`, or a job-set's own `id`
 * (the shape Studio's receiver also reads, ENG-836). Null for anything else.
 */
async function callbackRequestId(req: NextRequest): Promise<string | null> {
  const body: unknown = await req.json().catch(() => undefined)
  if (!body || typeof body !== 'object') return null
  const o = body as { request_id?: unknown; id?: unknown; jobs?: unknown }
  if (typeof o.request_id === 'string' && UUID.test(o.request_id)) return o.request_id
  if (typeof o.id === 'string' && UUID.test(o.id) && Array.isArray(o.jobs)) return o.id
  return null
}

export async function handleHiggsfieldCustomerCallback(req: NextRequest): Promise<NextResponse> {
  const jobId = req.nextUrl.searchParams.get('job')
  const token = req.nextUrl.searchParams.get('token')
  if (!jobId || !token || !/^[0-9a-f-]{36}$/i.test(jobId)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const auth = higgsfieldCustomerWebhookAuth(jobId, token)
  if (auth === 'missing-key') return callAgain('Webhook is not configured')
  if (auth !== 'ok') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const service = await createServiceClient()
  const loaded = await loadRow(service, jobId)
  if (loaded.error) return callAgain('Could not read the job')
  const row = loaded.row
  if (!row || row.provider !== 'higgsfield') return ignored()
  if (row.status === 'downloading') return NextResponse.json({ received: true })
  if (row.status !== 'processing') return ignored()
  // ENG-1386: a submit that got no answer never saved its request id. Only Higgsfield holds this
  // signed address, so the callback's request is ours once Higgsfield's status endpoint knows it.
  const unanswered = !row.external_task_id && submitIndeterminateMarker(row.options)?.provider === 'higgsfield'
  const requestId = row.external_task_id ?? (unanswered ? await callbackRequestId(req) : null)
  if (!requestId) return callAgain('Request id not saved yet')

  let status: HiggsfieldStatusResult
  try {
    status = await getGenerationStatus(requestId, WEBHOOK_STATUS_TIMEOUT_MS)
  } catch (error) {
    console.error('[higgsfield-customer] status lookup failed', { jobId, error: error instanceof Error ? error.message : error })
    return callAgain('Status lookup failed')
  }
  if (!row.external_task_id) {
    if (!KNOWN_STATUSES.has(status.status)) return callAgain('Status lookup failed')
    if (!(await adoptProviderCallback(service, row.id, 'higgsfield', requestId))) return callAgain('Could not adopt the job')
    console.log('[higgsfield-customer] adopted request for a submit that got no answer', { jobId, requestId })
    row.external_task_id = requestId
  }

  const kind = classify(status)
  if (kind === 'progress') return NextResponse.json({ received: true })
  if (kind === 'retry') return callAgain('Not finished yet')
  if (kind === 'failure') {
    const outcome = await failCustomerVideo(service, row, failureMessage(status), 'processing')
    if (outcome === 'failed') await openSlot(service, row.id)
    return NextResponse.json({ received: true })
  }

  const sourceUrl = status.outputUrls[0]
  if (!sourceUrl) return callAgain('Not finished yet')
  if (!(await claimDownloading(service, row))) return ignored()
  after(async () => {
    const outcome = await saveClaimedHiggsfieldCustomerFile(service, row, sourceUrl, 'webhook')
    if (outcome === 'completed') await openSlot(service, row.id)
  })
  return NextResponse.json({ received: true })
}

async function settlePolled(
  client: SupabaseClient,
  row: CustomerVideoRow & { updated_at?: string },
): Promise<SettleOutcome> {
  if (!row.external_task_id) return 'waiting'
  let status: HiggsfieldStatusResult
  try {
    status = await getGenerationStatus(row.external_task_id, POLL_STATUS_TIMEOUT_MS)
  } catch (error) {
    console.error('[higgsfield-customer] poll status failed', { jobId: row.id, error: error instanceof Error ? error.message : error })
    return 'waiting'
  }
  const kind = classify(status)
  if (kind === 'failure') {
    const from = row.status === 'downloading' ? 'downloading' : 'processing'
    return failCustomerVideo(client, row, failureMessage(status), from)
  }
  if (kind !== 'success') return 'waiting'
  const sourceUrl = status.outputUrls[0]
  if (!sourceUrl) return 'waiting'
  if (row.status === 'processing') {
    if (!(await claimDownloading(client, row))) return 'ignored'
  }
  return saveClaimedHiggsfieldCustomerFile(client, row, sourceUrl, 'poll')
}

/** Backup for a callback that never arrives, and for a copy that died after the claim. */
export async function pollHiggsfieldCustomerVideos(client: SupabaseClient): Promise<HiggsfieldCustomerPollResult> {
  const processingCutoff = new Date(Date.now() - PROCESSING_WAIT_MS).toISOString()
  const copyCutoff = new Date(Date.now() - COPY_WAIT_MS).toISOString()
  const [processing, copying] = await Promise.all([
    client
      .from('ai_video_generations')
      .select(`${ROW_COLUMNS}, options, updated_at`)
      .eq('provider', 'higgsfield')
      .eq('status', 'processing')
      .is('options->>executionRoute', null)
      .not('external_task_id', 'is', null)
      .lt('updated_at', processingCutoff)
      .order('updated_at', { ascending: true })
      .limit(POLL_BATCH),
    client
      .from('ai_video_generations')
      .select(`${ROW_COLUMNS}, options, updated_at`)
      .eq('provider', 'higgsfield')
      .eq('status', 'downloading')
      .is('options->>executionRoute', null)
      .not('external_task_id', 'is', null)
      .lt('updated_at', copyCutoff)
      .order('updated_at', { ascending: true })
      .limit(POLL_BATCH),
  ])

  if (processing.error) console.error('[higgsfield-customer] processing poll read failed:', processing.error.message)
  if (copying.error) console.error('[higgsfield-customer] copy poll read failed:', copying.error.message)
  const rows = [
    ...((processing.data ?? []) as Array<CustomerVideoRow & { options?: unknown }>),
    ...((copying.data ?? []) as Array<CustomerVideoRow & { options?: unknown }>),
  ].filter(row => {
    const route = row.options && typeof row.options === 'object'
      ? (row.options as { executionRoute?: unknown }).executionRoute
      : undefined
    return route !== 'higgsfield'
  })
  const result: HiggsfieldCustomerPollResult = { checked: 0, completed: 0, failed: 0 }
  for (const row of rows) {
    result.checked += 1
    const outcome = await settlePolled(client, row)
    if (outcome === 'completed') result.completed += 1
    if (outcome === 'failed') result.failed += 1
  }
  if (result.completed > 0 || result.failed > 0) await openSlot(client, rows[0]?.id ?? 'poll')
  return result
}
