'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { formatDistanceToNowStrict } from 'date-fns'
import {
  UsersRound,
  AlertTriangle,
  Clock,
  Plus,
  Archive,
  Download,
  Loader2,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { ClientListItem, LensStatus } from '@/lib/clients/client-crud'
import { AddClientDialog } from '@/components/clients/AddClientDialog'

interface ClientsIndexTableProps {
  clients: ClientListItem[]
}

/**
 * CRM index table for `/dashboard/clients` (staff-only).
 *
 * Rendering rules:
 *   - One row per client; rows wrap a `<Link>` to the detail page (`/dashboard/clients/[id]`)
 *   - Default sort is "overdue first, then next_refresh_due ASC, nulls last" — this is
 *     done server-side in `listClientWorkspaces`; we just render in the order received.
 *   - Empty array shows a navy hero card with copy explaining the CRM is staff-only.
 *   - A header "Add client" button (and empty-state CTA) opens `AddClientDialog` (U3).
 *
 * Visuals follow DESIGN.md semantic tokens — no raw Tailwind palette colors except for
 * the status-badge scheme intentionally mirroring `LensDetailView.tsx` (emerald/amber/gray).
 */
export function ClientsIndexTable({ clients }: ClientsIndexTableProps) {
  const [isDialogOpen, setIsDialogOpen] = useState(false)

  if (clients.length === 0) {
    return (
      <>
        <ClientsEmptyState onAddClient={() => setIsDialogOpen(true)} />
        <AddClientDialog
          open={isDialogOpen}
          onClose={() => setIsDialogOpen(false)}
        />
      </>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-end gap-3">
        <Link
          href="/dashboard/clients/archived"
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
        >
          <Archive className="w-4 h-4" />
          View archived
        </Link>
        <Button
          onClick={() => setIsDialogOpen(true)}
          className="gap-2"
          data-testid="add-client-header-button"
        >
          <Plus className="w-4 h-4" />
          Add client
        </Button>
      </div>
      <div className="rounded-lg border border-border bg-card shadow-[0px_15px_30px_0px_rgba(0,0,0,0.07)] overflow-hidden">
        {/* Desktop / tablet table */}
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/50">
              <tr className="text-left">
                <th
                  scope="col"
                  className="px-6 py-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground"
                >
                  Client
                </th>
                <th
                  scope="col"
                  className="px-6 py-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground"
                >
                  AM
                </th>
                <th
                  scope="col"
                  className="px-6 py-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground"
                >
                  Lens
                </th>
                <th
                  scope="col"
                  className="px-6 py-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground"
                >
                  Refresh due
                </th>
                <th
                  scope="col"
                  className="px-6 py-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground"
                >
                  Last edited
                </th>
                <th
                  scope="col"
                  className="px-6 py-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground text-right"
                >
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {clients.map(client => (
                <ClientRow key={client.id} client={client} />
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <AddClientDialog
        open={isDialogOpen}
        onClose={() => setIsDialogOpen(false)}
      />
    </div>
  )
}

// ────────────────────────────────────────────────────────────
// Row
// ────────────────────────────────────────────────────────────

function ClientRow({ client }: { client: ClientListItem }) {
  const router = useRouter()
  const href = `/dashboard/clients/${client.id}`
  const [isArchiving, setIsArchiving] = useState(false)

  async function handleArchive() {
    if (
      typeof window !== 'undefined' &&
      !window.confirm(
        `Archive ${client.name}? They will be hidden from this list and their workspace will become inaccessible. You can restore them from the Archived clients page.`
      )
    ) {
      return
    }
    setIsArchiving(true)
    try {
      const res = await fetch(`/api/clients/${client.id}/archive`, {
        method: 'POST',
      })
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(body?.error ?? `Archive failed (${res.status})`)
      }
      toast.success(`${client.name} archived.`)
      router.refresh()
    } catch (err) {
      const msg = (err as Error).message || 'Archive failed'
      toast.error(msg)
      setIsArchiving(false)
    }
  }

  return (
    <tr className="group hover:bg-muted/30 transition-colors">
      <td className="px-6 py-4 whitespace-nowrap">
        <Link
          href={href}
          className="font-display font-bold text-foreground hover:text-primary transition-colors"
        >
          {client.name}
        </Link>
        <p className="text-xs text-muted-foreground mt-0.5">{client.slug}</p>
      </td>
      <td className="px-6 py-4 whitespace-nowrap text-sm text-foreground">
        {client.am_name ?? <span className="text-muted-foreground">—</span>}
      </td>
      <td className="px-6 py-4 whitespace-nowrap">
        <LensStatusBadge status={client.lens_status} />
      </td>
      <td className="px-6 py-4 whitespace-nowrap">
        <RefreshDueCell dueDate={client.next_refresh_due} />
      </td>
      <td className="px-6 py-4 whitespace-nowrap text-sm text-muted-foreground">
        <LastEditedCell
          name={client.last_edited_by_name}
          editedAt={client.last_edited_at}
        />
      </td>
      <td className="px-6 py-4 whitespace-nowrap text-right">
        <div className="inline-flex items-center gap-1">
          {client.lens_status === 'definitive' && (
            <Button
              size="sm"
              variant="ghost"
              asChild
              aria-label={`Download Definitive master lens for ${client.name}`}
              className="gap-1.5 text-muted-foreground hover:text-primary"
            >
              <a
                href={`/api/clients/${client.id}/master-lens.md`}
                // `download` hints the browser to save rather than navigate.
                // The server also sends Content-Disposition: attachment, so
                // the download fires either way; the attribute also makes the
                // suggested filename predictable when the server header is
                // stripped by some browsers (rare, but defensive).
                download
              >
                <Download className="h-3.5 w-3.5" />
                Download
              </a>
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            onClick={handleArchive}
            disabled={isArchiving}
            aria-label={`Archive ${client.name}`}
            className="gap-1.5 text-muted-foreground hover:text-destructive"
          >
            {isArchiving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Archive className="h-3.5 w-3.5" />
            )}
            Archive
          </Button>
        </div>
      </td>
    </tr>
  )
}

// ────────────────────────────────────────────────────────────
// Lens status badge
// ────────────────────────────────────────────────────────────

const LENS_STATUS_CONFIG: Record<LensStatus, { label: string; className: string }> = {
  definitive: {
    label: 'Definitive',
    className: 'bg-emerald-500/20 text-emerald-700 border-emerald-500/30',
  },
  draft: {
    label: 'Draft',
    className: 'bg-amber-500/20 text-amber-700 border-amber-500/30',
  },
  none: {
    label: 'No lens',
    className: 'bg-gray-500/20 text-gray-700 border-gray-500/30',
  },
}

export function LensStatusBadge({ status }: { status: LensStatus }) {
  const { label, className } = LENS_STATUS_CONFIG[status]
  return (
    <Badge
      data-testid={`lens-status-${status}`}
      className={cn('font-semibold', className)}
    >
      {label}
    </Badge>
  )
}

// ────────────────────────────────────────────────────────────
// Refresh due cell
// ────────────────────────────────────────────────────────────

/**
 * Buckets:
 *   - past today     → "Overdue" red badge
 *   - within 14 days → "Due Soon" amber badge
 *   - >14 days       → date only, no badge
 *   - null           → em dash
 *
 * `today` is read from a fresh `Date` so the cell reflects current time at render. For
 * tests, the suite uses `vi.setSystemTime` to pin it.
 */
export function RefreshDueCell({ dueDate }: { dueDate: string | null }) {
  if (dueDate === null) {
    return <span className="text-muted-foreground">—</span>
  }

  const today = new Date().toISOString().slice(0, 10)
  const isOverdue = dueDate < today

  // Days-until calc: parse both as ISO dates and diff in ms, floor to days.
  // Plain string-comparison handles the "is overdue" branch; this only runs for future dates.
  let isDueSoon = false
  if (!isOverdue) {
    const todayMs = Date.parse(today)
    const dueMs = Date.parse(dueDate)
    if (!Number.isNaN(todayMs) && !Number.isNaN(dueMs)) {
      const daysAway = Math.round((dueMs - todayMs) / (1000 * 60 * 60 * 24))
      isDueSoon = daysAway <= 14
    }
  }

  return (
    <div className="flex items-center gap-2">
      <span className="text-sm text-foreground">{formatDueDate(dueDate)}</span>
      {isOverdue && (
        <Badge
          data-testid="refresh-overdue"
          className="bg-red-500/20 text-red-700 border-red-500/30 font-semibold gap-1"
        >
          <AlertTriangle className="w-3 h-3" />
          Overdue
        </Badge>
      )}
      {!isOverdue && isDueSoon && (
        <Badge
          data-testid="refresh-due-soon"
          className="bg-amber-500/20 text-amber-700 border-amber-500/30 font-semibold gap-1"
        >
          <Clock className="w-3 h-3" />
          Due Soon
        </Badge>
      )}
    </div>
  )
}

/** "May 14, 2026" — stable, locale-neutral US English (matches the rest of the dashboard). */
function formatDueDate(iso: string): string {
  // ISO date input is "YYYY-MM-DD" — parse without time-zone shift by adding noon UTC.
  const date = new Date(`${iso}T12:00:00Z`)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

// ────────────────────────────────────────────────────────────
// Last edited cell
// ────────────────────────────────────────────────────────────

function LastEditedCell({
  name,
  editedAt,
}: {
  name: string | null
  editedAt: string
}) {
  const relative = formatRelative(editedAt)
  return (
    <span>
      {name ? (
        <>
          by <span className="text-foreground font-medium">{name}</span>
          {relative ? <> · {relative}</> : null}
        </>
      ) : (
        relative ?? '—'
      )}
    </span>
  )
}

function formatRelative(iso: string): string | null {
  const ms = Date.parse(iso)
  if (Number.isNaN(ms)) return null
  return `${formatDistanceToNowStrict(new Date(ms))} ago`
}

// ────────────────────────────────────────────────────────────
// Empty state
// ────────────────────────────────────────────────────────────

function ClientsEmptyState({ onAddClient }: { onAddClient: () => void }) {
  return (
    <div className="bg-secondary rounded-xl border border-white/5 shadow-xl p-6 lg:p-10 relative overflow-hidden">
      <UsersRound className="absolute -right-8 -bottom-8 h-48 w-48 text-white opacity-5" />
      <div className="flex items-start gap-6 relative z-10">
        <div className="bg-white/10 rounded-2xl border border-white/10 p-5 flex-shrink-0">
          <UsersRound className="h-10 w-10 text-primary" />
        </div>
        <div className="flex-1 min-w-0">
          <h2 className="text-white font-display text-2xl font-bold mb-2">
            No clients yet
          </h2>
          <p className="text-[#DDE0E3] text-sm leading-relaxed max-w-2xl mb-4">
            Internal-only CRM for the House Lens onboarding pipeline. Each client
            row tracks Sample Lens → Interview → Q&amp;A → Master Lens progress,
            plus AM ownership and refresh cadence.
          </p>
          <Button
            onClick={onAddClient}
            className="gap-2"
            data-testid="add-client-empty-state-button"
          >
            <Plus className="w-4 h-4" />
            Add your first client
          </Button>
        </div>
      </div>
    </div>
  )
}
