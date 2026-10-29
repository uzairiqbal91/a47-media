import type { Metadata } from 'next'
import { fraunces } from '@/app/fonts'
import { cn } from '@/lib/utils'
import { workbenchTitle } from '@/lib/workspace/workbench-title'
import { requireStaffPage } from '../staff-gate'

// Staff only and never indexed. The sitemap lists its routes by hand (src/app/sitemap.ts), so this page
// is not in it; robots.ts disallows /internal as well.
export const metadata: Metadata = {
  title: workbenchTitle('Design system'),
  robots: { index: false, follow: false },
}

// Reads the session on every request.
export const dynamic = 'force-dynamic'

export default async function DesignSystemLayout({ children }: { children: React.ReactNode }) {
  await requireStaffPage('/internal/design-system')

  return (
    // The A47 look, the staff shell's recipe (ENG-1486): the token block under both classes, and
    // Fraunces for the `type-heading-*` styles.
    <div className={cn('theme-creator theme-a47 bg-background text-foreground', fraunces.variable)}>{children}</div>
  )
}
