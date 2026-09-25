/**
 * Webhook receiver for Higgsfield generation callbacks (ENG-721).
 *
 * Own receiver, not the Kling one taught a second schema (same reasoning as kling-video/route.ts).
 * Higgsfield does not sign callbacks, so the per-job secret rides in the URL we handed it at submit
 * (`?job=<id>&token=<secret>`) and is compared timing-safe against the row.
 *
 * Higgsfield wants a 2xx within ten seconds and retries for two hours otherwise. Copying a video
 * into our bucket can take longer than that, so the response goes out first and the completion
 * runs in `after()`. The one-minute poll covers a callback that never arrives or a copy that fails.
 *
 * A callback is also the only proof that a job Studio could not confirm really ran (a submit that
 * timed out or 5xx'd, or one escalated to `unconfirmed`), so it adopts that row before finishing it.
 */

import { timingSafeEqual } from 'crypto'
import { NextRequest, NextResponse, after } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { parseStatusPayload } from '@/lib/studio/higgsfield-client'
import { adoptCallback, drainQueue, finishJob } from '@/lib/studio/queue'

function safeCompare(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  return timingSafeEqual(Buffer.from(a), Buffer.from(b))
}

export const maxDuration = 300

export async function POST(req: NextRequest) {
  const jobId = req.nextUrl.searchParams.get('job')
  const token = req.nextUrl.searchParams.get('token')
  if (!jobId || !token || !/^[0-9a-f-]{36}$/i.test(jobId)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  if (!body || typeof body !== 'object' || typeof (body as { status?: unknown }).status !== 'string') {
    console.error('[higgsfield-webhook] Unrecognised callback shape:', {
      bodyKeys: body && typeof body === 'object' ? Object.keys(body as object) : typeof body,
    })
    return NextResponse.json({ error: 'Unrecognised callback shape' }, { status: 400 })
  }

  const service = await createServiceClient()
  const { data: row } = await service
    .from('studio_generations')
    .select('id, created_by, kind, status, webhook_secret, higgsfield_request_id')
    .eq('id', jobId)
    .maybeSingle()
  if (!row || !safeCompare(token, row.webhook_secret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const envelope = body as { request_id?: unknown; status: string; error?: unknown; payload?: unknown }
  const requestId = typeof envelope.request_id === 'string' ? envelope.request_id : null
  if (!(await adoptCallback(service, row, requestId))) {
    return NextResponse.json({ received: true, ignored: true })
  }

  const payload = envelope.payload && typeof envelope.payload === 'object' ? (envelope.payload as Record<string, unknown>) : {}
  const status = parseStatusPayload({ ...payload, status: envelope.status, error: envelope.error ?? null })
  if (status.status === 'queued' || status.status === 'in_progress') {
    return NextResponse.json({ received: true })
  }

  after(async () => {
    try {
      const outcome = await finishJob(service, { ...row, status: 'rendering' }, status, 'webhook')
      console.log('[higgsfield-webhook] finished', { jobId, status: status.status, outcome })
      await drainQueue(service)
    } catch (err) {
      console.error('[higgsfield-webhook] completion failed', { jobId, error: err instanceof Error ? err.message : err })
    }
  })

  return NextResponse.json({ received: true })
}
