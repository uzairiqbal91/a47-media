'use client'

/**
 * ENG-1059 — "Delete morning editorial": the way back to a fresh setup screen.
 *
 * Andre, 5 Oct 2026: a client must be able to delete their morning editorial whenever they want to
 * start afresh. Pause keeps everything and "Start setup again" keeps the history; this removes the
 * routine and every past card. The made pieces stay in the Content Library.
 *
 * The confirm follows the type-the-name pattern (Featurebase, Supabase, Greptile on Mobbin): the
 * consequences are spelled out, and the red button stays disabled until the workspace name matches.
 * The server checks the same name again, so the button is not the only lock.
 */

import { useState } from 'react'
import { AlertCircle, Loader2 } from 'lucide-react'

import { Button } from '@/components/ui/button'

export function DeleteRoutineSection({
  workspaceId,
  workspaceName,
  onDeleted,
}: {
  workspaceId: string
  workspaceName: string
  onDeleted: () => void
}) {
  const [confirming, setConfirming] = useState(false)
  const [typed, setTyped] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const matches = typed.trim() === workspaceName.trim()

  const remove = async () => {
    if (!matches || deleting) return
    setDeleting(true)
    setError(null)
    try {
      const res = await fetch(`/api/w/${workspaceId}/routine`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm_name: typed }),
      })
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null
        setError(body?.error ?? 'Could not delete your morning editorial.')
        return
      }
      onDeleted()
    } catch {
      setError('Could not reach the server. Try again in a moment.')
    } finally {
      setDeleting(false)
    }
  }

  return (
    <section
      className="mt-10 rounded-lg border border-destructive/30 p-4"
      aria-labelledby="delete-routine-heading"
      data-testid="delete-routine-section"
    >
      <h2 id="delete-routine-heading" className="text-sm font-semibold text-foreground">
        Delete morning editorial
      </h2>
      {!confirming ? (
        <div className="mt-1 flex flex-wrap items-center justify-between gap-3">
          <p className="text-[13px] leading-relaxed text-muted-foreground">
            Remove this routine and its history, and set it up again from scratch.
          </p>
          <Button type="button" variant="destructive" onClick={() => setConfirming(true)}>
            Delete morning editorial
          </Button>
        </div>
      ) : (
        <div className="mt-2">
          <p className="text-[13px] leading-relaxed text-muted-foreground">
            This permanently deletes your settings, your watch list and every past morning card. The
            mornings stop until you set up again. Pieces already made stay in your Content Library.
            This cannot be undone.
          </p>
          <label htmlFor="delete-routine-confirm" className="mt-3 block text-[13px] text-foreground">
            Type <span className="font-semibold">{workspaceName}</span> to confirm
          </label>
          <input
            id="delete-routine-confirm"
            type="text"
            autoComplete="off"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            className="mt-1 w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
          />
          {error && (
            <div className="mt-3 flex items-start gap-2 text-destructive" role="alert">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <p className="text-[13px]">{error}</p>
            </div>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button type="button" variant="destructive" disabled={!matches || deleting} onClick={() => void remove()}>
              {deleting && <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden="true" />}
              Delete everything
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={deleting}
              onClick={() => {
                setConfirming(false)
                setTyped('')
                setError(null)
              }}
            >
              Keep it
            </Button>
          </div>
        </div>
      )}
    </section>
  )
}
