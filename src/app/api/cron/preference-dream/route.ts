/**
 * Preference dream (ENG-321).
 *
 * Insert-only learning of high-quality A47 newsroom desk habits across every
 * live workspace. Spread across 96 fifteen-minute slots so the run stays
 * inside Vercel time limits. Never auto-deletes Memory.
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
      `[preference-dream] slot=${result.slot} eligible=${result.eligible} scanned=${result.scannedWorkspaces} recorded=${result.recorded} truncated=${result.truncated} errors=${result.errors}`,
    )
    return NextResponse.json(result)
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Dream failed'
    console.error('[preference-dream] cron error:', message)
    return NextResponse.json({ error: 'Failed to run preference dream' }, { status: 500 })
  }
}
