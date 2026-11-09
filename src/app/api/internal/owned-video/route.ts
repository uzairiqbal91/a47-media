import { after } from 'next/server'
import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'

import { persistProviderVideo } from '@/lib/storage/persist-provider-video'
import { createServiceClient } from '@/lib/supabase/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
/** The provider download is allowed 120s. This route has to outlive that. */
export const maxDuration = 300

const GENERATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function authorized(request: Request): boolean {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret) return false
  const presented = request.headers.get('authorization') ?? ''
  const expected = `Bearer ${cronSecret}`
  const left = Buffer.from(presented)
  const right = Buffer.from(expected)
  if (left.length !== right.length) return false
  return timingSafeEqual(left, right)
}

/**
 * Accept a finished video and copy it after the response. Webhooks only wait
 * for this 202. They do not download the file themselves.
 */
export async function POST(request: Request) {
  if (!authorized(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const body = await request.json().catch(() => null) as { id?: unknown } | null
  const id = typeof body?.id === 'string' ? body.id : ''
  if (!GENERATION_ID.test(id)) return NextResponse.json({ error: 'Invalid generation id' }, { status: 400 })

  const copy = async () => {
    const service = await createServiceClient()
    await persistProviderVideo(service, id, { pastWindow: true })
  }
  try {
    after(copy)
  } catch (error) {
    console.error('[owned-video] after() unavailable', error instanceof Error ? error.message : 'unknown')
    await copy()
  }
  return NextResponse.json({ accepted: true }, { status: 202 })
}
