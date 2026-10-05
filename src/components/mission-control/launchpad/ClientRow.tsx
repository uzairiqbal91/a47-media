'use client'

import Link from 'next/link'
import { ShieldAlert } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { ClientActionsMenu } from '@/components/mission-control/launchpad/ClientActionsMenu'
import { MIN_HEALTHY_APPROVERS } from '@/lib/mission-control/roster-compliance'
import { formatRelativeActivity } from '@/components/mission-control/launchpad/ClientTile'
import type { LaunchpadClient } from '@/lib/mission-control/launchpad'

/**
 * One client as a row — used by both the Onboarding and the Test clients folds.
 *
 * Same stretched-link shape as `ClientTile` and for the same reason: the overflow menu sits INSIDE
 * the row, and interactive content nested in an <a> crashes hydration in Next 16. The name is the
 * link, the actions sit in a `relative z-10` cluster above its overlay.
 *
 * Where the row goes differs by fold, and that is the point: an onboarding client opens its
 * onboarding board (its workspace would bounce off the unlock redirect), a live test client opens
 * its workspace. Sending both to the same place would make one of the two rows a dead end.
 */
export function ClientRow({
  client,
  isExternal = false,
  canReview = true,
}: {
  client: LaunchpadClient
  isExternal?: boolean
  canReview?: boolean
}) {
  const isLive = client.onboardingStatus === 'onboarded'
  const href = isLive ? `/w/${client.id}` : `/mission-control/onboard/${client.id}`

  const compliance = client.compliance
  const approverGap =
    compliance.status === 'regulated' && compliance.approvers < MIN_HEALTHY_APPROVERS

  return (
    <li className="relative border-b border-border last:border-b-0">
      <div className="flex items-center gap-4 px-5 py-3 transition-colors hover:bg-muted/40">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <Link
              href={href}
              className="truncate text-sm font-medium text-foreground before:absolute before:inset-0 before:content-[''] hover:text-primary focus-visible:outline-none focus-visible:underline"
            >
              {client.name}
            </Link>
            {isExternal && !canReview && (
              <Badge variant="outline" className="relative z-10 text-muted-foreground">
                View only
              </Badge>
            )}
            {approverGap && (
              <Badge variant="outline" className="relative z-10 gap-1 border-destructive/40 text-destructive">
                <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                {compliance.approvers === 0 ? 'No approvers' : 'Needs approvers'}
              </Badge>
            )}
          </div>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            {client.amName ?? 'No AM'} · {formatRelativeActivity(client.lastActivity)}
          </p>
        </div>

        {/* A live test client has a Brand Book; an onboarding one bounces off the unlock redirect. */}
        {!isExternal && (
          <ClientActionsMenu client={client} showBrandBook={isLive} />
        )}
      </div>
    </li>
  )
}
