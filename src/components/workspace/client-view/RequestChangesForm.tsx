'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { AlertTriangle, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import {
  CLIENT_CHANGE_REASONS,
  COMMENT_REQUIRED_MESSAGE,
  commentAfterPickingReason,
  composeClientRejection,
} from './request-changes'

/**
 * "What should change?" — a reject with a required comment (ENG-1073).
 *
 * Desktop: a card in the post screen's action column. Phone: a bottom sheet with a scrim. The sheet
 * is rendered in place with `position: fixed` rather than portalled, so it stays inside the client
 * view's themed tree (`theme-creator theme-a47`) and picks up the A47 tokens.
 */
export function RequestChangesForm({
  onSubmit,
  onCancel,
  submitting,
  error,
}: {
  /** Called with the composed `rejection_reason`. */
  onSubmit: (rejectionReason: string) => void
  onCancel: () => void
  submitting: boolean
  /** A server refusal to show under the comment (e.g. "comment required"). */
  error?: string | null
}) {
  const [reasonId, setReasonId] = useState<string | null>(null)
  const [comment, setComment] = useState('')
  const [showRequired, setShowRequired] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const titleId = useId()
  const fieldId = useId()
  const errorId = useId()

  useEffect(() => {
    textareaRef.current?.focus()
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) onCancel()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onCancel, submitting])

  const pickReason = (id: string) => {
    setReasonId(id)
    const next = commentAfterPickingReason(comment, id)
    setComment(next)
    setShowRequired(false)
    requestAnimationFrame(() => {
      const el = textareaRef.current
      if (!el) return
      el.focus()
      el.setSelectionRange(next.length, next.length)
    })
  }

  const send = () => {
    const reason = composeClientRejection(reasonId, comment)
    if (!reason) {
      setShowRequired(true)
      textareaRef.current?.focus()
      return
    }
    onSubmit(reason)
  }

  const errorText = showRequired ? COMMENT_REQUIRED_MESSAGE : error ?? null

  return (
    <>
      <div
        className="fixed inset-0 z-40 bg-foreground/45 md:hidden"
        aria-hidden="true"
        onClick={submitting ? undefined : onCancel}
      />
      <section
        role="dialog"
        aria-labelledby={titleId}
        className={cn(
          'rounded-card border border-border bg-card p-5',
          'max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:z-50 max-md:max-h-[88dvh] max-md:overflow-y-auto',
          'max-md:rounded-b-none max-md:rounded-t-2xl max-md:border-x-0 max-md:border-b-0 max-md:pb-[max(1.25rem,env(safe-area-inset-bottom))]',
          'max-md:shadow-[0_-12px_40px_rgba(36,36,36,0.2)]',
        )}
      >
        <h2 id={titleId} className="text-xl font-semibold text-foreground">
          What should change?
        </h2>
        <p className="mt-1.5 text-[0.9375rem] text-muted-foreground">
          Your editor-in-chief reads this word for word and sends you a new version.
        </p>

        <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Quick reasons">
          {CLIENT_CHANGE_REASONS.map((reason) => {
            const pressed = reasonId === reason.id
            return (
              <button
                key={reason.id}
                type="button"
                aria-pressed={pressed}
                onClick={() => pickReason(reason.id)}
                className={cn(
                  'inline-flex min-h-11 items-center rounded-pill border px-4 text-[0.9375rem] font-medium transition-colors',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
                  pressed
                    ? 'border-primary bg-primary/[0.08] text-primary'
                    : 'border-input bg-card text-foreground hover:bg-muted',
                )}
              >
                {reason.label}
              </button>
            )
          })}
        </div>

        <label htmlFor={fieldId} className="mt-5 block text-sm font-semibold text-foreground">
          Your comment <span className="font-normal text-muted-foreground">(required)</span>
        </label>
        <Textarea
          ref={textareaRef}
          id={fieldId}
          value={comment}
          maxLength={1000}
          rows={4}
          placeholder="e.g. Show the can, not a glass"
          aria-invalid={errorText ? true : undefined}
          aria-describedby={errorText ? errorId : undefined}
          onChange={(event) => {
            setComment(event.target.value)
            if (showRequired) setShowRequired(false)
          }}
          className={cn(
            'mt-2 rounded-control bg-card text-[0.9375rem] placeholder:text-placeholder',
            errorText && 'border-destructive ring-1 ring-destructive',
          )}
        />
        {errorText ? (
          <p id={errorId} role="alert" className="mt-2 flex items-start gap-2 text-sm text-destructive">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>{errorText}</span>
          </p>
        ) : null}

        <div className="mt-4 flex items-center gap-3">
          <Button type="button" onClick={send} disabled={submitting} className="h-11 flex-1 rounded-control text-[0.9375rem]">
            {submitting ? <Loader2 className="animate-spin" aria-hidden /> : null}
            Send to your editor-in-chief
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={onCancel}
            disabled={submitting}
            className="h-11 rounded-control text-[0.9375rem]"
          >
            Cancel
          </Button>
        </div>
      </section>
    </>
  )
}
