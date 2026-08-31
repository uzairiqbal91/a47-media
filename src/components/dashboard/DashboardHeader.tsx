'use client'

import { useRouter } from 'next/navigation'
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
import { LayoutDashboard, LogOut, Zap } from 'lucide-react'
import { NotificationBell } from '@/components/notifications/NotificationBell'
import { A47Logo } from '@/components/brand/A47Logo'
import { useCreditBalance } from '@/components/credits/CreditBalanceProvider'
import { accountMenuItems } from '@/lib/dashboard/nav-items'
import type { User as SupabaseUser } from '@supabase/supabase-js'

interface DashboardHeaderProps {
  user: SupabaseUser
  isStaff?: boolean
}

const creditFormatter = new Intl.NumberFormat(
  typeof navigator !== 'undefined' ? navigator.language : 'en-US'
)

function formatCredits(balance: number | null): string {
  if (balance === null) return '—'
  return creditFormatter.format(Math.max(0, balance))
}

export function DashboardHeader({ user, isStaff = false }: DashboardHeaderProps) {
  const router = useRouter()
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
        {isStaff && (
          <DropdownMenuItem onClick={() => router.push('/mission-control')}>
            <LayoutDashboard className="mr-2 h-4 w-4" />
            Mission Control
          </DropdownMenuItem>
        )}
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
      <header className="sticky top-0 z-30 border-b border-border bg-card px-4 py-3 lg:hidden">
        <div className="flex items-center justify-between gap-2">
          <A47Logo size="sm" className="min-w-0 flex-1" />

          <div className="flex items-center gap-1 flex-shrink-0">
            <button
              onClick={() => router.push('/dashboard/settings?tab=billing')}
              className="flex min-h-[44px] items-center gap-1 rounded-sm px-2 text-muted-foreground transition-colors hover:text-foreground"
            >
              <Zap className="h-3.5 w-3.5" aria-hidden="true" />
              <span
                className="text-xs font-semibold tabular-nums"
                aria-label={creditBalance === null ? 'Credits loading' : `${creditBalance} credits`}
              >
                {formatCredits(creditBalance)}
              </span>
            </button>
            <div className="text-muted-foreground [&_button]:text-muted-foreground [&_button:hover]:text-foreground">
              <NotificationBell />
            </div>
            {avatarDropdown}
          </div>
        </div>
      </header>

      <header className="sticky top-0 z-30 hidden border-b border-border bg-card px-6 py-3 lg:block">
        <div className="flex min-h-10 items-center justify-end">
          <div className="flex items-center gap-3">
            <button
              onClick={() => router.push('/dashboard/settings?tab=billing')}
              className="flex items-center gap-1.5 text-muted-foreground transition-colors hover:text-primary"
            >
              <Zap className="h-3.5 w-3.5" />
              <span
                className="text-xs font-semibold tabular-nums"
                aria-label={creditBalance === null ? 'Credits loading' : `${creditBalance} credits`}
              >
                {formatCredits(creditBalance)}
              </span>
              <span className="text-[11px] font-medium text-muted-foreground">Credits</span>
            </button>

            <div className="h-5 w-px bg-border" />
            <NotificationBell />
            {avatarDropdown}
          </div>
        </div>
      </header>
    </>
  )
}
