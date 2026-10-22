'use client'

/**
 * Edit client — the display name and the "test client" switch.
 *
 * ENG-266 shipped this as a rename-only dialog. ENG-436 widened it rather than adding a second
 * dialog: both fields are one PATCH against the same optimistically-locked row, and two dialogs
 * racing on the same `version` would 409 each other for no reason.
 *
 * The server half of the rename was always there: both PATCH routes accept `name`, the column is
 * freely mutable, and `client_workspaces_block_client_writes` deliberately does not cover it (the
 * original migration's own verification script asserts a rename must keep working). `is_test` is
 * deliberately outside that guard too, for a different reason — it is a staff display preference
 * with no authority attached (ENG-436 KTD4).
 *
 * WHY IT READS THE VERSION AT OPEN RATHER THAN TAKING IT AS A PROP. `PATCH /api/clients/[id]` is an
 * optimistic CAS on `version`, and every write bumps it via `trg_increment_client_workspace_version`.
 * `RosterClient` does not carry `version`, and threading it through would pin the value to PAGE LOAD
 * — a roster left open for ten minutes would send a version that is stale by construction and 409 on
 * an edit nobody else touched. Reading it when the dialog opens costs one request and makes the CAS
 * mean what it is for: catching a write that landed *while this dialog was open*.
 *
 * WHY A STALE RESPONSE IS NOT RETRIED AUTOMATICALLY. A 409 means someone else changed this workspace.
 * Re-reading the version and resubmitting would silently clobber whatever they did, which is exactly
 * what the CAS exists to prevent. The operator is shown the current name and has to decide — the
 * retry is a deliberate second act, not a recovery.
 *
 * WHY THE PATCH SENDS ONLY WHAT CHANGED. A body that always carried `name` would make every switch
 * flip look like a rename in the audit log, because `writePatchAuditEntries` diffs the row it is
 * handed. One changed field, one audit row.
 *
 * The slug is NOT touched. It is a separate UNIQUE column that does not follow the name, and nothing
 * routes on it (`/w/<uuid>`), so re-deriving it silently would risk a 409 on a collision the operator
 * never asked for. ENG-266 scope item 4.
 */

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { TestClientSwitch } from '@/components/clients/TestClientSwitch'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

interface Props {
  workspaceId: string
  /** The name as the roster rendered it — the starting point, not the CAS baseline. */
  currentName: string
  open: boolean
  onOpenChange: (open: boolean) => void
}

type Loaded = { name: string; version: number; isTest: boolean }

export function EditClientDialog({ workspaceId, currentName, open, onOpenChange }: Props) {
  const router = useRouter()
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [value, setValue] = useState(currentName)
  const [isTest, setIsTest] = useState(false)
  const [saving, setSaving] = useState(false)
  const [stale, setStale] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoadError(null)
    try {
      const res = await fetch(`/api/clients/${workspaceId}`)
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(body?.error ?? `Could not load this client (${res.status})`)
      }
      const body = (await res.json()) as {
        workspace?: { name?: string; version?: number; is_test?: boolean }
      }
      const name = body.workspace?.name
      const version = body.workspace?.version
      // A missing version is not a zero. Without it the CAS cannot be honest, so the dialog refuses
      // to offer a save rather than sending a guess.
      if (typeof name !== 'string' || typeof version !== 'number') {
        throw new Error('This client is missing a name or version — refusing to edit blind.')
      }
      // A missing flag degrades to false, which matches the column's NOT NULL DEFAULT. Unlike the
      // version, a wrong guess here cannot clobber someone else's write: the switch only ships when
      // the operator has moved it, and the diff below is against this same loaded value.
      const loadedIsTest = body.workspace?.is_test === true
      setLoaded({ name, version, isTest: loadedIsTest })
      setValue(name)
      setIsTest(loadedIsTest)
      setStale(false)
    } catch (err) {
      setLoadError((err as Error).message)
      setLoaded(null)
    }
  }, [workspaceId])

  useEffect(() => {
    if (open) void load()
  }, [open, load])

  const trimmed = value.trim()
  const nameChanged = loaded !== null && trimmed !== loaded.name
  const testChanged = loaded !== null && isTest !== loaded.isTest
  const canSave =
    loaded !== null && trimmed.length > 0 && (nameChanged || testChanged) && !saving && !stale

  async function handleSave() {
    if (!loaded || !canSave) return
    setSaving(true)
    try {
      const res = await fetch(`/api/clients/${workspaceId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expected_version: loaded.version,
          ...(nameChanged ? { name: trimmed } : {}),
          ...(testChanged ? { is_test: isTest } : {}),
        }),
      })
      if (res.status === 409) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        if (body?.error === 'stale') {
          setStale(true)
          return
        }
        throw new Error(body?.error ?? 'Conflict')
      }
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(body?.error ?? `Save failed (${res.status})`)
      }
      toast.success(nameChanged ? `Renamed to ${trimmed}.` : 'Client updated.')
      onOpenChange(false)
      // Re-run the server component so the page shows the change. Deliberately not an optimistic
      // local edit: the row changes only once the server confirms, so a failed save cannot look
      // like it worked — the same rule the Archive action follows.
      router.refresh()
    } catch (err) {
      toast.error((err as Error).message || 'Save failed')
    } finally {
      // `finally`, not a call per branch. Closing the dialog does NOT unmount this component — the
      // trigger keeps it mounted with `open={false}` — so a `saving` left true on the success path
      // survives into the next open, where it disables Save AND Cancel. The dialog opens dead.
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Full-screen below `sm`, matching AddClientDialog — a centred card with a switch in it is
          the shape phones handle worst. */}
      <DialogContent className="theme-creator theme-a47 max-sm:inset-0 max-sm:translate-x-0 max-sm:translate-y-0 max-sm:left-0 max-sm:top-0 max-sm:max-w-none max-sm:w-screen max-sm:h-screen max-sm:rounded-none sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Edit client</DialogTitle>
          <DialogDescription>
            The name shows everywhere. The workspace address and its published content are
            unaffected.
          </DialogDescription>
        </DialogHeader>

        {loadError ? (
          <p className="text-sm text-destructive">{loadError}</p>
        ) : (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="edit-client-name">Client name</Label>
              <Input
                id="edit-client-name"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                disabled={loaded === null || saving}
                placeholder={currentName}
                aria-label="Client name"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && canSave) void handleSave()
                }}
              />
            </div>

            <TestClientSwitch
              id="edit-client-is-test"
              checked={isTest}
              onCheckedChange={setIsTest}
              disabled={loaded === null || saving}
            />
          </div>
        )}

        {stale && loaded !== null ? (
          <p className="text-sm text-muted-foreground">
            {/*
              This deliberately does NOT name the current value. `loaded.name` is the name as it was
              when this dialog OPENED — the pre-conflict one — so "it is now called {loaded.name}"
              confidently reported the stale name as the fresh one. The 409 body carries only
              `current_version`, so the honest thing to say is that something changed, not what.
            */}
            Someone else changed this client while you had this open. Reload to see their change
            before saving, so yours does not overwrite it.
          </p>
        ) : null}

        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          {stale ? (
            <Button type="button" onClick={() => void load()}>
              Reload
            </Button>
          ) : (
            <Button type="button" onClick={() => void handleSave()} disabled={!canSave}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : 'Save'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
