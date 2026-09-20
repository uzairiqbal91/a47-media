'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { PreviewSessionProvider } from './PreviewSessionProvider'

interface MissionControlPreviewShellProps {
  children: React.ReactNode
  initialStartedAt: string
}

export function MissionControlPreviewShell({ children, initialStartedAt }: MissionControlPreviewShellProps) {
  const pathname = usePathname()

  if (pathname === '/mission-control/preview') return children

  return (
    <PreviewSessionProvider initialStartedAt={initialStartedAt}>
      <div className="min-h-full bg-muted/45 p-2 sm:p-4 lg:p-5">
        <section
          aria-label="Mission Control"
          className="mx-auto min-h-[calc(100dvh-9rem)] max-w-[92rem] overflow-clip rounded-2xl border border-border/80 bg-background shadow-[0_24px_70px_rgba(20,20,20,0.10)] sm:rounded-[1.75rem]"
        >
          <div className="sticky top-0 z-10 grid h-11 grid-cols-[1fr_auto_1fr] items-center border-b border-border/70 bg-card px-4 sm:h-12 sm:px-5">
            <div className="flex gap-1.5" aria-hidden="true">
              <span className="h-2.5 w-2.5 rounded-full bg-border" />
              <span className="h-2.5 w-2.5 rounded-full bg-border" />
              <span className="h-2.5 w-2.5 rounded-full bg-primary/70" />
            </div>
            <span className="text-xs font-semibold tracking-wide text-muted-foreground">
              Mission Control
            </span>
            <Link
              href="/mission-control/preview"
              className="justify-self-end rounded-full px-3 py-1.5 text-xs font-semibold text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Exit
            </Link>
          </div>
          <div className="px-3 py-4 sm:px-5 lg:px-7 lg:py-6">{children}</div>
        </section>
      </div>
    </PreviewSessionProvider>
  )
}
