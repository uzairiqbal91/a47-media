import type { Metadata } from 'next'
import { fraunces } from '@/app/fonts'
import { cn } from '@/lib/utils'
import { workbenchTitle } from '@/lib/workspace/workbench-title'
import { requireStaffPage } from '../staff-gate'

// Staff only and never indexed; robots.ts disallows /internal as well.
export const metadata: Metadata = {
  title: workbenchTitle('Showcase pieces'),
  robots: { index: false, follow: false },
}

// Reads the session on every request.
export const dynamic = 'force-dynamic'

export default async function PortfolioLayout({ children }: { children: React.ReactNode }) {
  await requireStaffPage('/internal/portfolio')
  return <div className={cn('theme-creator theme-a47 min-h-screen bg-background text-foreground', fraunces.variable)}>{children}</div>
}
