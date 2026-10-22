/**
 * ENG-1524 — daily sweep of knowledge-shelf files no shelf item points to (`shelf-orphans.ts`).
 *
 * Auth: Vercel sends Authorization: Bearer <CRON_SECRET> automatically.
 */

import { NextRequest, NextResponse } from 'next/server'

import { createServiceClient } from '@/lib/supabase/server'
import { sweepOrphanShelfFiles } from '@/lib/knowledge/shelf-orphans'

export const maxDuration = 120

const MAX_DELETES_PER_RUN = 5_000

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const result = await sweepOrphanShelfFiles(await createServiceClient(), Date.now(), MAX_DELETES_PER_RUN)
  if (result.error) {
    console.error('[knowledge-shelf-orphans] sweep stopped:', result.error)
    return NextResponse.json(result, { status: 500 })
  }
  console.log(`[knowledge-shelf-orphans] scanned=${result.scanned} deleted=${result.deleted}`)
  return NextResponse.json(result)
}
