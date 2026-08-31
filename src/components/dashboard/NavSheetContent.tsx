'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { cn } from '@/lib/utils'
import { A47Logo } from '@/components/brand/A47Logo'
// The nav arrays live in a plain data module so server-side consumers (the Help Assistant's
// prompt assembly) can read the live nav without importing this `'use client'` component.
import { navItems } from '@/lib/dashboard/nav-items'
import { DEFAULT_DASHBOARD_ROUTE, isDashboardRouteActive } from '@/lib/dashboard/routes'

function isRouteActive(pathname: string | null, href: string): boolean {
  return isDashboardRouteActive(pathname, href)
}

interface NavSheetContentProps {
  onClose?: () => void
  /** When true, shows labels. When false, shows icon-only (collapsed sidebar). */
  showLabels?: boolean
}

/**
 * The creator rail is intentionally identical for every account. Staff reach
 * Mission Control from the account menu so the primary navigation stays focused.
 */
export function NavSheetContent({
  onClose,
  showLabels = true,
}: NavSheetContentProps) {
  const pathname = usePathname()

  return (
    <nav
      role="navigation"
      aria-label="Main navigation"
      className="flex h-full w-full flex-col"
    >
      <div className="flex min-h-[73px] items-center border-b border-border px-5 py-5">
        {showLabels ? (
          <Link href={DEFAULT_DASHBOARD_ROUTE} className="flex items-center" onClick={onClose}>
            <A47Logo variant="icon" className="flex-shrink-0 text-foreground" />
          </Link>
        ) : (
          <Link href={DEFAULT_DASHBOARD_ROUTE} className="flex justify-center w-full">
            <A47Logo variant="icon" className="text-foreground" />
          </Link>
        )}
      </div>

      <div className="flex-1 space-y-2 px-3 py-5">
        <div className="space-y-2">
          {navItems.map((item) => {
            const active = isRouteActive(pathname, item.href)
            const Icon = item.icon
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={onClose}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'flex min-h-11 w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors',
                  active
                    ? 'bg-primary/10 text-primary'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                  showLabels ? 'justify-start' : 'justify-center'
                )}
                title={!showLabels ? item.label : undefined}
              >
                <Icon className="h-5 w-5 flex-shrink-0" />
                {showLabels && <span className="whitespace-nowrap">{item.label}</span>}
              </Link>
            )
          })}
        </div>
      </div>
    </nav>
  )
}
