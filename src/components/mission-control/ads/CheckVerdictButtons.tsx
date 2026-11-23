'use client'

import { useActionState, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { SaveCheckVerdictState } from '@/app/mission-control/(staff)/ads/review/[videoId]/actions'
import { CHECK_VERDICT_NOTE_MAX, type CheckMark } from '@/lib/ads/ad-review-audit'
import { cn } from '@/lib/utils'

/**
 * ENG-2265 — "Was the AI right?" on one check of one run. Right saves at once; Wrong asks where
 * (optional, e.g. "hand at 0:04") before saving. The newest mark is shown; marking again adds one.
 */

const dateFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Dubai' })

function MarkLine({ mark }: { mark: CheckMark }) {
  return (
    <p className={cn('text-xs break-words', mark.verdict === 'right' ? 'text-success' : 'text-destructive')} data-testid="check-mark">
      {mark.verdict === 'right' ? 'Marked right' : 'Marked wrong'}
      {mark.note ? `: ${mark.note}` : ''}
      <span className="text-muted-foreground">
        {' '}
        · {mark.reviewerName ?? 'Staff'} · {dateFmt.format(new Date(mark.createdAt))}
      </span>
    </p>
  )
}

export function CheckVerdictButtons({
  runId,
  checkId,
  label,
  mark,
  action,
}: {
  runId: string
  checkId: string
  label: string
  mark: CheckMark | null
  action: (prev: SaveCheckVerdictState, form: FormData) => Promise<SaveCheckVerdictState>
}) {
  const [state, formAction, pending] = useActionState(action, { status: 'idle' } as SaveCheckVerdictState)
  const [askWhere, setAskWhere] = useState(false)
  const btn = 'px-3 sm:h-8'

  return (
    <div className="space-y-1">
      {mark ? <MarkLine mark={mark} /> : null}
      <form action={formAction} className="flex flex-wrap items-center gap-2" aria-label={`Was the AI right on ${label}?`}>
        <input type="hidden" name="runId" value={runId} />
        <input type="hidden" name="checkId" value={checkId} />
        <span className="text-xs text-muted-foreground">Was the AI right?</span>
        <Button type="submit" name="verdict" value="right" kind="secondary" className={btn} disabled={pending}>
          Right
        </Button>
        {askWhere ? (
          <>
            <Input
              name="note"
              maxLength={CHECK_VERDICT_NOTE_MAX}
              placeholder="Where? e.g. hand at 0:04"
              aria-label={`Where the AI was wrong on ${label}`}
              className="h-11 w-full min-w-0 flex-1 basis-48 text-sm sm:h-8"
            />
            <Button type="submit" name="verdict" value="wrong" kind="destructive" className={btn} disabled={pending}>
              Save wrong
            </Button>
          </>
        ) : (
          <Button type="button" kind="secondary" className={btn} onClick={() => setAskWhere(true)} disabled={pending}>
            Wrong
          </Button>
        )}
        <span aria-live="polite" className={cn('text-xs', state.status === 'error' ? 'text-destructive' : 'text-muted-foreground')}>
          {pending ? 'Saving…' : state.status === 'error' ? state.message : state.status === 'saved' ? 'Saved.' : ''}
        </span>
      </form>
    </div>
  )
}
