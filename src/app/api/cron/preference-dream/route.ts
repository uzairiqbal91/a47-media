/**
 * Preference dream (ENG-321, ENG-849).
 *
 * Once a day (05:00 UTC) start one durable pipeline per live desk whose
 * user-message windows changed since its last dream. Unchanged desks are
 * skipped. This route only dispatches; each changed workspace then walks its
 * own open chats. Never auto-deletes Memory.
 *
 * Daily is enough: a dream stores a durable working habit, not a feed that
 * goes stale in a few hours.
 *
 * Auth: Vercel sends Authorization: Bearer <CRON_SECRET> automatically.
 */

import { NextRequest, NextResponse } from 'next/server'

import { dispatchOvernightDreams } from '@/lib/chat-preferences/dream'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 120

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  const authHeader = request.headers.get('authorization')
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const result = await dispatchOvernightDreams()
    console.log(
      `[preference-dream] eligible=${result.eligible} skipped=${result.skipped} started=${result.started} errors=${result.errors} skippedWindows=${result.skippedWindows} startedWindows=${result.startedWindows}`,
    )
    return NextResponse.json(result)
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Dream failed'
    console.error('[preference-dream] cron error:', message)
    return NextResponse.json({ error: 'Failed to run preference dream' }, { status: 500 })
  }
}
