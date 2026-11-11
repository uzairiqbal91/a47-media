'use client'

import { useActionState, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import type { RecipeLines } from '@/lib/ads/ad-library-recipe-review'
import { cn } from '@/lib/utils'

/**
 * ENG-1942 — approve one recipe: Keep / Fix / Drop and a comment. Choosing Fix opens the recipe's
 * lines for editing (v1: lines only). The server re-checks staff, refuses edited lines unless the
 * verdict is Fix, and refuses a save when someone else reviewed the recipe since this page loaded.
 */

export type SaveRecipeReviewState = { status: 'idle' } | { status: 'saved'; verdict: string } | { status: 'error'; message: string }

const LINE_MAX = { hook: 200, problem: 200, cta: 120, line: 300 }

const choiceClass =
  'flex min-h-11 flex-1 cursor-pointer items-center justify-center rounded-sm border px-3 text-sm font-medium text-foreground transition-colors hover:bg-muted/40 has-[:checked]:border-primary has-[:checked]:bg-primary/10 has-[:checked]:text-primary has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring sm:min-h-9'

const fmt = (t: number | null) => (t == null ? '' : `${Math.round(t * 10) / 10}s`)

function LineField({ name, label, value, max, rows = 1 }: { name: string; label: string; value: string | null; max: number; rows?: number }) {
  return (
    <label className="block space-y-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      <Textarea name={name} defaultValue={value ?? ''} maxLength={max} rows={rows} className="min-h-11 text-sm" />
    </label>
  )
}

export function RecipeReviewForm({
  adItemId,
  basedOn,
  lines,
  action,
}: {
  adItemId: string
  /** The newest review id this page was shown with ('' when there is none). */
  basedOn: string
  lines: RecipeLines
  action: (prev: SaveRecipeReviewState, form: FormData) => Promise<SaveRecipeReviewState>
}) {
  const [state, formAction, pending] = useActionState(action, { status: 'idle' } as SaveRecipeReviewState)
  const [verdict, setVerdict] = useState<string>('')
  const formRef = useRef<HTMLFormElement>(null)

  useEffect(() => {
    if (state.status === 'saved') {
      formRef.current?.reset()
      setVerdict('')
    }
  }, [state])

  const editing = verdict === 'fix'
  return (
    <form ref={formRef} action={formAction} className="space-y-4" aria-label="Your review">
      <input type="hidden" name="adItemId" value={adItemId} />
      <input type="hidden" name="basedOn" value={basedOn} />
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-foreground">Your verdict</legend>
        <div className="flex gap-2">
          {[
            ['keep', 'Keep'],
            ['fix', 'Fix'],
            ['drop', 'Drop'],
          ].map(([value, label]) => (
            <label key={value} className={choiceClass}>
              <input type="radio" name="verdict" value={value} required className="sr-only" onChange={() => setVerdict(value)} />
              {label}
            </label>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">
          Keep sends this recipe to the ad planner. Fix lets you edit its lines; press Keep afterwards to approve them.
        </p>
      </fieldset>

      {editing && (
        <fieldset className="space-y-3 rounded-sm border p-3" data-testid="edit-lines">
          <legend className="px-1 text-sm font-medium text-foreground">Edit the lines</legend>
          <LineField name="line.hook" label="Hook" value={lines.hook} max={LINE_MAX.hook} />
          <LineField name="line.problem" label="Problem" value={lines.problem} max={LINE_MAX.problem} />
          <LineField name="line.cta" label="CTA" value={lines.cta} max={LINE_MAX.cta} />
          {lines.script.map((l, i) => (
            <LineField key={`s${i}`} name={`line.script.${i}`} label={`Script at ${fmt(l.startSec)}`} value={l.line} max={LINE_MAX.line} rows={2} />
          ))}
          {lines.onScreen.map((l, i) => (
            <LineField key={`o${i}`} name={`line.onScreen.${i}`} label={`On screen at ${fmt(l.startSec)}`} value={l.text} max={LINE_MAX.line} />
          ))}
          <p className="text-xs text-muted-foreground">Empty a script or on-screen line to remove it.</p>
        </fieldset>
      )}

      <label className="block space-y-2">
        <span className="text-sm font-medium text-foreground">Comment</span>
        <Textarea
          name="comment"
          maxLength={4000}
          rows={3}
          placeholder={verdict === 'keep' ? 'Optional.' : 'What is wrong, and what should change. Add a time like 0:04 if it helps.'}
        />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="sm" className="min-h-11 sm:min-h-9" disabled={pending}>
          {pending ? 'Saving…' : 'Save review'}
        </Button>
        <p aria-live="polite" className={cn('text-sm', state.status === 'error' ? 'text-destructive' : 'text-muted-foreground')}>
          {state.status === 'saved'
            ? state.verdict === 'fix'
              ? 'Saved. Press Keep when the lines are right.'
              : 'Saved.'
            : state.status === 'error'
              ? state.message
              : ''}
        </p>
      </div>
    </form>
  )
}
