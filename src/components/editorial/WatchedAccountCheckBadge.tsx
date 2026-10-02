'use client'

/**
 * ENG-1008 — what the account check last said about one watched account, beside it on the list.
 *
 * Three states, all read from the stored check (`watched_account_checks`) rather than from the
 * sitting it was earned in:
 *   • readable            → green "Checked 23 Sept"
 *   • any other result    → amber "Private when checked · 23 Sept" (what the check SAW)
 *   • no stored check     → muted "Not checked" — a statement of fact, deliberately not a warning.
 *     An account added before the check existed is not suspect, only unverified.
 *
 * The full timestamp is on hover. The context is fetched in the browser, so the date is formatted in
 * the viewer's own locale and zone without a server/client hydration mismatch.
 */
import { Check } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import type { ClearedFootageDraft } from '@/lib/editorial/routine-draft'
import { watchedAccountLastCheckLabel } from '@/lib/editorial/watched-account-check-copy'

function dayLabel(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}

function fullLabel(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString()
}

export function WatchedAccountCheckBadge({ lastCheck }: Pick<ClearedFootageDraft, 'lastCheck'>) {
  if (!lastCheck) {
    return <span className="shrink-0 text-[11px] text-muted-foreground">Not checked</span>
  }
  const day = dayLabel(lastCheck.checkedAt)
  const title = `Last checked ${fullLabel(lastCheck.checkedAt)}`.trim()
  const problem = watchedAccountLastCheckLabel(lastCheck.status)
  if (problem === null) {
    return (
      <Badge variant="secondary" className="shrink-0 gap-1 text-[11px]" title={title}>
        <Check className="h-3 w-3" aria-hidden="true" />
        {day ? `Checked ${day}` : 'Checked'}
      </Badge>
    )
  }
  return (
    <span className="shrink-0 text-[11px] text-amber-700 dark:text-amber-400" title={title}>
      {day ? `${problem} · ${day}` : problem}
    </span>
  )
}
