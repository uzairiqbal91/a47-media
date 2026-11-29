'use client'

import { useActionState } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import type { UniversalLessonFormState } from '@/app/mission-control/(staff)/ads/review/universal/actions'
import { cn } from '@/lib/utils'

type Action = (prev: UniversalLessonFormState, form: FormData) => Promise<UniversalLessonFormState>

export type UniversalLessonView = {
  id: string
  text: string
  targets: string[]
  bans: string[]
  status: 'pending' | 'approved' | 'reverted' | 'dismissed'
  proposedAt: string
  /** The row's `updated_at`: sent back so a newer change is never overwritten. */
  updatedAt: string
  sourceVideoId: string | null
}

const STATUS_LABEL: Record<UniversalLessonView['status'], string> = {
  pending: 'Waiting for Andre',
  approved: 'In use for every brand',
  reverted: 'Undone',
  dismissed: 'Dismissed',
}

function Message({ state }: { state: UniversalLessonFormState }) {
  if (state.status === 'idle') return null
  return (
    <p aria-live="polite" className={cn('text-sm', state.status === 'error' ? 'text-destructive' : 'text-muted-foreground')}>
      {state.message}
    </p>
  )
}

/**
 * ENG-2100 — one universal ad lesson on Ad review → Universal lessons. Andre (`canApprove`, decided on
 * the server from his signed-in account) approves or edits it; the action checks again. Any staff
 * member can undo an approved one or dismiss a waiting one.
 */
export function UniversalLessonCard({
  lesson,
  canApprove,
  approve,
  close,
}: {
  lesson: UniversalLessonView
  canApprove: boolean
  approve: Action
  close: Action
}) {
  const [approveState, approveAction, approving] = useActionState(approve, { status: 'idle' } as UniversalLessonFormState)
  const [closeState, closeAction, closing] = useActionState(close, { status: 'idle' } as UniversalLessonFormState)
  const open = lesson.status === 'pending' || lesson.status === 'approved'
  return (
    <li className="space-y-3 rounded-sm border p-4" data-testid={`universal-lesson-${lesson.id}`}>
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span className={cn('font-medium', lesson.status === 'approved' ? 'text-primary' : 'text-foreground')}>{STATUS_LABEL[lesson.status]}</span>
        <span>· {lesson.targets.join(', ') || 'no target'}</span>
        {lesson.bans.length > 0 ? <span>· bans {lesson.bans.join(', ')}</span> : null}
        <span>· proposed {lesson.proposedAt.slice(0, 10)}</span>
        {lesson.sourceVideoId ? (
          <a href={`/mission-control/ads/review/${lesson.sourceVideoId}`} className="underline hover:text-foreground">
            from this review
          </a>
        ) : null}
      </div>
      {open && canApprove ? (
        <form action={approveAction} className="space-y-2" aria-label="Approve or edit">
          <input type="hidden" name="id" value={lesson.id} />
          <input type="hidden" name="seenAt" value={lesson.updatedAt} />
          <Textarea name="text" defaultValue={lesson.text} maxLength={300} rows={3} aria-label="Lesson text" />
          <Button type="submit" size="sm" className="min-h-11 sm:min-h-9" disabled={approving}>
            {approving ? 'Saving…' : lesson.status === 'pending' ? 'Approve for every brand' : 'Save edit'}
          </Button>
          <Message state={approveState} />
        </form>
      ) : (
        <p className="text-sm text-foreground">{lesson.text}</p>
      )}
      {open ? (
        <form action={closeAction} className="space-y-2" aria-label={lesson.status === 'approved' ? 'Undo' : 'Dismiss'}>
          <input type="hidden" name="id" value={lesson.id} />
          <input type="hidden" name="from" value={lesson.status} />
          <input type="hidden" name="seenAt" value={lesson.updatedAt} />
          <Button type="submit" size="sm" variant="outline" className="min-h-11 sm:min-h-9" disabled={closing}>
            {closing ? 'Saving…' : lesson.status === 'approved' ? 'Undo' : 'Dismiss'}
          </Button>
          <Message state={closeState} />
        </form>
      ) : null}
    </li>
  )
}
