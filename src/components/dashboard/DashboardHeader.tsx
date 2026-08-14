'use client'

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
import { Settings, User, LogOut, Zap } from 'lucide-react'
import { NotificationBell } from '@/components/notifications/NotificationBell'
import { useCreditBalance } from '@/components/credits/CreditBalanceProvider'
import type { User as SupabaseUser } from '@supabase/supabase-js'

interface DashboardHeaderProps {
  user: SupabaseUser
}

const creditFormatter = new Intl.NumberFormat(
  typeof navigator !== 'undefined' ? navigator.language : 'en-US'
)

function formatCredits(balance: number | null): string {
  if (balance === null) return '—'
  return creditFormatter.format(Math.max(0, balance))
}

const PAGE_TITLES: Record<string, string> = {
  '/dashboard/settings': 'Settings',
  '/dashboard/articles': 'Sources',
  '/dashboard/history': 'Content Detail',
  '/dashboard/ai-videos': 'AI Videos',
  '/dashboard/ai-avatars': 'AI Avatars',
  '/dashboard/story-studio': 'Story Studio',
  '/dashboard/reels': 'Reels',
  '/dashboard/handbook': 'Template Handbook',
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

export function DashboardHeader({ user }: DashboardHeaderProps) {
  const router = useRouter()
  const pathname = usePathname()
  const pageTitle = getPageTitle(pathname)
  const { balance: creditBalance } = useCreditBalance()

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
      {/* Mobile Header — ink compact bar: title + credits + actions.
          The hamburger and its slide-out drawer retired with ENG-303; the bottom tab
          bar is the mobile navigation now, and two nav systems on one screen read as
          unfinished. The drawer's `NavSheetContent` lives on in the desktop sidebar. */}
      <header className="lg:hidden sticky top-0 z-30 bg-secondary px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          {/* Left: Page Title — `min-w-0` so it truncates instead of pushing the
              actions off a 320px screen. */}
          <h2 className="text-white font-display font-bold text-base truncate min-w-0 flex-1">
            {pageTitle}
          </h2>

          {/* Right: Credits + Bell + Avatar */}
          <div className="flex items-center gap-1 flex-shrink-0">
            {/* R21 — a phone user should see what they have left BEFORE they spend it,
                not only after a refusal. Same provider as the desktop pill; the label
                is the only thing that drops, so 320px keeps the number. */}
            <button
              onClick={() => router.push('/dashboard/settings?tab=billing')}
              className="flex min-h-[44px] items-center gap-1 rounded-sm px-2 text-white/80 transition-colors hover:text-white"
            >
              <Zap className="h-3.5 w-3.5" aria-hidden="true" />
              <span
                className="text-xs font-semibold tabular-nums"
                aria-label={creditBalance === null ? 'Credits loading' : `${creditBalance} credits`}
              >
                {formatCredits(creditBalance)}
              </span>
            </button>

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
            {/* Header Metrics — Credits is the only one; the metrics wrapper collapsed with
                the lens pill (ENG-123) since a lone child made its gap inert. */}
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
