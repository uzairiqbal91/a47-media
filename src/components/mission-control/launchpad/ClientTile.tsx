'use client'

import Link from 'next/link'
import { ShieldAlert } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { initials } from '@/lib/format/initials'
import { ClientActionsMenu } from '@/components/mission-control/launchpad/ClientActionsMenu'
import { MIN_HEALTHY_APPROVERS } from '@/lib/mission-control/roster-compliance'
import type { LaunchpadClient } from '@/lib/mission-control/launchpad'

/**
 * One live client, as a tile you tap to enter their workspace.
 *
 * ─── Why this is a <div> with a stretched link, not a <Link> ───
 *
 * The overflow menu has to sit inside the tile, and interactive content nested in an <a> is invalid
 * HTML that crashes hydration in Next 16 (CLAUDE.md / PR #218 — VoiceSelector hit this exact trap).
 * So the tile is a plain container, the client name carries a `before:absolute before:inset-0`
 * overlay that makes the whole tile clickable, and the menu sits at `z-10` above that overlay.
 * Adding another tile action? Put it in the same cluster — never inside the link.
 *
 * Keeping the name a real `<Link>` rather than an onClick also keeps long-press "open in new tab"
 * working on a phone, which is how an AM opens two clients at once.
 *
 * ─── Why there is no "needs review" badge here, but there IS an approver one ───
 *
 * No review badge, deliberately: the tiles stay clean and the Needs you fold header carries that
 * signal. A badge on every tile turns the grid back into a scoreboard, and rust on ten tiles is
 * rust nowhere: if two things on a screen are rust, one of them is wrong.
 *
 * The regulated-with-too-few-approvers badge is the one exception, added back after review (Andre,
 * 2026-08-28). It is not a status, it is a client that CANNOT PUBLISH and does not know it —
 * discovered at publish time once already (ENG-288), which is what that warning exists to prevent.
 * It stays rare by construction: only a regulated client below MIN_HEALTHY_APPROVERS shows it, and
 * live clients are the only ones that can publish at all, so the fold rows and this tile now agree.
 */

const AVATAR_TONES = [
  'bg-secondary text-secondary-foreground',
  'bg-editorial-teal text-white',
  'bg-editorial-ink text-white',
  'bg-muted text-foreground',
]

/**
 * "Active 2h ago".
 *
 * Computed inline rather than in a mount effect, and deliberately COARSE — "just now" under an hour,
 * then hours, days, months, years. Buckets that wide mean the server render and the hydrating client
 * almost always agree: a mismatch needs the page to cross a bucket boundary in the seconds between
 * the two, so the exposure is roughly one render in a thousand rather than every render, which is
 * what a minute-level label would give. React recovers from a text mismatch by re-rendering that
 * subtree, so the worst case is a corrected label, not a broken page.
 *
 * It is also locale- and timezone-INDEPENDENT, unlike the `toLocaleDateString` the old roster used —
 * that one differed between server and browser for every viewer outside the server's locale, not
 * just at a boundary.
 */
export function formatRelativeActivity(iso: string | null, now: Date = new Date()): string {
  if (!iso) return 'No activity yet'
  const then = new Date(iso)
  if (Number.isNaN(then.getTime())) return 'No activity yet'

  // Negative hours mean a timestamp in the future — clock skew between the database and the
  // renderer. It reads as "just now" rather than "Active -1h ago", and falls out of the same
  // comparison as the under-an-hour case rather than needing its own.
  const hours = Math.floor((now.getTime() - then.getTime()) / 3_600_000)
  if (hours < 1) return 'Active just now'
  if (hours < 24) return `Active ${hours}h ago`

  const days = Math.floor(hours / 24)
  if (days < 30) return `Active ${days}d ago`
  const months = Math.floor(days / 30)
  if (months < 12) return `Active ${months}mo ago`
  return `Active ${Math.floor(months / 12)}y ago`
}

/**
 * The four-segment production bar.
 *
 * Segments are proportional, so the bar reads as "what shape is this client's output" at a glance.
 * A client with nothing produced renders the empty track rather than a zero-width mystery.
 *
 * The counts are also carried as visually hidden text: §12 forbids signalling by colour alone, and
 * four coloured slivers are exactly that for anyone who cannot distinguish them.
 */
export function ProductionBar({
  counts,
  produced,
  label,
}: {
  counts: LaunchpadClient['counts']
  produced: number
  label: string
}) {
  // The status palette, NOT rust. Rust is reserved for the one "needs you" signal
  // on this page (§1.2 — if two things on a screen are rust, one of them is wrong), and a rust
  // segment on every tile would put it on all of them. Amber for awaiting-review and teal for
  // approved are the colours this roster already used before the rebuild; only published moves, off
  // rust and onto ink.
  const segments = [
    { key: 'draft', value: counts.draft, className: 'bg-muted-foreground/40', name: 'draft' },
    { key: 'review', value: counts.awaitingReview, className: 'bg-amber-500', name: 'awaiting review' },
    { key: 'approved', value: counts.approved, className: 'bg-editorial-teal', name: 'approved' },
    { key: 'published', value: counts.published, className: 'bg-editorial-ink', name: 'published' },
  ]

  return (
    <div>
      <div
        className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted"
        aria-hidden="true"
      >
        {produced > 0 &&
          segments.map((segment) =>
            segment.value > 0 ? (
              <div
                key={segment.key}
                className={segment.className}
                style={{ width: `${(segment.value / produced) * 100}%` }}
              />
            ) : null,
          )}
      </div>
      <span className="sr-only">
        {label}: {segments.map((s) => `${s.value} ${s.name}`).join(', ')}
      </span>
    </div>
  )
}

export function ClientTile({
  client,
  toneIndex = 0,
  isExternal = false,
  canReview = true,
  isOwnClient = false,
}: {
  client: LaunchpadClient
  toneIndex?: number
  isExternal?: boolean
  canReview?: boolean
  /** ENG-954: a small mark on the client mapped to this login, only when company clients are also listed. */
  isOwnClient?: boolean
}) {
  // A regulated client below the approver minimum cannot publish. `unknown` renders nothing — a
  // failed compliance read licenses no claim in either direction.
  const approverGap =
    client.compliance.status === 'regulated' &&
    client.compliance.approvers < MIN_HEALTHY_APPROVERS

  return (
    <div
      className={cn(
        'group relative flex flex-col gap-4 rounded-lg border border-border bg-card p-5',
        'transition-colors duration-300 hover:border-editorial-ink/40',
        'focus-within:border-editorial-ink/40',
      )}
    >
      <div className="flex items-start gap-3">
        <div
          className={cn(
            'flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-xs font-bold',
            AVATAR_TONES[toneIndex % AVATAR_TONES.length],
          )}
          aria-hidden="true"
        >
          {initials(client.name)}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-start gap-1.5">
            <Link
              href={isExternal ? `/w/${client.id}/library` : `/w/${client.id}`}
              className={cn(
                'font-display text-base font-semibold leading-tight text-foreground',
                'before:absolute before:inset-0 before:content-[""]',
                'hover:text-primary focus-visible:outline-none focus-visible:underline',
              )}
            >
              <span className="line-clamp-2">{client.name}</span>
            </Link>
            {isOwnClient && (
              <span
                className="relative z-10 mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-editorial-ink"
                title="Your client"
              >
                <span className="sr-only">Your client</span>
              </span>
            )}
          </div>
          {isExternal && !canReview && (
            <Badge variant="outline" className="relative z-10 mt-1 text-muted-foreground">
              View only
            </Badge>
          )}
          {approverGap && (
            /* `relative z-10` so it sits above the stretched-link overlay rather than under it. */
            <Badge
              variant="outline"
              className="relative z-10 mt-1 gap-1 border-destructive/40 text-destructive"
            >
              <ShieldAlert className="h-3 w-3" aria-hidden="true" />
              {client.compliance.status === 'regulated' && client.compliance.approvers === 0
                ? 'No approvers'
                : 'Needs approvers'}
            </Badge>
          )}
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            {client.amName ?? 'No AM'} · {formatRelativeActivity(client.lastActivity)}
          </p>
        </div>

        {/* Always visible below `lg`: a control that only appears on hover does not exist on a
            touch screen. Quiet until hover or keyboard focus from `lg`, where a pointer exists. */}
        {!isExternal && (
        <ClientActionsMenu
          client={client}
          showBrandBook
          className="opacity-100 transition-opacity lg:opacity-0 lg:group-hover:opacity-100 lg:group-focus-within:opacity-100"
        />
        )}
      </div>

      <div className="mt-auto">
        <div className="flex items-baseline gap-1.5">
          <span className="font-display text-2xl font-bold tabular-nums text-foreground">
            {client.produced}
          </span>
          <span className="text-xs text-muted-foreground">produced</span>
        </div>
        <div className="mt-2">
          <ProductionBar
            counts={client.counts}
            produced={client.produced}
            label={`${client.name} production`}
          />
        </div>
      </div>
    </div>
  )
}
