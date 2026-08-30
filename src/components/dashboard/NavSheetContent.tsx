'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { cn } from '@/lib/utils'
import { A47Logo } from '@/components/brand/A47Logo'
// The nav arrays live in a plain data module so server-side consumers (the Help Assistant's
// prompt assembly) can read the live nav without importing this `'use client'` component.
import { navItems, staffOnlyNavItems } from '@/lib/dashboard/nav-items'
import { DEFAULT_DASHBOARD_ROUTE, isDashboardRouteActive } from '@/lib/dashboard/routes'

function isRouteActive(pathname: string | null, href: string): boolean {
  return isDashboardRouteActive(pathname, href)
}

interface NavSheetContentProps {
  onClose?: () => void
  /** When true, shows labels. When false, shows icon-only (collapsed sidebar). */
  showLabels?: boolean
  /** When true, appends the staff-only Mission Control entry. */
  isStaff?: boolean
}

/**
 * Shared desktop navigation content for the consumer rail and staff access.
 *
 * Two-tier persona model (dashboard-consolidation, Jul 2026):
 *   - Every user sees the public creator tools (`navItems`).
 *   - Staff (`isStaff=true`) additionally see Mission Control — the only sidebar
 *     route into the client-workspace surface. This is keyed on `is_staff` ALONE,
 *     independent of the dormant `full_platform_access` flag.
 */
export function NavSheetContent({
  onClose,
  showLabels = true,
  isStaff = false,
}: NavSheetContentProps) {
  const pathname = usePathname()
  const navigationGroups = isStaff ? [navItems, staffOnlyNavItems] : [navItems]

  return (
    <nav
      role="navigation"
      aria-label="Main navigation"
      className="flex h-full w-full flex-col"
    >
      {/* Logo Header */}
      <div className={cn(
        'flex min-h-[73px] items-center border-b border-border',
        showLabels ? 'px-6 py-5' : 'px-6 py-5'
      )}>
        {showLabels ? (
          <Link href={DEFAULT_DASHBOARD_ROUTE} className="flex items-center gap-3" onClick={onClose}>
            <A47Logo variant="icon" className="flex-shrink-0 text-foreground" />
            <div className="overflow-hidden">
              <h1 className="whitespace-nowrap font-display text-lg font-medium leading-tight text-foreground">
                Media Workbench
              </h1>
              <p className="whitespace-nowrap font-sans text-xs text-muted-foreground">
                Content Studio
              </p>
            </div>
          </Link>
        ) : (
          <Link href={DEFAULT_DASHBOARD_ROUTE} className="flex justify-center w-full">
            <A47Logo variant="icon" className="text-foreground" />
          </Link>
        )}
      </div>

      {/* Nav Items */}
      <div className="flex-1 space-y-2 px-4 py-6">
        {navigationGroups.map((items, groupIndex) => (
          <div
            key={groupIndex}
            className={cn('space-y-2', groupIndex > 0 && 'mt-4 border-t border-border pt-4')}
          >
            {items.map((item) => {
              const active = isRouteActive(pathname, item.href)
              const Icon = item.icon
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={onClose}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'flex w-full items-center gap-3 rounded-sm px-4 py-3 text-sm font-medium transition-colors',
                    active
                      ? 'border-l-2 border-primary bg-accent text-primary'
                      : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                    showLabels ? 'justify-start' : 'justify-center'
                  )}
                  title={!showLabels ? item.label : undefined}
                >
                  <Icon className="h-5 w-5 flex-shrink-0" />
                  {showLabels && (
                    <span className="whitespace-nowrap">{item.label}</span>
                  )}
                </Link>
              )
            })}
          </div>
        ))}
      </div>
    </nav>
  )
}
