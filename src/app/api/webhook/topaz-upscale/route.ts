/**
 * ENG-1250 — Topaz upscale webhook. Topaz's body is undocumented and unsigned, so it is never
 * read: a call that carries our secret only triggers a status read of the job named in the URL.
 * The cron reconciles any job whose call never arrives.
 */
import { timingSafeEqual } from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { reconcileUpscale, UPSCALE_ROW_COLUMNS, type UpscaleRow } from '@/lib/video-upscale/upscale-service'

export const maxDuration = 300

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function safeCompare(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  return timingSafeEqual(Buffer.from(a), Buffer.from(b))
}

export async function POST(req: NextRequest) {
  const token = req.nextUrl.searchParams.get('token')
  const secret = process.env.TOPAZ_WEBHOOK_SECRET?.trim()
  if (!secret || !token || !safeCompare(token, secret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const id = req.nextUrl.searchParams.get('id')
  if (!id || !UUID.test(id)) return NextResponse.json({ error: 'Bad id' }, { status: 400 })

  const service = await createServiceClient()
  const { data: row } = await service.from('video_upscales').select(UPSCALE_ROW_COLUMNS).eq('id', id).maybeSingle()
  if (!row) return NextResponse.json({ ok: true })

  const outcome = await reconcileUpscale(service, row as UpscaleRow).catch((error) => {
    console.error(`[topaz-webhook] reconcile of ${id} failed:`, error)
    return 'error' as const
  })
  return NextResponse.json({ ok: true, outcome })
}
