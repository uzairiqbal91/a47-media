'use client'

import { useState, useEffect } from 'react'
import { useRouter, usePathname } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { Settings, User, LogOut, Zap, Eye, Menu } from 'lucide-react'
import { NotificationBell } from '@/components/notifications/NotificationBell'
import { NavSheetContent } from '@/components/dashboard/NavSheetContent'
import { useCreditBalance } from '@/components/credits/CreditBalanceProvider'
import type { User as SupabaseUser } from '@supabase/supabase-js'

interface DashboardHeaderProps {
  user: SupabaseUser
  lensCount?: number | null
  isUnlocked?: boolean
  isStaff?: boolean
}

const creditFormatter = new Intl.NumberFormat(
  typeof navigator !== 'undefined' ? navigator.language : 'en-US'
)

function formatCredits(balance: number | null): string {
  if (balance === null) return '—'
  return creditFormatter.format(Math.max(0, balance))
}

const PAGE_TITLES: Record<string, string> = {
  '/dashboard': 'Dashboard',
  '/dashboard/create': 'Create Content',
  '/dashboard/library': 'My Library',
  '/dashboard/lens': 'House Lens',
  '/dashboard/brand-rag': 'Brand Knowledge',
  '/dashboard/templates': 'Templates',
  '/dashboard/settings': 'Settings',
  '/dashboard/articles': 'Sources',
  '/dashboard/automations': 'Schedule & Automate',
  '/dashboard/podcasts': 'Podcasts',
  '/dashboard/analytics': 'Analytics',
  '/dashboard/history': 'Content Detail',
  '/dashboard/ai-videos': 'AI Videos',
  '/dashboard/help': 'Help & Docs',
  '/dashboard/ai-images': 'AI Images',
}

function getPageTitle(pathname: string | null): string {
  if (!pathname) return 'Dashboard'
  if (PAGE_TITLES[pathname]) return PAGE_TITLES[pathname]
  const match = Object.entries(PAGE_TITLES).find(
    ([key]) => key !== '/dashboard' && pathname.startsWith(key)
  )
  return match ? match[1] : 'Dashboard'
}

export function DashboardHeader({ user, lensCount, isUnlocked = false, isStaff = false }: DashboardHeaderProps) {
  const router = useRouter()
  const pathname = usePathname()
  const pageTitle = getPageTitle(pathname)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [isMounted, setIsMounted] = useState(false)
  const { balance: creditBalance } = useCreditBalance()

  useEffect(() => {
    setIsMounted(true)
  }, [])

  // Auto-close sheet on route change
  useEffect(() => {
    setMobileOpen(false)
  }, [pathname])

  const displayName = user.user_metadata?.display_name || user.user_metadata?.full_name || user.email?.split('@')[0] || 'User'
  const initials = displayName.slice(0, 2).toUpperCase()

  const handleSignOut = async () => {
    const supabase = createClient()
    await supabase.auth.signOut()
    router.push('/')
    router.refresh()
  }

  const avatarDropdown = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" className="relative h-9 w-9 rounded-full p-0">
          <Avatar className="h-9 w-9 cursor-pointer border border-border">
            <AvatarFallback className="bg-secondary text-white text-xs font-bold">
              {initials}
            </AvatarFallback>
          </Avatar>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-56" align="end" forceMount>
        <div className="px-2 py-1.5">
          <p className="text-sm font-medium">{displayName}</p>
          <p className="text-xs text-muted-foreground truncate">{user.email}</p>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => router.push('/dashboard/settings')}>
          <User className="mr-2 h-4 w-4" />
          Profile
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => router.push('/dashboard/settings')}>
          <Settings className="mr-2 h-4 w-4" />
          Settings
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={handleSignOut}
          className="text-primary focus:text-primary focus:bg-primary/10"
        >
          <LogOut className="mr-2 h-4 w-4" />
          Log out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )

  return (
    <>
      {/* Mobile Header — navy compact bar with hamburger + title + actions */}
      <header className="lg:hidden sticky top-0 z-30 bg-secondary px-4 py-3">
        <div className="flex items-center justify-between">
          {/* Left: Hamburger + Page Title */}
          <div className="flex items-center gap-3 min-w-0">
            {isMounted ? (
              <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
                <SheetTrigger asChild>
                  <button
                    type="button"
                    className="p-2 -ml-2 rounded-lg text-white/80 hover:bg-white/10 transition-colors flex-shrink-0"
                    aria-label="Open menu"
                  >
                    <Menu className="w-6 h-6" />
                  </button>
                </SheetTrigger>
                <SheetContent
                  side="left"
                  className="w-[280px] bg-secondary border-none p-0"
                >
                  <SheetTitle className="sr-only">Navigation</SheetTitle>
                  <NavSheetContent onClose={() => setMobileOpen(false)} isUnlocked={isUnlocked} isStaff={isStaff} />
                </SheetContent>
              </Sheet>
            ) : (
              <button
                type="button"
                className="p-2 -ml-2 rounded-lg text-white/80 flex-shrink-0"
                aria-label="Open menu"
                disabled
              >
                <Menu className="w-6 h-6" />
              </button>
            )}
            <h2 className="text-white font-display font-bold text-base truncate max-w-[160px] sm:max-w-none">
              {pageTitle}
            </h2>
          </div>

          {/* Right: Bell + Avatar */}
          <div className="flex items-center gap-2 flex-shrink-0">
            <div className="text-white [&_button]:text-white/80 [&_button:hover]:text-white">
              <NotificationBell />
            </div>
            {avatarDropdown}
          </div>
        </div>
      </header>

      {/* Desktop Header — white bar with title + metrics + actions */}
      <header className="hidden lg:block sticky top-0 z-30 bg-card border-b border-border px-4 lg:px-8 py-4">
        <div className="flex items-center justify-between">
          {/* Page Title */}
          <h2 className="text-xl font-display font-bold text-foreground">
            {pageTitle}
          </h2>

          {/* Right Section */}
          <div className="flex items-center gap-3">
            {/* Header Metrics */}
            <div className="flex items-center gap-3 lg:gap-4">
              <button
                onClick={() => router.push('/dashboard/settings?tab=billing')}
                className="flex items-center gap-1.5 text-gray-500 hover:text-primary transition-colors cursor-pointer"
              >
                <Zap className="h-3.5 w-3.5" />
                <span
                  className="text-xs font-semibold tabular-nums"
                  aria-label={creditBalance === null ? 'Credits loading' : `${creditBalance} credits`}
                >
                  {formatCredits(creditBalance)}
                </span>
                <span className="text-[11px] text-gray-400 font-medium">Credits</span>
              </button>
              <button
                onClick={() => router.push('/dashboard/lens')}
                className="flex items-center gap-1.5 text-gray-500 hover:text-primary transition-colors cursor-pointer"
              >
                <Eye className="h-3.5 w-3.5" />
                <span className="text-xs font-semibold tabular-nums">{lensCount ?? 0}</span>
                <span className="text-[11px] text-gray-400 font-medium">Lenses</span>
              </button>
            </div>

            {/* Separator */}
            <div className="h-5 w-px bg-border" />

            {/* Notification Bell */}
            <NotificationBell />

            {/* Avatar Dropdown */}
            {avatarDropdown}
          </div>
        </div>
      </header>
    </>
  )
}
