import { NextResponse } from 'next/server'
import { intakeShowcasePosts } from '@/lib/dashboard/showcase-intake-store'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60

/** ENG-811 — 10:00 Malaysia time, save up to seven new public videos for staff review. */
export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  try {
    const result = await intakeShowcasePosts()
    return NextResponse.json(result)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Showcase intake failed'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
