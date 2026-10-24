import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { decodeActivityCursor, hasAgentActivity, loadUsageActivity, loadWeekBreakdown, readSwitchedAtStrict, type ActivityCursor } from '@/lib/usage/load-usage-activity'
import { isUsageCategory, usageActivityCsv, type UsageActivityItem } from '@/lib/usage/usage-activity'

/**
 * ENG-1637 — Settings → Usage for the signed-in person.
 *
 *   GET ?before=<iso>&type=<category>   one page of jobs, newest first (+ this week's breakdown on the first page)
 *   GET ?format=csv&type=<category>     every job since the switch to usage cents, as CSV
 *
 * Reads with the service client, always filtered to the signed-in user's id.
 */
const CSV_MAX_ITEMS = 5000

export const maxDuration = 60

export async function GET(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const params = new URL(request.url).searchParams
  const type = params.get('type')
  const category = isUsageCategory(type) ? type : null
  const rawBefore = params.get('before')
  const before = decodeActivityCursor(rawBefore)
  if (rawBefore && !before) return NextResponse.json({ error: 'Bad cursor' }, { status: 400 })

  const service = await createServiceClient()
  try {
    if (params.get('format') === 'csv') {
      // One switch read for the whole export; repeats (a job straddling two pages) are dropped as
      // they arrive, so the cap counts real rows.
      const switchedAt = await readSwitchedAtStrict(service)
      const items: UsageActivityItem[] = []
      const seen = new Set<string>()
      let cursor: ActivityCursor | null = null
      let more = false
      do {
        const page = await loadUsageActivity(service, user.id, { before: cursor, limit: 100, category, switchedAt })
        for (const item of page.items) if (!seen.has(item.id)) { seen.add(item.id); items.push(item) }
        cursor = decodeActivityCursor(page.nextBefore)
        more = cursor !== null
      } while (more && items.length < CSV_MAX_ITEMS)
      const { data: allowance } = await service.from('usage_allowances').select('weekly_limit_cents')
        .eq('publisher_id', user.id).maybeSingle()
      const csv = usageActivityCsv(items.slice(0, CSV_MAX_ITEMS), (allowance as { weekly_limit_cents?: number } | null)?.weekly_limit_cents)
      const note = more ? `"Only the newest ${CSV_MAX_ITEMS} rows are included."\n` : ''
      return new NextResponse(csv + note, {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="a47-usage.csv"',
          'Cache-Control': 'no-store',
        },
      })
    }

    // The breakdown and the Mission Control check cover the whole account: only the first,
    // unfiltered page carries them.
    const firstPage = !before && !category
    const [page, week, agent] = await Promise.all([
      loadUsageActivity(service, user.id, { before, limit: 20, category }),
      firstPage ? loadWeekBreakdown(service, user.id) : Promise.resolve(null),
      // Only decides whether one filter shows: a failed check hides it, not the whole page.
      firstPage ? hasAgentActivity(service, user.id).catch((error) => {
        console.error('[usage/activity] Mission Control check failed:', error)
        return false
      }) : Promise.resolve(undefined),
    ])
    return NextResponse.json({ ...page, week, ...(agent === undefined ? {} : { hasAgentActivity: agent }) }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    console.error('[usage/activity] read failed:', error)
    return NextResponse.json({ error: 'Usage activity could not be loaded.' }, { status: 500 })
  }
}
