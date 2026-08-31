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
// The nav arrays live in a plain data module so server-side consumers (the Help Assistant's
// prompt assembly) can read the live nav without importing this `'use client'` component.
import { accountMenuItems, navItems } from '@/lib/dashboard/nav-items'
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
}

const helpItem = accountMenuItems.find((item) => item.href === '/dashboard/help')!

/**
 * The creator rail is intentionally identical for every account. Staff reach
 * Mission Control from the account menu so the primary navigation stays focused.
 */
export function NavSheetContent({
  onClose,
  showLabels = true,
  headerAction,
  footer,
}: NavSheetContentProps) {
  const pathname = usePathname()

  return (
    <TooltipProvider delayDuration={150}>
      <nav
        role="navigation"
        aria-label="Main navigation"
        className="flex h-full w-full flex-col"
      >
        <div
          className={cn(
            'flex min-h-[73px] items-center justify-between border-b border-border py-5',
            showLabels ? 'px-5' : 'px-2'
          )}
        >
          <Link href={DEFAULT_DASHBOARD_ROUTE} className="flex items-center" onClick={onClose}>
            <A47Logo variant="icon" className="flex-shrink-0 text-foreground" />
          </Link>
          {headerAction}
        </div>

        <div className="flex-1 space-y-2 px-3 py-5">
          <div className="space-y-2">
            {navItems.map((item) => {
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
                      {showLabels && <span className="whitespace-nowrap">{item.label}</span>}
                    </Link>
                  </TooltipTrigger>
                  {!showLabels && <TooltipContent side="right">{item.label}</TooltipContent>}
                </Tooltip>
              )
            })}
          </div>
        </div>

        <div className="border-t border-border px-3 py-3">
          <Tooltip>
            <TooltipTrigger asChild>
              <Link
                href={helpItem.href}
                onClick={onClose}
                aria-label={!showLabels ? helpItem.label : undefined}
                className={cn(
                  'flex min-h-11 w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground',
                  showLabels ? 'justify-start' : 'justify-center'
                )}
              >
                <helpItem.icon className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
                {showLabels && <span className="whitespace-nowrap">{helpItem.label}</span>}
              </Link>
            </TooltipTrigger>
            {!showLabels && <TooltipContent side="right">{helpItem.label}</TooltipContent>}
          </Tooltip>
        </div>

        {footer}
      </nav>
    </TooltipProvider>
  )
}
