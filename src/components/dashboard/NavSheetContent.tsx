'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { cn } from '@/lib/utils'
import { A47Logo } from '@/components/brand/A47Logo'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
// The nav arrays live in a plain data module so server-side consumers can read the live nav
// without importing this `'use client'` component.
import { navItemsForRole } from '@/lib/dashboard/nav-items'
import { DEFAULT_DASHBOARD_ROUTE, isDashboardRouteActive } from '@/lib/dashboard/routes'

function isRouteActive(pathname: string | null, href: string): boolean {
  return isDashboardRouteActive(pathname, href)
}

interface NavSheetContentProps {
  onClose?: () => void
  /** When true, shows labels. When false, shows icon-only (collapsed sidebar). */
  showLabels?: boolean
  headerAction?: React.ReactNode
  footer?: React.ReactNode
  isStaff?: boolean
  /** ENG-885 / ENG-930: External allowlisted users see Mission Control in nav. */
  isExternal?: boolean
}

/** Every role gets Mission Control without changing the shared creator rows. */
export function NavSheetContent({
  onClose,
  showLabels = true,
  headerAction,
  footer,
  isStaff = false,
  isExternal = false,
}: NavSheetContentProps) {
  const pathname = usePathname()
  const visibleNavItems = navItemsForRole(isStaff, isExternal)

  return (
    <TooltipProvider delayDuration={150}>
      <nav
        role="navigation"
        aria-label="Main navigation"
        className="flex h-full w-full flex-col"
      >
        <div
          className={cn(
            'flex min-h-[73px] items-center py-5',
            showLabels ? 'justify-between px-5' : 'justify-center px-2'
          )}
        >
          {showLabels && (
            <Link href={DEFAULT_DASHBOARD_ROUTE} className="flex items-center" onClick={onClose}>
              <A47Logo variant="icon" className="flex-shrink-0 text-foreground" />
            </Link>
          )}
          {headerAction}
        </div>

        <div className="flex-1 space-y-2 px-3 py-5">
          <div className="space-y-2">
            {visibleNavItems.map((item) => {
              const active = isRouteActive(pathname, item.href)
              const Icon = item.icon
              return (
                <Tooltip key={item.href}>
                  <TooltipTrigger asChild>
                    <Link
                      href={item.href}
                      onClick={onClose}
                      aria-current={active ? 'page' : undefined}
                      aria-label={!showLabels ? item.label : undefined}
                      className={cn(
                        'flex min-h-11 w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors',
                        active
                          ? 'bg-primary/10 text-primary'
                          : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                        showLabels ? 'justify-start' : 'justify-center'
                      )}
                    >
                      <Icon className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
                      {showLabels && (
                        <span className="flex min-w-0 flex-col items-start gap-1">
                          <span className="max-w-full truncate">{item.label}</span>
                          {item.badge && (
                            <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold text-muted-foreground">
                              {item.badge}
                            </span>
                          )}
                        </span>
                      )}
                    </Link>
                  </TooltipTrigger>
                  {!showLabels && <TooltipContent side="right" kind="product">{item.label}</TooltipContent>}
                </Tooltip>
              )
            })}
          </div>
        </div>

        {footer}
      </nav>
    </TooltipProvider>
  )
}
