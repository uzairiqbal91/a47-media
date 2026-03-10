'use client'

import { useState, useRef, useCallback, useEffect } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { cn } from '@/lib/utils'
import { A47Logo } from '@/components/brand/A47Logo'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetTrigger } from '@/components/ui/sheet'
import {
  Home,
  Plus,
  Library,
  Eye,
  BookOpen,
  LayoutTemplate,
  Wand2,
  Video,
  Radio,
  HelpCircle,
  Menu,
  Sparkles,
} from 'lucide-react'

const navItems = [
  { label: 'Dashboard', href: '/dashboard', icon: Home },
  { label: 'Create', href: '/dashboard/create', icon: Plus },
  { label: 'My Library', href: '/dashboard/library', icon: Library },
  { label: 'House Lens', href: '/dashboard/lens', icon: Eye },
  { label: 'Brand Knowledge', href: '/dashboard/brand-rag', icon: BookOpen },
  { label: 'Templates', href: '/dashboard/templates', icon: LayoutTemplate },
  { label: 'Automations', href: '/dashboard/automations', icon: Wand2 },
  { label: 'Video', href: '/dashboard/video', icon: Video },
  { label: 'AI Videos', href: '/dashboard/ai-videos', icon: Sparkles },
  { label: 'Podcasts', href: '/dashboard/podcasts', icon: Radio },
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
  const [isMounted, setIsMounted] = useState(false)
  const expandTimer = useRef<NodeJS.Timeout | null>(null)
  const collapseTimer = useRef<NodeJS.Timeout | null>(null)

  useEffect(() => {
    setIsMounted(true)
  }, [])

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
        'flex flex-col h-full w-full',
        mobile ? '' : ''
      )}
    >
      {/* Logo Header */}
      <div className={cn(
        'flex items-center border-b border-[#393B54] min-h-[73px]',
        mobile ? 'px-6 py-5' : 'px-6 py-5'
      )}>
        {expanded || mobile ? (
          <Link href="/dashboard" className="flex items-center gap-3">
            <A47Logo variant="icon" className="text-[#F5F6FC] flex-shrink-0" />
            <div className="overflow-hidden">
              <h1 className="text-[#F5F6FC] font-['Saira_Semi_Condensed',sans-serif] text-lg font-bold leading-tight whitespace-nowrap">
                Media Workbench
              </h1>
              <p className="text-[#DDE0E3] text-xs font-['Montserrat',sans-serif] whitespace-nowrap">
                Content Studio
              </p>
            </div>
          </Link>
        ) : (
          <Link href="/dashboard" className="flex justify-center w-full">
            <A47Logo variant="icon" className="text-[#F5F6FC]" />
          </Link>
        )}
      </div>

      {/* Nav Items */}
      <div className="flex-1 px-4 py-6 space-y-2">
        {navItems.map((item) => {
          const active = isRouteActive(pathname, item.href)
          const Icon = item.icon
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => mobile && setMobileOpen(false)}
              className={cn(
                'w-full flex items-center gap-3 px-4 py-3 rounded-lg transition-all font-medium text-sm',
                active
                  ? 'bg-primary text-white shadow-lg shadow-primary/20'
                  : 'text-[#DDE0E3] hover:bg-[#1C1C47] hover:text-[#F5F6FC]',
                expanded || mobile ? 'justify-start' : 'justify-center'
              )}
              title={!expanded && !mobile ? item.label : undefined}
            >
              <Icon className="h-5 w-5 flex-shrink-0" />
              {(expanded || mobile) && (
                <span className="whitespace-nowrap">{item.label}</span>
              )}
            </Link>
          )
        })}
      </div>

      {/* Need Help Card — expanded: full card, collapsed: icon only */}
      {(expanded || mobile) ? (
        <div className="px-4 py-4 border-t border-[#393B54]">
          <div className="bg-[#1C1C47] rounded-lg p-4">
            <p className="text-[#F5F6FC] text-sm font-semibold mb-1">
              Need Help?
            </p>
            <p className="text-[#DDE0E3] text-xs mb-3">
              Check our documentation
            </p>
            <Link
              href="/dashboard/help"
              onClick={() => mobile && setMobileOpen(false)}
            >
              <Button
                size="sm"
                className="w-full bg-primary hover:bg-primary/85 text-white font-semibold"
              >
                View Docs
              </Button>
            </Link>
          </div>
        </div>
      ) : (
        <div className="px-4 py-4 border-t border-[#393B54] flex justify-center">
          <Link
            href="/dashboard/help"
            className="w-10 h-10 rounded-lg flex items-center justify-center text-[#DDE0E3] hover:bg-[#1C1C47] hover:text-[#F5F6FC] transition-colors"
            title="Help & Docs"
          >
            <HelpCircle className="h-5 w-5" />
          </Link>
        </div>
      )}
    </nav>
  )

  return (
    <>
      {/* Desktop Sidebar — hover to expand */}
      <aside
        aria-expanded={expanded}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        className={cn(
          'hidden lg:flex fixed inset-y-0 left-0 z-40 flex-col',
          'bg-secondary border-r border-[#393B54] transition-[width] duration-300 ease-in-out',
          expanded ? 'w-[280px]' : 'w-20'
        )}
      >
        {sidebarContent()}
      </aside>

      {/* Mobile Header + Sheet */}
      <div className="lg:hidden">
        <div className="bg-secondary px-4 py-3 sticky top-0 z-40 flex items-center justify-between">
          <Link href="/dashboard">
            <A47Logo variant="full" size="sm" className="text-white" />
          </Link>
          {isMounted ? (
            <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
              <SheetTrigger asChild>
                <button
                  type="button"
                  className="p-2 rounded-lg text-white/80 hover:bg-white/10 transition-colors"
                  aria-label="Open menu"
                >
                  <Menu className="w-6 h-6" />
                </button>
              </SheetTrigger>
              <SheetContent
                side="left"
                className="w-[280px] bg-secondary border-none p-0"
              >
                {sidebarContent(true)}
              </SheetContent>
            </Sheet>
          ) : (
            <button
              type="button"
              className="p-2 rounded-lg text-white/80"
              aria-label="Open menu"
              disabled
            >
              <Menu className="w-6 h-6" />
            </button>
          )}
        </div>
      </div>
    </>
  )
}
