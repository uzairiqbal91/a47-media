'use client'

import { useEffect, useState } from 'react'
import { AlertTriangle, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'

type ChoiceOption = { id: string; name: string }

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; options: ChoiceOption[] }

/**
 * ENG-2436: a brand connect brought back several accounts this brand could use (LinkedIn in Page
 * mode returns every Page the person admins). One row per platform can be stored, so the person
 * picks one. The server offered the list and re-checks the pick; accounts another brand already
 * uses were skipped before this list was made.
 */
export function ChooseConnectAccountDialog({
  workspaceId,
  platformId,
  platformName,
  onClose,
  onConnected,
  className,
}: {
  workspaceId: string
  /** The platform to choose for, or null when the dialog is closed. */
  platformId: string | null
  platformName: string
  onClose: () => void
  onConnected: (username: string | null) => void
  className?: string
}) {
  const [state, setState] = useState<LoadState>({ status: 'loading' })
  const [picked, setPicked] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  useEffect(() => {
    if (!platformId) return
    let cancelled = false
    setState({ status: 'loading' })
    setPicked(null)
    setSaveError(null)
    void (async () => {
      try {
        const res = await fetch(`/api/w/${workspaceId}/connectors/social/choose`)
        const data = (await res.json().catch(() => ({}))) as { options?: ChoiceOption[]; error?: string }
        if (cancelled) return
        if (!res.ok) {
          setState({ status: 'error', message: choiceErrorMessage(data.error, platformName) })
          return
        }
        const options = data.options ?? []
        setState(options.length > 0
          ? { status: 'ready', options }
          : { status: 'error', message: `None of those ${platformName} accounts can be connected any more. Connect ${platformName} again.` })
        if (options.length === 1) setPicked(options[0]!.id)
      } catch {
        if (!cancelled) setState({ status: 'error', message: 'We couldn’t load the accounts. Check your connection and try again.' })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [platformId, platformName, workspaceId])

  const connect = async () => {
    if (!picked) return
    setSaving(true)
    setSaveError(null)
    try {
      const res = await fetch(`/api/w/${workspaceId}/connectors/social/choose`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountId: picked }),
      })
      const data = (await res.json().catch(() => ({}))) as { username?: string | null; error?: string }
      if (!res.ok) throw new Error(choiceErrorMessage(data.error, platformName))
      onConnected(data.username ?? null)
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'That didn’t connect. Try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={!!platformId} onOpenChange={(open) => { if (!open && !saving) onClose() }}>
      <DialogContent className={cn('theme-creator sm:max-w-md', className)}>
        <DialogHeader>
          <DialogTitle>Which {platformName} account should this brand post to?</DialogTitle>
          <DialogDescription>
            {platformName} gave us more than one. Pick one. Accounts another brand already uses were left out
            and nothing changed on them.
          </DialogDescription>
        </DialogHeader>

        {state.status === 'loading' ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground" aria-busy="true">
            <Loader2 className="size-4 animate-spin" aria-hidden /> Loading the accounts…
          </p>
        ) : state.status === 'error' ? (
          <p role="alert" className="flex items-start gap-2 text-sm text-destructive">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            {state.message}
          </p>
        ) : (
          <fieldset className="flex flex-col gap-2">
            <legend className="sr-only">{platformName} accounts</legend>
            {state.options.map((option) => (
              <label
                key={option.id}
                className={cn(
                  'flex cursor-pointer items-center gap-3 rounded-lg border px-3.5 py-3 text-sm transition-colors',
                  picked === option.id ? 'border-primary bg-primary/5' : 'border-border hover:border-input',
                )}
              >
                <input
                  type="radio"
                  name="connect-account"
                  value={option.id}
                  checked={picked === option.id}
                  onChange={() => setPicked(option.id)}
                  className="accent-primary"
                />
                <span className="min-w-0 truncate font-medium text-foreground">{option.name}</span>
              </label>
            ))}
          </fieldset>
        )}

        {saveError ? (
          <p role="alert" className="flex items-start gap-2 text-sm text-destructive">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            {saveError}
          </p>
        ) : null}

        <DialogFooter className="gap-2 sm:gap-2">
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={() => void connect()} disabled={saving || !picked || state.status !== 'ready'}>
            {saving ? <Loader2 className="animate-spin" aria-hidden /> : null}
            Connect this account
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function choiceErrorMessage(code: string | undefined, platformName: string): string {
  if (code === 'stale_choice') return `This choice ran out. Connect ${platformName} again.`
  if (code === 'not_usable') return 'That account can’t be connected to this brand any more. Pick another, or connect again.'
  if (code === 'try_again') return 'We couldn’t check the account just now. Try again in a moment.'
  return 'That didn’t connect. Try again, or ask A47 for help.'
}
