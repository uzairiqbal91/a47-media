import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { sweepStuckArticlePictures } from '@/lib/content/article-pictures'

/**
 * GET /api/cron/article-pictures-sweep — every 5 minutes (ENG-859).
 *
 * An article's cover and in-body pictures are made by a background job after the article is saved.
 * If that job dies, the piece would sit on "cover coming" forever — and approval and publishing
 * wait on it. This marks a cover still `generating` 15 minutes after the piece was saved, and body
 * pictures still `pending` after 20, as failed. It never paints and never retries a picture.
 */

export const maxDuration = 60

export async function GET(req: NextRequest) {
  // FAIL CLOSED, the same form as every other cron here: with CRON_SECRET unset nobody gets in.
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || req.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const summary = await sweepStuckArticlePictures(await createServiceClient())
    console.log(
      `[article-pictures-sweep] covers ${summary.coversFailed}/${summary.coversScanned} failed, `
      + `body pictures ${summary.bodiesFailed}/${summary.bodiesScanned} failed`,
    )
    return NextResponse.json({ ok: true, ...summary })
  } catch (e) {
    console.error('[article-pictures-sweep] failed:', (e as Error).message)
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 500 })
  }
}
