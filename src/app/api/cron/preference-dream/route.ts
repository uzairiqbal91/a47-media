/**
 * Overnight preference dream (ENG-321).
 *
 * Learns desk habits from recently active chats and forgets stale dreamed
 * lines. Typed remember is never auto-deleted. Vercel Cron daily
 * (vercel.json). Does not wait for the operator to close the app.
 *
 * Auth: Vercel sends Authorization: Bearer <CRON_SECRET> automatically.
 */

import { NextRequest, NextResponse } from 'next/server'

import { runOvernightDream } from '@/lib/chat-preferences/dream'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 300

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  const authHeader = request.headers.get('authorization')
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const result = await runOvernightDream()
    console.log(
      `[preference-dream] workspaces=${result.scannedWorkspaces} recorded=${result.recorded} forgotten=${result.forgotten} errors=${result.errors}`,
    )
    return NextResponse.json(result)
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Dream failed'
    console.error('[preference-dream] cron error:', message)
    return NextResponse.json({ error: 'Failed to run preference dream' }, { status: 500 })
  }
}
