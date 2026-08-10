'use client'

/**
 * ENG-266 — the first rename affordance for a client workspace.
 *
 * The server half was always there: both PATCH routes accept `name`, the column is freely mutable,
 * and `client_workspaces_block_client_writes` deliberately does not cover it (the original
 * migration's own verification script asserts a rename must keep working). Nothing had ever called
 * it with a name.
 *
 * WHY IT READS THE VERSION AT OPEN RATHER THAN TAKING IT AS A PROP. `PATCH /api/clients/[id]` is an
 * optimistic CAS on `version`, and every write bumps it via `trg_increment_client_workspace_version`.
 * `RosterClient` does not carry `version`, and threading it through would pin the value to PAGE LOAD
 * — a roster left open for ten minutes would send a version that is stale by construction and 409 on
 * a rename nobody else touched. Reading it when the dialog opens costs one request and makes the CAS
 * mean what it is for: catching a write that landed *while this dialog was open*.
 *
 * WHY A STALE RESPONSE IS NOT RETRIED AUTOMATICALLY. A 409 means someone else changed this workspace.
 * Re-reading the version and resubmitting the same name would silently clobber whatever they did,
 * which is exactly what the CAS exists to prevent. The operator is shown the current name and has to
 * decide — the retry is a deliberate second act, not a recovery.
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

type Loaded = { name: string; version: number }

export function RenameClientDialog({ workspaceId, currentName, open, onOpenChange }: Props) {
  const router = useRouter()
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [value, setValue] = useState(currentName)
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
      const body = (await res.json()) as { workspace?: { name?: string; version?: number } }
      const name = body.workspace?.name
      const version = body.workspace?.version
      // A missing version is not a zero. Without it the CAS cannot be honest, so the dialog refuses
      // to offer a save rather than sending a guess.
      if (typeof name !== 'string' || typeof version !== 'number') {
        throw new Error('This client is missing a name or version — refusing to rename blind.')
      }
      setLoaded({ name, version })
      setValue(name)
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
  const unchanged = loaded !== null && trimmed === loaded.name
  const canSave = loaded !== null && trimmed.length > 0 && !unchanged && !saving && !stale

  async function handleSave() {
    if (!loaded || !canSave) return
    setSaving(true)
    try {
      const res = await fetch(`/api/clients/${workspaceId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expected_version: loaded.version, name: trimmed }),
      })
      if (res.status === 409) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        if (body?.error === 'stale') {
          setStale(true)
          setSaving(false)
          return
        }
        throw new Error(body?.error ?? 'Conflict')
      }
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(body?.error ?? `Rename failed (${res.status})`)
      }
      toast.success(`Renamed to ${trimmed}.`)
      onOpenChange(false)
      // Re-run the server component so the roster shows the new name. Deliberately not an optimistic
      // local edit: the row changes only once the server confirms, so a failed rename cannot look
      // like it worked — the same rule the Archive button on this roster follows.
      router.refresh()
    } catch (err) {
      toast.error((err as Error).message || 'Rename failed')
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Rename client</DialogTitle>
          <DialogDescription>
            Changes the display name everywhere. The workspace address and its published content are
            unaffected.
          </DialogDescription>
        </DialogHeader>

        {loadError ? (
          <p className="text-sm text-destructive">{loadError}</p>
        ) : (
          <Input
            value={value}
            onChange={(e) => setValue(e.target.value)}
            disabled={loaded === null || saving}
            placeholder={currentName}
            aria-label="Client name"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && canSave) void handleSave()
            }}
          />
        )}

        {stale && loaded !== null ? (
          <p className="text-sm text-muted-foreground">
            Someone else changed this client while you had this open. It is now called{' '}
            <span className="font-medium text-foreground">{loaded.name}</span>. Reload to see their
            change before renaming, so yours does not overwrite it.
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
              {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : 'Rename'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
