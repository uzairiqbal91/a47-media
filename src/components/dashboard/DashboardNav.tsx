'use client'

import { useState, useRef, useCallback } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { cn } from '@/lib/utils'
import { A47Logo } from '@/components/brand/A47Logo'
import { Sheet, SheetContent, SheetTrigger } from '@/components/ui/sheet'
import {
  Home,
  PenSquare,
  Library,
  Lightbulb,
  LayoutTemplate,
  Newspaper,
  RefreshCw,
  HelpCircle,
  Menu,
} from 'lucide-react'

const navItems = [
  { label: 'Dashboard', href: '/dashboard', icon: Home },
  { label: 'Create', href: '/dashboard/create', icon: PenSquare },
  { label: 'My Library', href: '/dashboard/library', icon: Library },
  { label: 'House Lens', href: '/dashboard/lens', icon: Lightbulb },
  { label: 'Templates', href: '/dashboard/templates', icon: LayoutTemplate },
]

const secondaryNavItems = [
  { label: 'Sources', href: '/dashboard/articles', icon: Newspaper },
  { label: 'Automations', href: '/dashboard/automations', icon: RefreshCw },
]

function isRouteActive(pathname: string | null, href: string): boolean {
  if (!pathname) return false
  if (href === '/dashboard') return pathname === '/dashboard'
  return pathname.startsWith(href)
}

export function DashboardNav() {
  const pathname = usePathname()
  const [expanded, setExpanded] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const expandTimer = useRef<NodeJS.Timeout | null>(null)
  const collapseTimer = useRef<NodeJS.Timeout | null>(null)

  const handleMouseEnter = useCallback(() => {
    if (collapseTimer.current) clearTimeout(collapseTimer.current)
    expandTimer.current = setTimeout(() => setExpanded(true), 250)
  }, [])

  const handleMouseLeave = useCallback(() => {
    if (expandTimer.current) clearTimeout(expandTimer.current)
    collapseTimer.current = setTimeout(() => setExpanded(false), 150)
  }, [])

  const sidebarContent = (mobile?: boolean) => (
    <nav
      role="navigation"
      aria-label="Main navigation"
      className={cn(
        'flex flex-col h-full',
        mobile ? 'p-4' : 'px-3 py-6'
      )}
    >
      {/* Logo */}
      <div className={cn('mb-8', mobile ? 'px-2' : 'px-2')}>
        <Link href="/dashboard" className="block">
          <A47Logo
            variant={expanded || mobile ? 'full' : 'icon'}
            size="md"
            className="text-white"
          />
        </Link>
      </div>

      {/* Nav Items */}
      <ul className="flex flex-col gap-1 flex-1">
        {navItems.map((item) => {
          const active = isRouteActive(pathname, item.href)
          const Icon = item.icon
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                onClick={() => mobile && setMobileOpen(false)}
                className={cn(
                  'flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors',
                  active
                    ? 'bg-a47-red text-white shadow-lg shadow-a47-red/25'
                    : 'text-white/70 hover:bg-white/10 hover:text-white'
                )}
                title={!expanded && !mobile ? item.label : undefined}
              >
                <Icon className="w-5 h-5 flex-shrink-0" />
                <span
                  className={cn(
                    'whitespace-nowrap transition-opacity duration-200',
                    expanded || mobile ? 'opacity-100' : 'opacity-0 w-0 overflow-hidden'
                  )}
                >
                  {item.label}
                </span>
              </Link>
            </li>
          )
        })}

        {/* Divider */}
        <li className="my-2 mx-3 border-t border-white/10" />

        {/* Secondary Nav */}
        {secondaryNavItems.map((item) => {
          const active = isRouteActive(pathname, item.href)
          const Icon = item.icon
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                onClick={() => mobile && setMobileOpen(false)}
                className={cn(
                  'flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors',
                  active
                    ? 'bg-a47-red text-white shadow-lg shadow-a47-red/25'
                    : 'text-white/70 hover:bg-white/10 hover:text-white'
                )}
                title={!expanded && !mobile ? item.label : undefined}
              >
                <Icon className="w-5 h-5 flex-shrink-0" />
                <span
                  className={cn(
                    'whitespace-nowrap transition-opacity duration-200',
                    expanded || mobile ? 'opacity-100' : 'opacity-0 w-0 overflow-hidden'
                  )}
                >
                  {item.label}
                </span>
              </Link>
            </li>
          )
        })}
      </ul>

      {/* Need Help Card */}
      <div
        className={cn(
          'mt-auto transition-opacity duration-200',
          expanded || mobile ? 'opacity-100' : 'opacity-0 pointer-events-none'
        )}
      >
        <div className="bg-white/10 rounded-lg p-3">
          <div className="flex items-center gap-2 mb-1">
            <HelpCircle className="w-4 h-4 text-white/80" />
            <span className="text-xs font-semibold text-white">Need Help?</span>
          </div>
          <p className="text-[11px] text-white/60 leading-tight">
            Check our guides or contact support
          </p>
        </div>
      </div>
    </nav>
  )

  return (
    <>
      {/* Desktop Sidebar — overlay pattern */}
      <aside
        aria-expanded={expanded}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        className={cn(
          'hidden md:fixed md:inset-y-0 md:left-0 md:z-40 md:flex md:flex-col',
          'bg-a47-navy transition-[width] duration-200 ease-out',
          expanded ? 'md:w-[240px]' : 'md:w-20'
        )}
      >
        {sidebarContent()}
      </aside>

      {/* Mobile Header + Sheet */}
      <div className="md:hidden">
        <div className="bg-a47-navy px-4 py-3 sticky top-0 z-40 flex items-center justify-between">
          <Link href="/dashboard">
            <A47Logo variant="full" size="sm" className="text-white" />
          </Link>
          <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
            <SheetTrigger asChild>
              <button
                className="p-2 rounded-lg text-white/80 hover:bg-white/10 transition-colors"
                aria-label="Open menu"
              >
                <Menu className="w-6 h-6" />
              </button>
            </SheetTrigger>
            <SheetContent
              side="left"
              className="w-[280px] bg-a47-navy border-none p-0"
            >
              {sidebarContent(true)}
            </SheetContent>
          </Sheet>
        </div>
      </div>
    </>
  )
}
