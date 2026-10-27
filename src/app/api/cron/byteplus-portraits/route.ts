/**
 * Virtual portrait release cron — deletes the BytePlus face portraits that finished, failed,
 * cancelled and deleted videos no longer need, so they do not fill the shared asset pool (ENG-1688).
 * Runs every 10 minutes (vercel.json), whether or not any video is waiting to be saved.
 *
 * Auth: Vercel sends Authorization: Bearer <CRON_SECRET> automatically.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { sweepVirtualPortraits } from '@/lib/ai/byteplus-portrait-sweep'

export const maxDuration = 120

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  const authHeader = request.headers.get('authorization')
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const serviceClient = await createServiceClient()
  const result = await sweepVirtualPortraits(serviceClient)
  if (result.released > 0 || result.orphans > 0) {
    console.log(`[portrait-sweep] released ${result.released}, orphans ${result.orphans}`)
  }
  return NextResponse.json({ ok: true, ...result })
}
