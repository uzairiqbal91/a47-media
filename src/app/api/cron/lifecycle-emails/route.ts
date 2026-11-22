import { NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { LIFECYCLE_EMAIL_KINDS, lifecycleEmailsEnabled, sendLifecycleEmails } from '@/lib/email/lifecycle-emails'

/**
 * ENG-2256 — hourly sweep for the free-user lifecycle emails (welcome, nudge, reset). The ONLY
 * sender of these emails. Off (claims and sends nothing) until LIFECYCLE_EMAILS_ENABLED=true.
 * A small batch per kind keeps a run well inside maxDuration; anything left waits for the next
 * hour, and a run cut off mid-way is picked up again by the claim (30-minute stale claims).
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60

const BATCH = 15

export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if (!lifecycleEmailsEnabled()) return NextResponse.json({ enabled: false, sent: {} })
  // Switched on without a way to send: say so instead of reporting "nobody due".
  if (!process.env.RESEND_API_KEY) {
    console.error('[lifecycle-emails] enabled but RESEND_API_KEY is missing; nothing sent')
    return NextResponse.json({ enabled: true, sent: {}, reason: 'no-resend-key' })
  }

  const service = await createServiceClient()
  const sent: Record<string, number> = {}
  for (const kind of LIFECYCLE_EMAIL_KINDS) sent[kind] = await sendLifecycleEmails(service, kind, BATCH)
  return NextResponse.json({ enabled: true, sent })
}
