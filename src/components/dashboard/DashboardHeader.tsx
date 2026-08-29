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
import { LogOut, Zap } from 'lucide-react'
import { NotificationBell } from '@/components/notifications/NotificationBell'
import { useCreditBalance } from '@/components/credits/CreditBalanceProvider'
import { accountMenuItems } from '@/lib/dashboard/nav-items'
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
  '/dashboard': 'Home',
  '/dashboard/settings': 'Settings',
  '/dashboard/articles': 'Sources',
  '/dashboard/history': 'Content Detail',
  '/dashboard/ai-videos': 'AI Videos',
  '/dashboard/handbook': 'Template Handbook',
  '/dashboard/help': 'Help & Docs',
  '/dashboard/ai-images': 'AI Images',
  '/dashboard/ai-voice': 'AI Voice',
  '/dashboard/library': 'Library',
}

export function getPageTitle(pathname: string | null): string {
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
        <Button
          variant="ghost"
          className="relative h-9 w-9 rounded-full p-0"
          aria-label="Open account menu"
        >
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
        {accountMenuItems.map((item) => {
          const Icon = item.icon
          return (
            <DropdownMenuItem key={item.href} onClick={() => router.push(item.href)}>
              <Icon className="mr-2 h-4 w-4" />
              {item.label}
            </DropdownMenuItem>
          )
        })}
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
    <header className="sticky top-0 z-30 flex items-center gap-2 bg-secondary px-4 py-3 lg:gap-3 lg:border-b lg:border-border lg:bg-card lg:px-8 lg:py-4">
      <h2 className="min-w-0 flex-1 truncate font-display text-base font-bold text-white lg:hidden">
        {pageTitle}
      </h2>
      <h2 className="mr-auto hidden font-display text-xl font-bold text-foreground lg:block">
        {pageTitle}
      </h2>

      <button
        onClick={() => router.push('/dashboard/settings?tab=billing')}
        className="flex min-h-[44px] items-center gap-1 rounded-sm px-2 text-white/80 transition-colors hover:text-white lg:hidden"
      >
        <Zap className="h-3.5 w-3.5" aria-hidden="true" />
        <span
          className="text-xs font-semibold tabular-nums"
          aria-label={creditBalance === null ? 'Credits loading' : `${creditBalance} credits`}
        >
          {formatCredits(creditBalance)}
        </span>
      </button>

      <button
        onClick={() => router.push('/dashboard/settings?tab=billing')}
        className="hidden items-center gap-1.5 text-gray-500 transition-colors hover:text-primary lg:flex"
      >
        <Zap className="h-3.5 w-3.5" />
        <span
          className="text-xs font-semibold tabular-nums"
          aria-label={creditBalance === null ? 'Credits loading' : `${creditBalance} credits`}
        >
          {formatCredits(creditBalance)}
        </span>
        <span className="text-[11px] font-medium text-gray-400">Credits</span>
      </button>

      <div className="hidden h-5 w-px bg-border lg:block" />
      <div className="text-white [&_button]:text-white/80 [&_button:hover]:text-white lg:text-inherit lg:[&_button]:text-muted-foreground lg:[&_button:hover]:text-foreground">
        <NotificationBell userId={user.id} />
      </div>
      {avatarDropdown}
    </header>
  )
}
