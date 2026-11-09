import { after } from 'next/server'
import { timingSafeEqual } from 'node:crypto'
import { chmodSync, existsSync } from 'node:fs'
import { NextResponse } from 'next/server'

import { burnNextPendingAdCaption, burnStoredAdCaptions } from '@/lib/ads/burn-ad-captions'
import { createServiceClient } from '@/lib/supabase/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
/**
 * Download, a 120s encode, and the upload. The reupload cron is 120s and already
 * near the function size limit, so it cannot run this itself.
 */
export const maxDuration = 300

const GENERATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function stagedBinaryPath(): string {
  // Hidden from the file tracer. A direct cwd join copies the repo into the function.
  // outputFileTracingIncludes places the staged binary at this path.
  const cwd = (Function(Buffer.from('cmV0dXJuIHByb2Nlc3MuY3dkKCk=', 'base64').toString()) as () => string)()
  const relative = Buffer.from('bm9kZV9tb2R1bGVzL3Nob3djYXNlLWZmbXBlZy9mZm1wZWc=', 'base64').toString()
  return `${cwd}/${relative}`
}

function captionFfmpegPath(): string | null {
  const staged = stagedBinaryPath()
  if (!existsSync(staged)) return null
  try {
    chmodSync(staged, 0o755)
  } catch {
    // A read-only mount keeps the mode the trace shipped with.
  }
  return staged
}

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
 * One stored ad whose captions are still waiting. The reupload cron leaves the
 * plan pending, because that function does not ship ffmpeg.
 */
export async function GET(request: Request) {
  if (!authorized(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const binary = captionFfmpegPath()
  if (!binary) return NextResponse.json({ error: 'ffmpeg is not available for captions' }, { status: 500 })
  try {
    const service = await createServiceClient()
    const burned = await burnNextPendingAdCaption(service, binary)
    return NextResponse.json({ idle: !burned })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Caption burn failed'
    console.error('[ad-captions] scheduled run failed', message)
    return NextResponse.json({ error: message }, { status: 500 })
  }
}

export async function POST(request: Request) {
  if (!authorized(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const body = await request.json().catch(() => null) as { id?: unknown } | null
  const id = typeof body?.id === 'string' ? body.id : ''
  if (!GENERATION_ID.test(id)) return NextResponse.json({ error: 'Invalid generation id' }, { status: 400 })
  const binary = captionFfmpegPath()
  if (!binary) return NextResponse.json({ error: 'ffmpeg is not available for captions' }, { status: 500 })
  const burn = async () => {
    try {
      const service = await createServiceClient()
      await burnStoredAdCaptions(service, id, Date.now(), binary)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Caption burn failed'
      console.error('[ad-captions] burn failed', id, message)
    }
  }
  try {
    after(burn)
  } catch (error) {
    console.error('[ad-captions] after() unavailable', error instanceof Error ? error.message : 'unknown')
    await burn()
  }
  return NextResponse.json({ accepted: true }, { status: 202 })
}
