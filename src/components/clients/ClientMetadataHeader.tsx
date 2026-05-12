'use client'

import { useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { formatDistanceToNowStrict } from 'date-fns'
import {
  Pencil,
  ExternalLink,
  AlertTriangle,
  Clock,
  X,
  Loader2,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import type { WorkspaceRow } from '@/lib/workspace/workspace-types'

/**
 * Header strip for the per-client detail page (U9).
 *
 * Two modes:
 *   - **Display** (default): workspace name (h1), AM / editorial owner /
 *     primary beats / interview date / next-refresh-due chips, last-edited
 *     line, "Open agent workspace" link, "Edit metadata" toggle.
 *   - **Edit** (after clicking Edit): inline form with AM <select>,
 *     editorial owner text input, comma-separated primary-beats input, and
 *     `next_refresh_due` date input. Save PATCHes `/api/clients/[id]` with
 *     `expected_version` — on 409 we toast a stale-write warning with a
 *     Reload action; on 200 we `router.refresh()` to re-fetch SSR data.
 *
 * Visual idiom: shares the refresh-due bucket colours (red/amber) with U8's
 * `RefreshDueCell` so the index and detail pages feel like the same UI.
 */

export interface ClientMetadataHeaderProps {
  workspace: WorkspaceRow
  amName: string | null
  lastEditedByName: string | null
  staffPublishers: Array<{ id: string; name: string }>
}

interface FormState {
  am_user_id: string | null
  editorial_owner_name: string
  primary_beats: string // comma-separated for v1 — server splits and trims
  next_refresh_due: string // 'YYYY-MM-DD' or ''
}

function formStateFromWorkspace(w: WorkspaceRow): FormState {
  return {
    am_user_id: w.am_user_id,
    editorial_owner_name: w.editorial_owner_name ?? '',
    primary_beats: (w.primary_beats ?? []).join(', '),
    next_refresh_due: w.next_refresh_due ?? '',
  }
}

export function ClientMetadataHeader({
  workspace,
  amName,
  lastEditedByName,
  staffPublishers,
}: ClientMetadataHeaderProps) {
  const router = useRouter()
  const [isEditing, setIsEditing] = useState(false)
  const [form, setForm] = useState<FormState>(() =>
    formStateFromWorkspace(workspace)
  )
  const [isPending, startTransition] = useTransition()

  function startEditing() {
    setForm(formStateFromWorkspace(workspace))
    setIsEditing(true)
  }

  function cancelEditing() {
    setForm(formStateFromWorkspace(workspace))
    setIsEditing(false)
  }

  function save() {
    startTransition(async () => {
      // Build the PATCH body — only send fields that actually changed so
      // we don't bump the audit log for noise. v1: send everything; the
      // server is idempotent on identical values.
      const trimmedBeats = form.primary_beats
        .split(',')
        .map(b => b.trim())
        .filter(Boolean)

      const body = {
        expected_version: workspace.version,
        am_user_id: form.am_user_id,
        editorial_owner_name: form.editorial_owner_name.trim() || null,
        primary_beats: trimmedBeats,
        next_refresh_due: form.next_refresh_due || null,
      }

      let res: Response
      try {
        res = await fetch(`/api/clients/${workspace.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
      } catch (e) {
        toast.error('Network error while saving. Please try again.')
        return
      }

      if (res.status === 200) {
        toast.success('Client metadata updated.')
        setIsEditing(false)
        router.refresh()
        return
      }

      if (res.status === 409) {
        toast.error(
          'Another staff member has updated this client. Reload to see latest.',
          {
            action: {
              label: 'Reload',
              onClick: () => router.refresh(),
            },
          }
        )
        return
      }

      // Other failure modes — surface the server message if available.
      const payload = (await res.json().catch(() => null)) as {
        error?: string
      } | null
      toast.error(payload?.error ?? `Save failed (HTTP ${res.status})`)
    })
  }

  return (
    <header
      id="metadata-header"
      className="bg-card rounded-2xl border border-border p-6 shadow-sm"
    >
      <div className="flex items-start justify-between gap-4 mb-4">
        <div className="min-w-0">
          <h1 className="text-3xl font-display font-bold text-foreground mb-1 truncate">
            {workspace.name}
          </h1>
          <p className="text-xs text-muted-foreground font-mono">
            {workspace.slug}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          <Button asChild variant="outline" size="sm">
            <Link href={`/w/${workspace.id}`} target="_blank" rel="noopener">
              <ExternalLink className="w-4 h-4" />
              Open agent workspace
            </Link>
          </Button>
          {!isEditing && (
            <Button
              variant="outline"
              size="sm"
              onClick={startEditing}
              aria-label="Edit metadata"
            >
              <Pencil className="w-4 h-4" />
              Edit metadata
            </Button>
          )}
        </div>
      </div>

      {!isEditing ? (
        <DisplayChips
          workspace={workspace}
          amName={amName}
          lastEditedByName={lastEditedByName}
        />
      ) : (
        <EditForm
          form={form}
          onChange={setForm}
          onSave={save}
          onCancel={cancelEditing}
          isPending={isPending}
          staffPublishers={staffPublishers}
        />
      )}
    </header>
  )
}

// ────────────────────────────────────────────────────────────
// Display chips
// ────────────────────────────────────────────────────────────

function DisplayChips({
  workspace,
  amName,
  lastEditedByName,
}: {
  workspace: WorkspaceRow
  amName: string | null
  lastEditedByName: string | null
}) {
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2 text-sm">
        <Chip label="AM" value={amName ?? 'Unassigned'} />
        <Chip
          label="Editorial owner"
          value={workspace.editorial_owner_name ?? '—'}
        />
        <Chip
          label="Interview"
          value={
            workspace.interview_date
              ? formatDate(workspace.interview_date)
              : 'Not scheduled'
          }
        />
        <RefreshDueChip dueDate={workspace.next_refresh_due} />
      </div>
      {workspace.primary_beats && workspace.primary_beats.length > 0 && (
        <div className="flex flex-wrap gap-1.5 items-center">
          <span className="text-xs uppercase tracking-wider text-muted-foreground font-semibold mr-1">
            Beats:
          </span>
          {workspace.primary_beats.map(beat => (
            <Badge
              key={beat}
              variant="outline"
              className="font-sans border-border"
            >
              {beat}
            </Badge>
          ))}
        </div>
      )}
      {(workspace.updated_by || workspace.updated_at) && (
        <p className="text-xs text-muted-foreground">
          Last edited
          {lastEditedByName ? (
            <>
              {' '}by{' '}
              <span className="text-foreground font-medium">
                {lastEditedByName}
              </span>
            </>
          ) : null}
          {workspace.updated_at ? ` · ${formatRelative(workspace.updated_at)}` : null}
        </p>
      )}
    </div>
  )
}

function Chip({ label, value }: { label: string; value: string }) {
  return (
    <div className="inline-flex items-baseline gap-1.5 rounded-full bg-muted px-3 py-1">
      <span className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">
        {label}
      </span>
      <span className="text-sm text-foreground">{value}</span>
    </div>
  )
}

/**
 * Same bucket logic as U8's `RefreshDueCell` — overdue (red), within 14 days
 * (amber), otherwise plain text. Null prints "—" with the Refresh due label.
 */
function RefreshDueChip({ dueDate }: { dueDate: string | null }) {
  if (dueDate === null) {
    return <Chip label="Refresh due" value="—" />
  }

  const today = new Date().toISOString().slice(0, 10)
  const isOverdue = dueDate < today

  let isDueSoon = false
  if (!isOverdue) {
    const todayMs = Date.parse(today)
    const dueMs = Date.parse(dueDate)
    if (!Number.isNaN(todayMs) && !Number.isNaN(dueMs)) {
      const days = Math.round((dueMs - todayMs) / (1000 * 60 * 60 * 24))
      isDueSoon = days <= 14
    }
  }

  const formatted = formatDate(dueDate)

  if (isOverdue) {
    return (
      <div
        data-testid="metadata-refresh-overdue"
        className={cn(
          'inline-flex items-center gap-1.5 rounded-full px-3 py-1',
          'bg-red-500/20 border border-red-500/30'
        )}
      >
        <AlertTriangle className="w-3 h-3 text-red-700" />
        <span className="text-[10px] uppercase tracking-wider text-red-700 font-semibold">
          Refresh due
        </span>
        <span className="text-sm text-red-700 font-medium">{formatted}</span>
      </div>
    )
  }
  if (isDueSoon) {
    return (
      <div
        data-testid="metadata-refresh-due-soon"
        className={cn(
          'inline-flex items-center gap-1.5 rounded-full px-3 py-1',
          'bg-amber-500/20 border border-amber-500/30'
        )}
      >
        <Clock className="w-3 h-3 text-amber-700" />
        <span className="text-[10px] uppercase tracking-wider text-amber-700 font-semibold">
          Refresh due
        </span>
        <span className="text-sm text-amber-700 font-medium">{formatted}</span>
      </div>
    )
  }
  return <Chip label="Refresh due" value={formatted} />
}

function formatDate(iso: string): string {
  // Date inputs are 'YYYY-MM-DD' or ISO timestamps. Add T12:00:00Z when bare
  // to dodge timezone shifts.
  const value = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T12:00:00Z` : iso
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

function formatRelative(iso: string): string {
  const ms = Date.parse(iso)
  if (Number.isNaN(ms)) return iso
  return `${formatDistanceToNowStrict(new Date(ms))} ago`
}

// ────────────────────────────────────────────────────────────
// Edit form
// ────────────────────────────────────────────────────────────

function EditForm({
  form,
  onChange,
  onSave,
  onCancel,
  isPending,
  staffPublishers,
}: {
  form: FormState
  onChange: (next: FormState) => void
  onSave: () => void
  onCancel: () => void
  isPending: boolean
  staffPublishers: Array<{ id: string; name: string }>
}) {
  return (
    <form
      onSubmit={e => {
        e.preventDefault()
        onSave()
      }}
      className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-2"
    >
      <label className="flex flex-col gap-1.5 text-sm">
        <span className="text-xs uppercase tracking-wider text-muted-foreground font-semibold">
          Account manager
        </span>
        <select
          aria-label="Account manager"
          value={form.am_user_id ?? ''}
          onChange={e =>
            onChange({
              ...form,
              am_user_id: e.target.value === '' ? null : e.target.value,
            })
          }
          className="h-9 rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm focus:outline-none focus:ring-1 focus:ring-ring"
        >
          <option value="">Unassigned</option>
          {staffPublishers.map(p => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>

      <label className="flex flex-col gap-1.5 text-sm">
        <span className="text-xs uppercase tracking-wider text-muted-foreground font-semibold">
          Editorial owner
        </span>
        <input
          type="text"
          aria-label="Editorial owner"
          value={form.editorial_owner_name}
          onChange={e =>
            onChange({ ...form, editorial_owner_name: e.target.value })
          }
          placeholder="e.g. Sam Park"
          className="h-9 rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm focus:outline-none focus:ring-1 focus:ring-ring"
        />
      </label>

      <label className="flex flex-col gap-1.5 text-sm md:col-span-2">
        <span className="text-xs uppercase tracking-wider text-muted-foreground font-semibold">
          Primary beats
        </span>
        <input
          type="text"
          aria-label="Primary beats"
          value={form.primary_beats}
          onChange={e =>
            onChange({ ...form, primary_beats: e.target.value })
          }
          placeholder="comma-separated (e.g. AI, climate, biotech)"
          className="h-9 rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm focus:outline-none focus:ring-1 focus:ring-ring"
        />
      </label>

      <label className="flex flex-col gap-1.5 text-sm">
        <span className="text-xs uppercase tracking-wider text-muted-foreground font-semibold">
          Next refresh due
        </span>
        <input
          type="date"
          aria-label="Next refresh due"
          value={form.next_refresh_due}
          onChange={e =>
            onChange({ ...form, next_refresh_due: e.target.value })
          }
          className="h-9 rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm focus:outline-none focus:ring-1 focus:ring-ring"
        />
      </label>

      <div className="md:col-span-2 flex items-center justify-end gap-2 pt-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onCancel}
          disabled={isPending}
        >
          <X className="w-4 h-4" />
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={isPending}>
          {isPending ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              Saving
            </>
          ) : (
            'Save'
          )}
        </Button>
      </div>
    </form>
  )
}
