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

/**
 * Confirm before archiving a client.
 *
 * Replaces `window.confirm`, which the roster used. Three reasons it had to go: it is unstyled and
 * enormous on a phone, it blocks the whole browser thread (so it cannot be driven by the browser
 * automation the viewport sweep uses), and it reads as a system error rather than a decision.
 *
 * Built on the app's existing `dialog.tsx` with `role="alertdialog"` rather than pulling in shadcn's
 * `AlertDialog`: that primitive and its Radix package are not installed, and a new dependency means
 * a lockfile change — something this repo has tripped on before (npm-lockfile-macos-ci).
 * `alertdialog` is what tells a screen reader this is a decision, not a panel.
 */
export function ArchiveClientDialog({
  workspaceId,
  clientName,
  open,
  onOpenChange,
}: {
  workspaceId: string
  clientName: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const router = useRouter()
  const [archiving, setArchiving] = useState(false)

  async function handleArchive() {
    setArchiving(true)
    try {
      const res = await fetch(`/api/clients/${workspaceId}/archive`, { method: 'POST' })
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(body?.error ?? `Archive failed (${res.status})`)
      }
      toast.success(`${clientName} archived.`)
      onOpenChange(false)
      // Re-run the server component so the tile leaves the grid. Deliberately NOT an optimistic
      // local filter: the tile disappears only once the server confirms, so a failed archive cannot
      // look like it worked (the Story Studio landing-list lesson).
      router.refresh()
    } catch (err) {
      toast.error((err as Error).message || 'Archive failed')
    } finally {
      // Same reason as EditClientDialog: the row usually unmounts after a successful archive, but
      // when it does not — an archive that succeeds while the refresh returns the row, or a reopen
      // from a fold — a latched `archiving` leaves the dialog undismissable, since `onOpenChange`
      // is guarded by it.
      setArchiving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !archiving && onOpenChange(next)}>
      <DialogContent role="alertdialog" className="theme-creator theme-a47 sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Archive {clientName}?</DialogTitle>
          <DialogDescription>
            They leave Mission Control and their workspace becomes inaccessible. Nothing is deleted —
            you can restore them from View archived.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            onClick={() => onOpenChange(false)}
            disabled={archiving}
          >
            Cancel
          </Button>
          <Button type="button" onClick={() => void handleArchive()} disabled={archiving}>
            {archiving ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              'Archive'
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
