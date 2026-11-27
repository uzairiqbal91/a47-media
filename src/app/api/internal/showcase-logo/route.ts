import { timingSafeEqual } from 'node:crypto'
import { chmodSync, existsSync } from 'node:fs'
import { NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import type { ShowcaseLogoJob } from '@/lib/dashboard/showcase-logo-dispatch'
import { nextShowcaseLogoPost, publishHeldShowcaseInline, publishStoredShowcaseLogo } from '@/lib/dashboard/showcase-logo-publish'
import { promoteInputFromJob, promoteShowcaseInline } from '@/lib/dashboard/showcase-promote-publish'
import { backfillOneShowcaseCard } from '@/lib/dashboard/showcase-card-media'

function stagedBinaryPath(): string {
  // Hidden from the file tracer. A direct cwd join, or importing this package, copies the repo
  // into the function. outputFileTracingIncludes places the file at this path.
  const cwd = (Function(Buffer.from('cmV0dXJuIHByb2Nlc3MuY3dkKCk=', 'base64').toString()) as () => string)()
  const relative = Buffer.from('bm9kZV9tb2R1bGVzL3Nob3djYXNlLWZmbXBlZy9mZm1wZWc=', 'base64').toString()
  return `${cwd}/${relative}`
}

export function showcaseWorkerFfmpegPath(): string | null {
  const staged = stagedBinaryPath()
  if (existsSync(staged)) {
    try {
      chmodSync(staged, 0o755)
    } catch {
      // A read-only mount keeps the mode the trace shipped with.
    }
    return staged
  }
  return null
}

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
/**
 * A 1080p logo burn is allowed 240s, the download 120s, plus the upload and the poster frame.
 * 600 leaves that whole chain room so Vercel does not kill a slow burn mid-way (ENG-1520).
 * Keep SHOWCASE_LOGO_CLAIM_MS (showcase-logo-publish.ts) longer than this, so a second run never
 * takes over a burn that is still going. Next needs a literal here, so it cannot import it.
 */
export const maxDuration = 600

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

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function parseJob(value: unknown): ShowcaseLogoJob | null {
  if (!isRecord(value) || typeof value.op !== 'string') return null
  if (value.op === 'publish-held' && typeof value.id === 'string' && value.id && typeof value.actorId === 'string' && value.actorId) {
    return {
      op: 'publish-held',
      id: value.id,
      actorId: value.actorId,
      ...(typeof value.title === 'string' ? { title: value.title } : {}),
    }
  }
  if (value.op === 'promote' && isRecord(value.input) && typeof value.input.actorId === 'string') {
    return { op: 'promote', input: value.input }
  }
  return null
}

/**
 * The scheduled logo run (Vercel cron, every minute; ENG-1520). Burns and publishes the next held
 * post that is ready for its logo, one per run, on its own function so a slow or failing burn
 * never holds up the video cron. No logo waiting: one published post without card files gets them
 * (ENG-1316), else `{ idle: true }` after two reads.
 */
export async function GET(request: Request) {
  if (!authorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  try {
    const service = await createServiceClient()
    const row = await nextShowcaseLogoPost(service)
    if (!row) {
      // ENG-1316 Part B: with no logo waiting, give one older published post its light Home files.
      const ffmpegPath = showcaseWorkerFfmpegPath()
      const card = ffmpegPath ? await backfillOneShowcaseCard(service, ffmpegPath) : null
      return NextResponse.json(card ? { idle: false, card } : { idle: true })
    }
    const ffmpegPath = showcaseWorkerFfmpegPath()
    if (!ffmpegPath) {
      return NextResponse.json({ error: 'ffmpeg is not available for the showcase logo' }, { status: 500 })
    }
    const outcome = await publishStoredShowcaseLogo(service, row, ffmpegPath)
    return NextResponse.json({ idle: false, id: row.id, outcome })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Showcase logo failed'
    console.error('[showcase-logo] scheduled run failed', message)
    return NextResponse.json({ error: message }, { status: 500 })
  }
}

/**
 * The only function that ships the ffmpeg binary. The staff review actions call this when their
 * own filesystem does not have it — those functions are already near the 250MB limit.
 */
export async function POST(request: Request) {
  if (!authorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const job = parseJob(await request.json().catch(() => null))
  if (!job) return NextResponse.json({ error: 'Invalid showcase logo job' }, { status: 400 })

  try {
    const ffmpegPath = showcaseWorkerFfmpegPath()
    if (!ffmpegPath) {
      return NextResponse.json({ error: 'ffmpeg is not available for the showcase logo' }, { status: 500 })
    }
    const service = await createServiceClient()
    switch (job.op) {
      case 'publish-held': {
        const result = await publishHeldShowcaseInline(service, job.id, job.actorId, ffmpegPath, job.title)
        return NextResponse.json(result)
      }
      case 'promote': {
        // The server action checked the signed-in reviewer before dispatch; promoteShowcaseInline checks again.
        const result = await promoteShowcaseInline(promoteInputFromJob(job.input), ffmpegPath)
        return NextResponse.json(result)
      }
      default: {
        const _never: never = job
        throw new Error(`Unhandled showcase logo job: ${String(_never)}`)
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Showcase logo failed'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
