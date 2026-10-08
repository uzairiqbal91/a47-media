'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useViewport } from '@/hooks/useIsPhoneViewport'
import { DesktopHandoffScreen } from '@/components/dashboard/DesktopHandoffScreen'

/**
 * PS-09 / ENG-902 (Andre, 6 Oct 2026): phones get a hand-off screen, not the canvas stack.
 * Uses the same viewport breakpoint as Story Studio and Reels (`useViewport`, below `lg`).
 */
export function PowerStudioPhoneGate({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  const { isPhone, isResolved } = useViewport()

  if (!isResolved) return <div className="hidden lg:block min-h-[40vh]" aria-hidden />
  if (isPhone) {
    return (
      <div className="px-4 py-6">
        <DesktopHandoffScreen
          title="Power Studio needs a bigger screen"
          body={
            <>
              Templates and the node canvas are built for a wide screen. Copy this link and open it
              on a computer to carry on.
            </>
          }
          resumeHref={pathname ?? '/dashboard/power-studio'}
          footer={
            <Link
              href="/dashboard/ai-videos"
              className="inline-flex min-h-11 items-center justify-center text-sm font-medium text-primary underline underline-offset-4"
            >
              Make a video on this phone
            </Link>
          }
        />
      </div>
    )
  }
  return <>{children}</>
}
