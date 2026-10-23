'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Loader2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import type { UndoableReonboarding } from '@/lib/clients/reonboarding-history'
import type { ReonboardingPart } from '@/lib/clients/reonboarding-parts'

/**
 * ENG-564 — "Undo this change", on the brand document it would change back.
 *
 * ─── Why it is a quiet line and not a second big button ───
 *
 * Undoing is rarer than changing direction and more alarming to meet unexpectedly. It sits under
 * the header as one sentence naming the change and its date, so an operator who is not looking for
 * it does not have to read past it, and one who is looking for it finds it exactly where the change
 * they regret is described.
 *
 * It appears only while there IS something to undo: the server returns null once a change has been
 * undone, and null when nothing about it landed in the first place.
 */

const PART_LABEL: Record<ReonboardingPart, string> = {
  voice: 'brand voice guide',
  rules: 'editorial rules',
  look: 'brand kit',
}

function list(parts: ReonboardingPart[]): string {
  const names = parts.map((p) => PART_LABEL[p])
  if (names.length <= 1) return names[0] ?? 'nothing'
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

export function UndoDirectionChange({
  workspaceId,
  change,
}: {
  workspaceId: string
  change: UndoableReonboarding
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [undoing, setUndoing] = useState(false)

  const when = new Date(change.changedAt).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'long',
  })

  async function handleUndo() {
    setUndoing(true)
    try {
      const res = await fetch(
        `/api/clients/${workspaceId}/reonboard/${change.id}/undo`,
        { method: 'POST' },
      )
      const body = (await res.json().catch(() => ({}))) as {
        status?: string
        detail?: string
        part?: ReonboardingPart
        outcomes?: { part: ReonboardingPart; status: string; detail?: string }[]
      }

      // A stale refusal is the one worth spelling out in full: nothing was written, and the reason
      // names which document moved on. A generic "could not undo" would send an operator looking
      // for a fault instead of at the newer work they are about to discard.
      if (res.status === 409 && body.status === 'stale') {
        toast.error(body.detail ?? 'Something changed since — nothing was undone.')
        return
      }
      if (!res.ok) {
        throw new Error(
          body.outcomes?.find((o) => o.status === 'failed')?.detail
            ?? body.detail
            ?? `The change could not be undone (${res.status})`,
        )
      }

      if (body.status === 'already_undone') {
        toast.info('That change had already been undone.')
      } else {
        const restored = (body.outcomes ?? []).filter((o) => o.status === 'restored')
        const failed = (body.outcomes ?? []).filter((o) => o.status === 'failed')
        if (failed.length > 0) {
          toast.warning(
            `Put back ${list(restored.map((o) => o.part))}, but ${list(failed.map((o) => o.part))} did not restore: ${failed[0]?.detail ?? 'no reason given'}`,
          )
        } else {
          toast.success(`Put back ${list(restored.map((o) => o.part))}.`)
        }
      }

      setOpen(false)
      router.refresh()
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setUndoing(false)
    }
  }

  return (
    <>
      <p className="font-sans text-xs text-muted-foreground print:hidden">
        Direction changed on {when} — {list(change.parts)} rebuilt.{' '}
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="underline underline-offset-2 hover:text-foreground"
        >
          Undo this change
        </button>
      </p>

      {open && (
        <Dialog open onOpenChange={(next) => !undoing && setOpen(next)}>
          <DialogContent className="theme-creator theme-a47 max-w-lg" role="alertdialog">
            <DialogHeader>
              <DialogTitle>Put back what they had before {when}?</DialogTitle>
              <DialogDescription>
                This goes back to the {list(change.restorableParts)} they had before the change —
                all of it together, so nothing is left disagreeing with anything else.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-3">
              <p className="font-sans text-sm text-muted-foreground">
                Nothing is deleted. The version they are on now is kept, and going back is saved as
                a new version of its own — so this is reversible too.
              </p>
              <p className="font-sans text-sm text-muted-foreground">
                Their content is not touched. Pieces written since the change keep saying they were
                written in that voice, because they were.
              </p>
              {change.restorableParts.length < change.parts.length && (
                <p className="font-sans text-sm text-muted-foreground">
                  Only {list(change.restorableParts)} can be put back — the rest never rebuilt.
                </p>
              )}
            </div>

            <DialogFooter>
              <Button variant="ghost" disabled={undoing} onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button disabled={undoing} onClick={handleUndo}>
                {undoing && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                {undoing ? 'Putting it back…' : 'Put it back'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  )
}
