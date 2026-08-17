'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { cn } from '@/lib/utils'
import { A47Logo } from '@/components/brand/A47Logo'
// The nav arrays live in a plain data module so server-side consumers (the Help Assistant's
// prompt assembly) can read the live nav without importing this `'use client'` component.
import { navItems, staffOnlyNavItems } from '@/lib/dashboard/nav-items'
import { DEFAULT_DASHBOARD_ROUTE } from '@/lib/dashboard/routes'

function isRouteActive(pathname: string | null, href: string): boolean {
  if (!pathname) return false
  return href === DEFAULT_DASHBOARD_ROUTE ? pathname === href : pathname.startsWith(href)
}

interface NavSheetContentProps {
  onClose?: () => void
  /** When true, shows labels. When false, shows icon-only (collapsed sidebar). */
  showLabels?: boolean
  /** When true, appends the staff-only Mission Control entry. */
  isStaff?: boolean
}

/**
 * Shared nav content used by both the desktop sidebar and mobile Sheet.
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
      className="flex flex-col h-full w-full"
    >
      {/* Logo Header */}
      <div className={cn(
        'flex items-center border-b border-sidebar-border min-h-[73px]',
        showLabels ? 'px-6 py-5' : 'px-6 py-5'
      )}>
        {showLabels ? (
          <Link href={DEFAULT_DASHBOARD_ROUTE} className="flex items-center gap-3" onClick={onClose}>
            <A47Logo variant="icon" className="text-sidebar-foreground flex-shrink-0" />
            <div className="overflow-hidden">
              <h1 className="text-sidebar-foreground font-display text-lg font-bold leading-tight whitespace-nowrap">
                Media Workbench
              </h1>
              <p className="text-white/70 text-xs font-sans whitespace-nowrap">
                Content Studio
              </p>
            </div>
          </Link>
        ) : (
          <Link href={DEFAULT_DASHBOARD_ROUTE} className="flex justify-center w-full">
            <A47Logo variant="icon" className="text-sidebar-foreground" />
          </Link>
        )}
      </div>

      {/* Nav Items */}
      <div className="flex-1 px-4 py-6 space-y-2">
        {navigationGroups.map((items, groupIndex) => (
          <div
            key={groupIndex}
            className={cn('space-y-2', groupIndex > 0 && 'mt-4 pt-4 border-t border-sidebar-border')}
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
                    'w-full flex items-center gap-3 px-4 py-3 rounded-lg transition-all font-medium text-sm',
                    active
                      ? 'bg-primary text-white'
                      : 'text-white/70 hover:bg-white/10 hover:text-sidebar-foreground',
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
