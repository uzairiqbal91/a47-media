/**
 * Preference dream (ENG-321).
 *
 * Every four hours (UTC 00, 04, 08, 12, 16, 20) start one durable pipeline
 * per live desk. This route only dispatches; each workspace then walks its
 * own open chats. Never auto-deletes Memory.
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
      `[preference-dream] eligible=${result.eligible} started=${result.started} errors=${result.errors}`,
    )
    return NextResponse.json(result)
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Dream failed'
    console.error('[preference-dream] cron error:', message)
    return NextResponse.json({ error: 'Failed to run preference dream' }, { status: 500 })
  }
}
