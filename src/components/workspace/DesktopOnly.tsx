'use client'

import type { ReactNode } from 'react'
import { useViewport } from '@/hooks/useIsPhoneViewport'
import { DesktopHandoffScreen } from '@/components/dashboard/DesktopHandoffScreen'

/**
 * A surface that needs a wide screen, and an honest wall when it does not have one (ENG-439 U13,
 * R20).
 *
 * The product owner chose visible-but-marked over hiding these routes: a page a colleague mentioned
 * that simply is not there reads as broken, where a page that explains itself reads as considered.
 * The workspace's overflow control already labels each of these "Desktop" BEFORE it is tapped; this
 * is what the tap lands on.
 *
 * ─── What this does and does not save ───
 *
 * It gates the CLIENT MOUNT, not the server render. Two of the five surfaces are Server Components
 * that fetch before they render, and `children` reaches this component as an already-evaluated
 * element tree — so a phone still pays for that query, and only avoids mounting the wide-screen
 * component and pulling its chunk. Avoiding the query too would need a viewport signal on the
 * server, which does not exist. Naming the limit here so nobody later reads this as a data-cost fix.
 *
 * The gate waits for `isResolved` rather than `isPhone` alone: `isPhone` reads false for the first
 * client render, which is long enough to mount the very component this exists to keep off a phone.
 */
export function DesktopOnly({
  title,
  body,
  resumeHref,
  children,
}: {
  /** Names the surface and why it needs the width — not a generic apology. */
  title: string
  body: ReactNode
  /** Where "carry on at my desk" leads. Usually this route's own path. */
  resumeHref: string
  children: ReactNode
}) {
  const { isPhone, isResolved } = useViewport()

  // A desktop-only spacer, not `null`: the workspace page column carries `empty:hidden`, so returning nothing during
  // the unresolved pass collapses the whole column and ships a blank body to a desktop viewer until
  // the effect lands. The spacer keeps the column non-empty without mounting the wide surface.
  if (!isResolved) return <div className="hidden lg:block min-h-[40vh]" aria-hidden />
  if (isPhone) {
    return (
      <div className="px-4 py-6">
        <DesktopHandoffScreen title={title} body={body} resumeHref={resumeHref} />
      </div>
    )
  }
  return <>{children}</>
}
