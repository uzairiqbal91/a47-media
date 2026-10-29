/**
 * ENG-1783 (round 2) — keeps a47media.com/showcase in line with what is approved for the Creative
 * Suite showcase (src/lib/portfolio/suite-sync.ts): copies new approvals, replaces changed ones and
 * removes un-approved ones. Runs every 15 minutes (vercel.json), a few copies per run so each run
 * stays well inside its time.
 *
 * Auth: Vercel sends Authorization: Bearer <CRON_SECRET> automatically.
 */

import { revalidatePath } from 'next/cache'
import { NextRequest, NextResponse } from 'next/server'
import { syncSuitePieces } from '@/lib/portfolio/suite-sync'
import { createServiceClient } from '@/lib/supabase/server'

export const maxDuration = 800

const VIDEOS_PER_RUN = 3

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  const authHeader = request.headers.get('authorization')
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const service = await createServiceClient()
  const result = await syncSuitePieces(service, { limit: VIDEOS_PER_RUN })
  const changed = result.added.length + result.replaced.length + result.removed.length
  if (changed > 0) {
    revalidatePath('/showcase')
    console.log(`[portfolio] Creative Suite videos: ${result.added.length} added, ${result.replaced.length} replaced, ${result.removed.length} removed`)
  }
  if (result.error) console.error('[portfolio] Creative Suite showcase not read:', result.error)
  return NextResponse.json({ ok: !result.error, ...result })
}
