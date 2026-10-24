/**
 * ENG-1249 — fal webhook for AI fill reframes. The call must carry fal's signature; it then only
 * triggers a status read of the job named in the URL. A row whose send was interrupted (no request
 * id yet) learns its id here, because fal signed it and only fal knows our URL's row id.
 * The cron reconciles any job whose call never arrives.
 */
import { NextRequest, NextResponse } from 'next/server'
import { verifyFalWebhook } from '@/lib/ai/fal-kling-video-provider'
import { createServiceClient } from '@/lib/supabase/server'
import { PROMPT_RETRY_STATUS, reconcileReframe, REFRAME_ROW_COLUMNS, type ReframeRow } from '@/lib/video-reframe/reframe-service'

export const maxDuration = 300

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function POST(req: NextRequest) {
  const rawBody = await req.text()
  const verified = await verifyFalWebhook(rawBody, req.headers).catch(() => false)
  if (!verified) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const id = req.nextUrl.searchParams.get('id')
  if (!id || !UUID.test(id)) return NextResponse.json({ error: 'Bad id' }, { status: 400 })
  const requestId = req.headers.get('x-fal-webhook-request-id')

  const service = await createServiceClient()
  const { data: found } = await service.from('video_reframes').select(REFRAME_ROW_COLUMNS).eq('id', id).maybeSingle()
  if (!found) return NextResponse.json({ ok: true })
  let row = found as ReframeRow
  if (row.fal_request_id && requestId && row.fal_request_id !== requestId) return NextResponse.json({ ok: true })
  // A row on its template-prompt retry takes only the retry's id (its URL says retry=1): the
  // refused first job's call must never name the job that replaced it.
  const fromRetry = req.nextUrl.searchParams.get('retry') === '1'
  if (!row.fal_request_id && requestId && fromRetry === (row.provider_status === PROMPT_RETRY_STATUS)) {
    const { data: stamped } = await service
      .from('video_reframes')
      .update({ fal_request_id: requestId, updated_at: new Date().toISOString() })
      .eq('id', id)
      .is('fal_request_id', null)
      .select(REFRAME_ROW_COLUMNS)
      .maybeSingle()
    if (stamped) row = stamped as ReframeRow
  }

  const outcome = await reconcileReframe(service, row).catch((error) => {
    console.error(`[fal-reframe-webhook] reconcile of ${id} failed:`, error)
    return 'error' as const
  })
  return NextResponse.json({ ok: true, outcome })
}
