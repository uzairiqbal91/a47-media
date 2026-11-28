/**
 * ENG-2419 — daily: a style round's unsaved letters are removed 30 days after the round's last activity
 * (`cleanUpUnsavedStyleLetters`). `?dryRun=1` counts what would go and changes nothing.
 * Auth: Vercel sends Authorization: Bearer <CRON_SECRET> automatically.
 */
import { NextRequest, NextResponse } from 'next/server'
import { cleanUpUnsavedStyleLetters } from '@/lib/brand/style-round-cleanup'
import { createServiceClient } from '@/lib/supabase/server'

export const maxDuration = 120

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const dryRun = request.nextUrl.searchParams.get('dryRun') === '1'
  const result = await cleanUpUnsavedStyleLetters(await createServiceClient(), { dryRun })
  if (result.errors.length > 0) console.error('[style-round-cleanup] left for the next run:', result.errors.join('; '))
  console.log(`[style-round-cleanup] dryRun=${dryRun} rounds=${result.rounds} letters=${result.letters} versions=${result.versions} pictures=${result.pictures} files=${result.files} filesRemoved=${result.filesRemoved} skipped=${result.skipped}`)
  const nothingDone = result.rounds === 0 && result.filesRemoved === 0
  return NextResponse.json(result, { status: result.errors.length > 0 && nothingDone ? 500 : 200 })
}
