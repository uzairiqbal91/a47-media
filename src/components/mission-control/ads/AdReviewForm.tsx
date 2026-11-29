'use client'

import { useActionState, useEffect, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { AD_REVIEW_COMMENT_MAX, AD_VERDICTS, AD_VERDICT_LABELS } from '@/lib/ads/ad-review-view'
import type { SaveAdReviewState } from '@/app/mission-control/(staff)/ads/review/[videoId]/actions'
import { cn } from '@/lib/utils'

/**
 * ENG-1891 — Andre's review of one test video: Keep / Fix / Drop, "Would I stop scrolling for this?"
 * and a comment. The action re-checks staff and takes the reviewer and brand from the server.
 */

const choiceClass =
  'flex min-h-11 flex-1 cursor-pointer items-center justify-center rounded-sm border px-3 text-sm font-medium text-foreground transition-colors hover:bg-muted/40 has-[:checked]:border-primary has-[:checked]:bg-primary/10 has-[:checked]:text-primary has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring sm:min-h-9'

function Choices({ name, legend, options }: { name: string; legend: string; options: Array<[string, string]> }) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium text-foreground">{legend}</legend>
      <div className="flex gap-2">
        {options.map(([value, label]) => (
          <label key={value} className={choiceClass}>
            <input type="radio" name={name} value={value} required className="sr-only" />
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

export function AdReviewForm({
  videoId,
  action,
}: {
  videoId: string
  action: (prev: SaveAdReviewState, form: FormData) => Promise<SaveAdReviewState>
}) {
  const [state, formAction, pending] = useActionState(action, { status: 'idle' } as SaveAdReviewState)
  const formRef = useRef<HTMLFormElement>(null)

  useEffect(() => {
    if (state.status === 'saved') formRef.current?.reset()
  }, [state])

  return (
    <form ref={formRef} action={formAction} className="space-y-4" aria-label="Your review">
      <input type="hidden" name="videoId" value={videoId} />
      <Choices name="verdict" legend="Your verdict" options={AD_VERDICTS.map((v) => [v, AD_VERDICT_LABELS[v]])} />
      <Choices
        name="stopScrolling"
        legend="Would I stop scrolling for this?"
        options={[
          ['yes', 'Yes'],
          ['no', 'No'],
        ]}
      />
      <label className="block space-y-2">
        <span className="text-sm font-medium text-foreground">Comment</span>
        <Textarea
          name="comment"
          maxLength={AD_REVIEW_COMMENT_MAX}
          rows={4}
          placeholder="What works, what to change. Add a time like 0:04 if it helps."
        />
      </label>
      <label className="flex items-start gap-2 text-sm text-foreground">
        <input type="checkbox" name="universal" value="yes" className="mt-1 h-4 w-4" />
        <span>
          This applies to every brand
          <span className="block text-xs text-muted-foreground">
            Fix or Drop with a comment only. It is rewritten without brand or product names and waits on Ad review → Universal lessons until Andre approves it.
          </span>
        </span>
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="sm" className="min-h-11 sm:min-h-9" disabled={pending}>
          {pending ? 'Saving…' : 'Save review'}
        </Button>
        <p
          aria-live="polite"
          className={cn('text-sm', state.status === 'error' ? 'text-destructive' : 'text-muted-foreground')}
        >
          {state.status === 'saved'
            ? state.note
              ? `Saved. ${state.note}`
              : 'Saved.'
            : state.status === 'error'
              ? state.message
              : ''}
        </p>
      </div>
    </form>
  )
}
