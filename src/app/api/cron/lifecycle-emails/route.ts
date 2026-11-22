import { NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { LIFECYCLE_EMAIL_KINDS, lifecycleEmailsEnabled, sendLifecycleEmails } from '@/lib/email/lifecycle-emails'

/**
 * ENG-2256 — hourly sweep for the free-user lifecycle emails (welcome, nudge, reset). The ONLY
 * sender of these emails. Off (claims and sends nothing) until LIFECYCLE_EMAILS_ENABLED=true.
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60

const BATCH = 50

export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if (!lifecycleEmailsEnabled()) return NextResponse.json({ enabled: false, sent: {} })

  const service = await createServiceClient()
  const sent: Record<string, number> = {}
  for (const kind of LIFECYCLE_EMAIL_KINDS) sent[kind] = await sendLifecycleEmails(service, kind, BATCH)
  return NextResponse.json({ enabled: true, sent })
}
