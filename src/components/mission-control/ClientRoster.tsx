'use client'

import { useState } from 'react'
import Link from 'next/link'
import { UserPlus, ArrowRight, CircleDashed, CheckCircle2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { OnboardingStatus } from '@/lib/workspace/workspace-types'
import { Badge } from '@/components/ui/badge'
import { AddClientDialog } from '@/components/clients/AddClientDialog'

/**
 * O4 — the Mission Control client roster + entry point.
 *
 * The full client directory (every non-archived client, onboarding OR live), with the "Add Client"
 * action that begins a client's life. A row links to where the client currently lives: an
 * onboarding client → the onboarding flow; a live (onboarded) client → its workspace. This is the
 * one canonical roster now that `/dashboard/clients` is retired into Mission Control (O6).
 */

export interface RosterClient {
  id: string
  name: string
  onboardingStatus: OnboardingStatus
  amName: string | null
  lastActivity: string | null
}

function formatLastActivity(iso: string | null): string {
  if (!iso) return '—'
  try {
    return new Date(iso).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    })
  } catch {
    return '—'
  }
}

function RosterCard({ client }: { client: RosterClient }) {
  const onboarding = client.onboardingStatus === 'onboarding'
  const href = onboarding
    ? `/mission-control/onboard/${client.id}`
    : `/w/${client.id}`

  return (
    <Link
      href={href}
      className="group flex items-center justify-between gap-3 rounded-lg border border-border bg-card p-4 transition-colors hover:border-foreground/30"
    >
      <div className="min-w-0 space-y-1">
        <div className="flex items-center gap-2">
          <span className="truncate font-display text-sm font-semibold text-foreground">
            {client.name}
          </span>
          {onboarding ? (
            <Badge
              variant="outline"
              className="gap-1 border-amber-200 bg-amber-50 text-amber-700"
            >
              <CircleDashed className="h-3 w-3" aria-hidden="true" />
              Onboarding
            </Badge>
          ) : (
            <Badge
              variant="outline"
              className="gap-1 border-emerald-200 bg-emerald-50 text-emerald-700"
            >
              <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
              Live
            </Badge>
          )}
        </div>
        <p className="font-sans text-xs text-muted-foreground">
          {client.amName ? `AM: ${client.amName}` : 'No AM assigned'} · Updated{' '}
          {formatLastActivity(client.lastActivity)}
        </p>
      </div>
      <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
    </Link>
  )
}

export function ClientRoster({ roster }: { roster: RosterClient[] }) {
  const [dialogOpen, setDialogOpen] = useState(false)

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="font-display text-base font-semibold text-foreground">Clients</h2>
          <p className="font-sans text-sm text-muted-foreground">
            {roster.length === 0
              ? 'No clients yet — add your first.'
              : `${roster.length} client${roster.length === 1 ? '' : 's'}`}
          </p>
        </div>
        <Button onClick={() => setDialogOpen(true)} className="gap-2">
          <UserPlus className="h-4 w-4" />
          Add Client
        </Button>
      </div>

      {roster.length > 0 && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {roster.map((c) => (
            <RosterCard key={c.id} client={c} />
          ))}
        </div>
      )}

      <AddClientDialog open={dialogOpen} onClose={() => setDialogOpen(false)} />
    </section>
  )
}
