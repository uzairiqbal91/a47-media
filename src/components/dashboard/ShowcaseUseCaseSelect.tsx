'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import { saveShowcaseUseCase } from '@/app/dashboard/showcase-review/actions'
import {
  SHOWCASE_USE_CASES,
  UNLABELLED_SECTION,
  parseShowcaseUseCase,
  type ShowcaseUseCase,
} from '@/lib/dashboard/showcase-use-cases'
import { cn } from '@/lib/utils'

const SELECT_CLASS = 'mt-1 w-full rounded-lg border border-border bg-card px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-60'

/** ENG-1316: the label that picks a post's Home section. "No label" puts it in "More from A47". */
export function ShowcaseUseCaseSelect({
  id,
  value,
  onChange,
  disabled,
  className,
  labelClassName = 'text-xs font-semibold uppercase tracking-wider text-muted-foreground',
}: {
  id: string
  value: ShowcaseUseCase | null
  onChange: (value: ShowcaseUseCase | null) => void
  disabled?: boolean
  className?: string
  labelClassName?: string
}) {
  return (
    <div className={className}>
      <label htmlFor={id} className={labelClassName}>Use case</label>
      <select
        id={id}
        value={value ?? ''}
        disabled={disabled}
        onChange={(event) => onChange(parseShowcaseUseCase(event.target.value))}
        className={SELECT_CLASS}
      >
        <option value="">No label ({UNLABELLED_SECTION.title})</option>
        {SHOWCASE_USE_CASES.map((useCase) => (
          <option key={useCase.key} value={useCase.key}>{useCase.label}</option>
        ))}
      </select>
    </div>
  )
}

/** The same dropdown on a saved post (review card, Approved page). It saves as soon as it changes. */
export function ShowcaseUseCaseEditor({
  postId,
  useCase,
  className,
}: {
  postId: string
  useCase: ShowcaseUseCase | null
  className?: string
}) {
  const router = useRouter()
  const [value, setValue] = useState<ShowcaseUseCase | null>(useCase)
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null)
  const [isPending, startTransition] = useTransition()

  const change = (next: ShowcaseUseCase | null) => {
    const before = value
    setValue(next)
    setMessage(null)
    startTransition(async () => {
      const formData = new FormData()
      formData.set('id', postId)
      formData.set('useCase', next ?? '')
      const result = await saveShowcaseUseCase(formData).catch(() => ({ ok: false as const, error: 'Could not save the label. Try again.' }))
      if (!result.ok) {
        setValue(before)
        setMessage({ text: result.error, error: true })
        return
      }
      setMessage({ text: 'Saved' })
      router.refresh()
    })
  }

  return (
    <div className={cn('max-w-xs', className)}>
      <ShowcaseUseCaseSelect id={`use-case-${postId}`} value={value} onChange={change} disabled={isPending} />
      <p role="status" aria-live="polite" className={cn('mt-1 flex min-h-4 items-center gap-1 text-xs', message?.error ? 'text-destructive' : 'text-muted-foreground')}>
        {isPending ? <><Loader2 className="h-3 w-3 animate-spin" /> Saving…</> : message?.text}
      </p>
    </div>
  )
}
