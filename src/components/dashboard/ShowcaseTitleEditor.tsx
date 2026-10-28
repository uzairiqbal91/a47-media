'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2, Pencil } from 'lucide-react'
import { saveShowcaseTitle } from '@/app/dashboard/showcase-review/actions'
import { PlainButton } from '@/components/ui/plain-button'

interface Props {
  id: string
  title: string
}

export function ShowcaseTitleEditor({ id, title }: Props) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(title)
  const [error, setError] = useState<string | null>(null)

  const cancel = () => {
    setDraft(title)
    setError(null)
    setEditing(false)
  }

  const save = () => {
    const next = draft.trim()
    if (!next) {
      setError('Name cannot be empty')
      return
    }
    if (next === title) {
      setEditing(false)
      return
    }
    startTransition(async () => {
      try {
        const formData = new FormData()
        formData.set('id', id)
        formData.set('title', next)
        await saveShowcaseTitle(formData)
        setError(null)
        setEditing(false)
        router.refresh()
      } catch {
        setError('Could not save the name')
      }
    })
  }

  if (!editing) {
    return (
      <PlainButton
        onClick={() => setEditing(true)}
        className="group inline-flex items-center gap-1.5 font-medium cursor-pointer"
        title="Rename"
      >
        <h2>{title}</h2>
        <Pencil className="h-3.5 w-3.5 text-muted-foreground group-hover:text-foreground" />
      </PlainButton>
    )
  }

  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        save()
      }}
    >
      <input
        autoFocus
        value={draft}
        maxLength={80}
        disabled={isPending}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') cancel()
        }}
        className="rounded-md border border-border bg-background px-2 py-1 text-sm font-medium"
        aria-label="Showcase name"
      />
      <PlainButton
        type="submit"
        disabled={isPending}
        className="inline-flex items-center gap-1 rounded-full bg-foreground px-3 py-1 text-xs font-medium text-background cursor-pointer disabled:opacity-60"
      >
        {isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
        Save
      </PlainButton>
      <PlainButton
        onClick={cancel}
        disabled={isPending}
        className="rounded-full bg-muted px-3 py-1 text-xs font-medium text-muted-foreground hover:text-foreground cursor-pointer"
      >
        Cancel
      </PlainButton>
      {error ? <span className="text-xs text-destructive">{error}</span> : null}
    </form>
  )
}
