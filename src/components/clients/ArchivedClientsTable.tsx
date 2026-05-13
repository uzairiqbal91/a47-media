'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Loader2, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { LensStatusBadge } from './ClientsIndexTable'
import type { ArchivedClientListItem } from '@/lib/clients/archive-workspace'

/**
 * Archived clients list view for `/dashboard/clients/archived`.
 *
 * Each row has an Unarchive button that POSTs to /api/clients/[id]/unarchive
 * and then refreshes the Server Component so the restored client disappears
 * from this list (it'll reappear in the main /dashboard/clients table).
 */
export function ArchivedClientsTable({
  clients,
}: {
  clients: ArchivedClientListItem[]
}) {
  if (clients.length === 0) {
    return (
      <div className="rounded-lg border border-border bg-card p-12 text-center">
        <p className="text-sm text-muted-foreground">
          No archived clients. Archived clients show up here so you can restore
          them.
        </p>
      </div>
    )
  }

  return (
    <div className="rounded-lg border border-border bg-card shadow-[0px_15px_30px_0px_rgba(0,0,0,0.07)] overflow-hidden">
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
                Archived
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
            {clients.map(c => (
              <ArchivedRow key={c.id} client={c} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function ArchivedRow({ client }: { client: ArchivedClientListItem }) {
  const router = useRouter()
  const [isUnarchiving, setIsUnarchiving] = useState(false)

  async function handleUnarchive() {
    if (
      typeof window !== 'undefined' &&
      !window.confirm(
        `Restore ${client.name}? They will reappear in the active clients list and their workspace will become accessible again.`
      )
    ) {
      return
    }
    setIsUnarchiving(true)
    try {
      const res = await fetch(
        `/api/clients/${client.id}/unarchive`,
        { method: 'POST' }
      )
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(body?.error ?? `Unarchive failed (${res.status})`)
      }
      toast.success(`${client.name} restored.`)
      router.refresh()
    } catch (err) {
      const msg = (err as Error).message || 'Unarchive failed'
      toast.error(msg)
      setIsUnarchiving(false)
    }
  }

  return (
    <tr className="group hover:bg-muted/30 transition-colors">
      <td className="px-6 py-4 whitespace-nowrap">
        <p className="font-display font-bold text-foreground">{client.name}</p>
        <p className="text-xs text-muted-foreground mt-0.5">{client.slug}</p>
      </td>
      <td className="px-6 py-4 whitespace-nowrap text-sm text-foreground">
        {client.am_name ?? <span className="text-muted-foreground">—</span>}
      </td>
      <td className="px-6 py-4 whitespace-nowrap">
        <LensStatusBadge status={client.lens_status} />
      </td>
      <td className="px-6 py-4 whitespace-nowrap text-sm text-muted-foreground">
        {formatArchivedAt(client.archived_at)}
      </td>
      <td className="px-6 py-4 whitespace-nowrap text-right">
        <Button
          size="sm"
          variant="outline"
          onClick={handleUnarchive}
          disabled={isUnarchiving}
          className="gap-1.5"
        >
          {isUnarchiving ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <RotateCcw className="h-3.5 w-3.5" />
          )}
          Unarchive
        </Button>
      </td>
    </tr>
  )
}

function formatArchivedAt(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}
