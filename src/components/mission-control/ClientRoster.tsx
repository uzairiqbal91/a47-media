'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import {
  UserPlus,
  ArrowRight,
  ShieldAlert,
  ShieldCheck,
  BookOpen,
  CircleDashed,
  CheckCircle2,
  Archive,
  Loader2,
  Pencil,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { OnboardingStatus } from '@/lib/workspace/workspace-types'
import type { RosterWriterConstraintState } from '@/lib/mission-control/roster-writer-constraints'
import {
  MIN_HEALTHY_APPROVERS,
  type RosterComplianceState,
} from '@/lib/mission-control/roster-compliance'
import { Badge } from '@/components/ui/badge'
import { AddClientDialog } from '@/components/clients/AddClientDialog'
import { RenameClientDialog } from '@/components/mission-control/RenameClientDialog'

/**
 * O4 — the Mission Control client roster + entry point.
 *
 * The full client directory (every non-archived client, onboarding OR live), with the "Add Client"
 * action that begins a client's life. A row links to where the client currently lives: an
 * onboarding client → the onboarding flow; a live (onboarded) client → its workspace. This is the
 * one canonical roster now that `/dashboard/clients` is retired into Mission Control (O6).
 *
 * ─── Archive + View archived live HERE, not on the retired index ───
 *
 * O6 retired `/dashboard/clients` to a redirect, which silently orphaned the two controls
 * `ClientsIndexTable` owned: the per-row Archive button and the "View archived" link. The API
 * routes and the archived list (then at `/dashboard/clients/archived`) all still worked — nothing
 * called or linked to them, so archiving became impossible from the UI and the unarchive page was
 * reachable only by typing its URL. Both controls now live here: the "View archived" button below
 * points at `/mission-control/archived` (the archived list's clean home after ENG-125). Retiring a
 * page moves its ACTIONS, not just its list; when this roster gains a row action, check the retired
 * index for a sibling that never made the trip.
 *
 * ─── Why the card is a <div> with a stretched link, not a <Link> ───
 *
 * The Archive button has to sit inside the card, and interactive content nested in an <a> is
 * invalid HTML that crashes hydration in Next 16 (CLAUDE.md / PR #218 — VoiceSelector hit this
 * exact trap with a favourite icon inside a row button). So the card is a plain container, the
 * client name carries a `before:absolute before:inset-0` overlay that makes the whole card
 * clickable, and the action cluster sits at `z-10` above that overlay. Adding another row action?
 * Put it in the same cluster — never inside the link.
 */

export interface RosterClient {
  id: string
  name: string
  onboardingStatus: OnboardingStatus
  amName: string | null
  lastActivity: string | null
  /**
   * U15 · R45 — the writer-constraints state for a LIVE row; `null` for onboarding rows (not
   * applicable — the ask happens at the promotion moment on the onboarding page). This line IS the
   * adoption measurement (KD18): counting `house defaults` on this roster is how anyone knows the
   * confirmation card is still a 0-of-N feature. `unknown` (the read failed) renders nothing —
   * "house defaults" is a claim about the writer, and a failed read licenses no claim.
   */
  writerConstraints: RosterWriterConstraintState | null
  /**
   * ENG-288 — regulated-ness and the live approver count, so a regulated client with nobody able to
   * approve is visible here instead of being discovered at publish. `unknown` renders nothing.
   */
  compliance: RosterComplianceState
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

/**
 * DETERMINISTIC, unlike `formatLastActivity` above: fixed locale AND fixed zone. This component is
 * SSR'd, so a formatter that consults the environment renders one string on the server and another
 * in a viewer's browser (locale, or a date that falls on a different calendar day in their zone) —
 * a hydration mismatch, not a preference. The confirmation date is a record ("confirmed Aug 1"),
 * and a record reads the same everywhere.
 */
function formatConfirmedDate(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  })
}

/**
 * Where a writing-limits nudge points (ENG-421 R26 / KD9).
 *
 * A LIVE client's limits are edited in the Brand Book's Rules chapter, which carries the
 * `#writer-constraints` anchor the old onboarding page did. A client still ONBOARDING has no Brand
 * Book to send them to — the workspace layout would bounce them straight back — so their nudge
 * keeps pointing at the board.
 */
function constraintsHref(client: RosterClient): string {
  return client.onboardingStatus === 'onboarding'
    ? `/mission-control/onboard/${client.id}#writer-constraints`
    : `/w/${client.id}/brand#writer-constraints`
}

function RosterCard({ client }: { client: RosterClient }) {
  const router = useRouter()
  const [archiving, setArchiving] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const onboarding = client.onboardingStatus === 'onboarding'
  const href = onboarding
    ? `/mission-control/onboard/${client.id}`
    : `/w/${client.id}`

  async function handleArchive() {
    if (
      !window.confirm(
        `Archive ${client.name}? They will be hidden from this roster and their workspace will become inaccessible. You can restore them from View archived.`,
      )
    ) {
      return
    }
    setArchiving(true)
    try {
      const res = await fetch(`/api/clients/${client.id}/archive`, {
        method: 'POST',
      })
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(body?.error ?? `Archive failed (${res.status})`)
      }
      toast.success(`${client.name} archived.`)
      // Re-run the server component so the row leaves the roster. Deliberately NOT an
      // optimistic local filter: the row disappears only once the server confirms, so a
      // failed archive can't look like it worked (the Story Studio landing-list lesson).
      router.refresh()
    } catch (err) {
      toast.error((err as Error).message || 'Archive failed')
      setArchiving(false)
    }
    // On success we leave `archiving` true — the row is about to unmount via refresh, and
    // re-enabling the button first would let a double-click fire a second archive.
  }

  return (
    <div className="group relative flex items-center justify-between gap-3 rounded-lg border border-border bg-card p-4 transition-colors hover:border-foreground/30">
      <div className="min-w-0 space-y-1">
        <div className="flex items-center gap-2">
          {/* The stretched-link overlay: makes the whole card clickable without wrapping
              the Archive button in an <a>. */}
          <Link
            href={href}
            className="truncate font-display text-sm font-semibold text-foreground before:absolute before:inset-0 before:rounded-lg before:content-['']"
          >
            {client.name}
          </Link>
          {client.compliance.status === 'regulated' ? (
            client.compliance.approvers < MIN_HEALTHY_APPROVERS ? (
              // The state Daman Markets sat in for 5 days and 19 articles. Named as a consequence
              // ("cannot publish") rather than a config fact ("0 approvers"), because the config fact
              // is what nobody noticed.
              <Badge
                variant="outline"
                className="relative z-10 gap-1 border-destructive/40 bg-destructive/10 text-destructive"
                title={
                  client.compliance.approvers === 0
                    ? `Regulated (${client.compliance.jurisdiction}) with no approver — nothing in this workspace can publish until one is granted.`
                    : `Regulated (${client.compliance.jurisdiction}) with one approver — they cannot approve their own work, so anything they write is unpublishable. Two is the working minimum.`
                }
              >
                <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                {client.compliance.approvers === 0 ? 'Cannot publish' : '1 approver'}
              </Badge>
            ) : (
              <Badge
                variant="outline"
                className="relative z-10 gap-1 border-emerald-200 bg-emerald-50 text-emerald-700"
                title={`Regulated (${client.compliance.jurisdiction}) · ${client.compliance.approvers} approvers`}
              >
                <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                Regulated
              </Badge>
            )
          ) : null}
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
        {/* U15 · R45 — which writing limits this live client's writer runs on. `unknown` renders
            nothing (a failed read is not "house defaults"). `house_defaults` is the ONLY state
            with the confirm nudge — it is the only one where confirming is the fix; a
            `no_promoted_lens` row needs lens onboarding, not this card, so it gets the honest dash
            and no link. The nudge link needs `relative z-10` to sit above the stretched-link
            overlay, per the card docblock — and it goes to the confirmation card itself, anchored,
            on the onboarding page. */}
        {client.writerConstraints?.status === 'confirmed' && (
          <p className="font-sans text-xs text-muted-foreground">
            Constraints confirmed {formatConfirmedDate(client.writerConstraints.confirmedAt)}
          </p>
        )}
        {client.writerConstraints?.status === 'legacy' && (
          <p className="font-sans text-xs text-muted-foreground">
            Earlier constraints confirmed {formatConfirmedDate(client.writerConstraints.confirmedAt)} ·{' '}
            <Link
              href={constraintsHref(client)}
              className="relative z-10 underline underline-offset-2 transition-colors hover:text-foreground"
            >
              review new requirements
            </Link>
          </p>
        )}
        {client.writerConstraints?.status === 'house_defaults' && (
          <p className="font-sans text-xs text-muted-foreground">
            Constraints: house defaults ·{' '}
            <Link
              href={constraintsHref(client)}
              className="relative z-10 underline underline-offset-2 transition-colors hover:text-foreground"
            >
              confirm
            </Link>
          </p>
        )}
        {client.writerConstraints?.status === 'no_promoted_lens' && (
          <p className="font-sans text-xs text-muted-foreground">
            Constraints: — (no promoted lens)
          </p>
        )}
      </div>
      {/* z-10 lifts the action cluster above the stretched-link overlay. */}
      <div className="relative z-10 flex shrink-0 items-center gap-1">
        {/* ENG-421 R26/KD9 — onboarding is done ONCE. A live client's route to their voice, rules
            and look is the Brand Book, not the page they were onboarded on. Live rows only: an
            onboarding row's whole card already goes to the board. Sits in the action cluster per
            the card docblock: never inside the stretched link. */}
        {!onboarding && (
          <Button
            asChild
            variant="ghost"
            size="icon"
            aria-label={`Brand Book for ${client.name}`}
            title="Brand Book"
            className="h-8 w-8 text-muted-foreground hover:text-foreground"
          >
            <Link href={`/w/${client.id}/brand`}>
              <BookOpen className="h-4 w-4" aria-hidden="true" />
            </Link>
          </Button>
        )}
        {/* `stopPropagation` because the card is a stretched-link: the <Link> overlay covers the
            whole card via `before:inset-0`, so without it a click here also navigates. */}
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={(e) => {
            e.preventDefault()
            e.stopPropagation()
            setRenaming(true)
          }}
          disabled={archiving}
          aria-label={`Rename ${client.name}`}
          title="Rename"
          className="relative z-10 h-8 w-8 text-muted-foreground hover:text-foreground"
        >
          <Pencil className="h-4 w-4" aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={handleArchive}
          disabled={archiving}
          aria-label={`Archive ${client.name}`}
          title="Archive"
          className="h-8 w-8 text-muted-foreground hover:text-foreground"
        >
          {archiving ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Archive className="h-4 w-4" aria-hidden="true" />
          )}
        </Button>
        <ArrowRight
          className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
          aria-hidden="true"
        />
        <RenameClientDialog
          workspaceId={client.id}
          currentName={client.name}
          open={renaming}
          onOpenChange={setRenaming}
        />
      </div>
    </div>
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
        <div className="flex items-center gap-2">
          <Button variant="outline" asChild className="gap-2">
            <Link href="/mission-control/archived">
              <Archive className="h-4 w-4" />
              View archived
            </Link>
          </Button>
          <Button onClick={() => setDialogOpen(true)} className="gap-2">
            <UserPlus className="h-4 w-4" />
            Add Client
          </Button>
        </div>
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
