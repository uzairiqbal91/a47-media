/**
 * Webhook receiver for Higgsfield generation callbacks (ENG-721).
 *
 * Own receiver, not the Kling one taught a second schema (same reasoning as kling-video/route.ts).
 * Higgsfield does not sign callbacks, so the per-job secret rides in the URL we handed it at submit
 * (`?job=<id>&token=<secret>`) and is compared timing-safe against the row, before the body is read.
 *
 * Higgsfield wants a 2xx within ten seconds. It retries a 5xx or a network failure for up to two
 * hours and treats a 4xx as final. Copying a video into our bucket can take longer than ten seconds,
 * so the response goes out first and the completion runs in `after()`. The one-minute poll covers a
 * callback that never arrives or a copy that fails (in production: crons do not run on staging).
 *
 * A callback is also the only proof that a job Studio could not confirm really ran (a submit that
 * timed out or 5xx'd, or one escalated to `unconfirmed`), so it adopts that row before finishing it.
 *
 * The callback's own word is trusted only when it is complete: the documented envelope, for this
 * job's request, with a final status and, for a success, its files. Anything else (Kling Motion
 * Control's `{ id, type, created_at, jobs }` on 2026-09-26, ENG-834; a success without files; a status
 * Studio does not know; another request's id) is only news that the job moved: Studio asks Higgsfield's
 * status endpoint about the job's own request. Whatever cannot be settled now is answered 503, so
 * Higgsfield calls again; nothing that may be a paid render is ever answered with a final refusal.
 * A row that never learnt its request id asks about the job-set's own `id` instead, and saves it
 * once Higgsfield's status endpoint has answered for it (ENG-836).
 *
 * `kind=video` is a customer Seedance overflow row (`ai_video_generations`), not Studio.
 * That branch settles on its own and does not read `studio_generations`.
 */

import { timingSafeEqual } from 'crypto'
import { NextRequest, NextResponse, after } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { getGenerationStatus, parseStatusPayload, type HiggsfieldStatusResult } from '@/lib/studio/higgsfield-client'
import { adoptCallback, adoptLearntRequestId, drainQueue, finishJob } from '@/lib/studio/queue'

function safeCompare(a: string, b: string): boolean {
  // Byte lengths: timingSafeEqual throws on buffers of different lengths.
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

/** The statuses Higgsfield documents for a request. */
const KNOWN_STATUSES = new Set<string>(['queued', 'in_progress', 'completed', 'failed', 'nsfw', 'canceled'])

/** Inside Higgsfield's ten seconds, after the row read and the adoption write. */
const STATUS_TIMEOUT_MS = 6_000

/** The documented envelope, read; null for any other shape. */
function readEnvelope(body: unknown): { requestId: string | null; status: HiggsfieldStatusResult } | null {
  if (!body || typeof body !== 'object' || typeof (body as { status?: unknown }).status !== 'string') return null
  const envelope = body as { request_id?: unknown; status: string; error?: unknown; payload?: unknown }
  const payload = envelope.payload && typeof envelope.payload === 'object' ? (envelope.payload as Record<string, unknown>) : {}
  return {
    requestId: typeof envelope.request_id === 'string' ? envelope.request_id : null,
    status: parseStatusPayload({ ...payload, status: envelope.status, error: envelope.error ?? null }),
  }
}

/** A status that ends a job, with what it needs: a success must bring its files. */
function settles(status: HiggsfieldStatusResult): boolean {
  if (status.status === 'completed') return status.outputUrls.length > 0
  return status.status === 'failed' || status.status === 'nsfw' || status.status === 'canceled'
}

/** What an unread body says about itself, for the log: its keys and its ids, never its URLs. */
function describeBody(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== 'object') return { type: typeof body }
  const o = body as Record<string, unknown>
  const jobs = Array.isArray(o.jobs) ? o.jobs : []
  return {
    bodyKeys: Object.keys(o),
    id: typeof o.id === 'string' ? o.id : undefined,
    type: typeof o.type === 'string' ? o.type : undefined,
    jobs: jobs.slice(0, 3).map((j) =>
      j && typeof j === 'object' ? { keys: Object.keys(j), id: (j as { id?: unknown }).id, status: (j as { status?: unknown }).status } : typeof j,
    ),
  }
}

/**
 * The request a Kling Motion Control job-set callback (`{ id, type, created_at, jobs }`) names by its
 * own `id` (ENG-836; equal to the request id on 2026-09-26). Null for any other body.
 */
function jobSetRequestId(body: unknown): string | null {
  if (!body || typeof body !== 'object' || readEnvelope(body)) return null
  const o = body as { id?: unknown; jobs?: unknown }
  return typeof o.id === 'string' && /^[0-9a-f-]{36}$/i.test(o.id) && Array.isArray(o.jobs) ? o.id : null
}

const callAgain = (error: string) => NextResponse.json({ error }, { status: 503 })

export const maxDuration = 300

export async function POST(req: NextRequest) {
  const jobId = req.nextUrl.searchParams.get('job')
  const token = req.nextUrl.searchParams.get('token')
  if (!jobId || !token || !/^[0-9a-f-]{36}$/i.test(jobId)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  if (req.nextUrl.searchParams.get('kind') === 'video') {
    const { handleHiggsfieldCustomerCallback } = await import('@/lib/ai/higgsfield-customer-settle')
    return handleHiggsfieldCustomerCallback(req)
  }

  const service = await createServiceClient()
  const { data: row, error: readError } = await service
    .from('studio_generations')
    .select('id, created_by, kind, status, webhook_secret, higgsfield_request_id')
    .eq('id', jobId)
    .maybeSingle()
  // A read that failed is not a stranger: the job may be ours, so Higgsfield is asked to call again.
  if (readError) return callAgain('Could not read the job')
  if (!row || !safeCompare(token, row.webhook_secret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // Already finished (or never in flight): a late or repeated callback, whatever its shape.
  if (row.status !== 'rendering' && row.status !== 'unconfirmed') {
    return NextResponse.json({ received: true, ignored: true })
  }

  // A body that does not parse is just another shape Studio does not read.
  const body: unknown = await req.json().catch(() => undefined)
  const envelope = readEnvelope(body)
  const rowRequestId = row.higgsfield_request_id
  const forThisRequest = !!envelope && (!rowRequestId || !envelope.requestId || envelope.requestId === rowRequestId)

  // The callback's request id is saved only on a row that never learnt its own.
  if (!(await adoptCallback(service, row, rowRequestId ? null : forThisRequest ? envelope.requestId : null))) {
    // The row was adoptable a moment ago: it changed underneath, or the write failed. A retry sees which.
    return callAgain('Could not adopt the job')
  }

  let status: HiggsfieldStatusResult
  if (forThisRequest && settles(envelope.status)) {
    status = envelope.status
  } else if (forThisRequest && (envelope.status.status === 'queued' || envelope.status.status === 'in_progress')) {
    // Documented progress news: the final callback is still to come.
    return NextResponse.json({ received: true })
  } else {
    const known = rowRequestId ?? (forThisRequest ? envelope.requestId : null)
    // Tried only when nothing else names the request, and saved only once Higgsfield answers for it.
    const learnt = known ? null : jobSetRequestId(body)
    const requestId = known ?? learnt
    if (!requestId) {
      // Nothing to ask about yet (the submit's answer was lost, or its id is still being saved).
      // Higgsfield calls again; each call logs the body's own ids, the handle an operator needs.
      console.error('[higgsfield-webhook] unread callback and no request id to ask about; asking Higgsfield to call again', { jobId, ...describeBody(body) })
      return callAgain('No request id to ask about yet')
    }
    console.warn('[higgsfield-webhook] callback not read as final; asking the status endpoint', { jobId, ...describeBody(body) })
    try {
      status = await getGenerationStatus(requestId, STATUS_TIMEOUT_MS)
    } catch (err) {
      console.error('[higgsfield-webhook] status lookup failed; asking Higgsfield to call again', { jobId, error: err instanceof Error ? err.message : err })
      return callAgain('Status lookup failed')
    }
    // Higgsfield answered for it with a status it documents, so the id is real: saved now, the poll can
    // follow the job even if no later callback settles it, and a copy that fails is retried rather
    // than lost. An answer without a known status (read as "queued" by default) proves nothing.
    if (learnt) {
      if (!KNOWN_STATUSES.has(String(status.raw?.status))) {
        console.warn('[higgsfield-webhook] job-set id answered without a known status; asking Higgsfield to call again', { jobId, ...describeBody(status.raw) })
        return callAgain('Unreadable status for the job-set id')
      }
      if (!(await adoptLearntRequestId(service, row.id, learnt))) return callAgain('Could not save the request id')
    }
    if (!settles(status)) {
      console.warn('[higgsfield-webhook] status endpoint not final yet; asking Higgsfield to call again', { jobId, status: status.status, files: status.outputUrls.length })
      return callAgain('Not finished yet')
    }
  }

  after(async () => {
    try {
      const outcome = await finishJob(service, { ...row, status: 'rendering' }, status, 'webhook')
      console.log('[higgsfield-webhook] finished', { jobId, status: status.status, outcome })
      // Only a finished job frees a slot for the next one.
      if (outcome === 'saved' || outcome === 'failed') await drainQueue(service)
    } catch (err) {
      console.error('[higgsfield-webhook] completion failed', { jobId, error: err instanceof Error ? err.message : err })
    }
  })

  return NextResponse.json({ received: true })
}
