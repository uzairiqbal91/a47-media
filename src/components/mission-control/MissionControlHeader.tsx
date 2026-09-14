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
import { Zap, Settings, LogOut } from 'lucide-react'
import { NotificationBell } from '@/components/notifications/NotificationBell'
import { useCreditBalance } from '@/components/credits/CreditBalanceProvider'
import { accountDisplayName } from '@/lib/clients/publisher-display-name'
import { initials } from '@/lib/format/initials'
import type { User as SupabaseUser } from '@supabase/supabase-js'

interface MissionControlHeaderProps {
  user: SupabaseUser
  publisherName?: string | null
  title?: string
  subtitle?: string
}

const creditFormatter = new Intl.NumberFormat(
  typeof navigator !== 'undefined' ? navigator.language : 'en-US'
)

export function MissionControlHeader({
  user,
  publisherName,
  title,
  subtitle,
}: MissionControlHeaderProps) {
  const router = useRouter()
  const pathname = usePathname()
  const { balance: creditBalance } = useCreditBalance()

  const displayTitle = title || (pathname === '/mission-control' ? 'Mission Control' : 'Mission Control')

  const handleLogout = async () => {
    const supabase = createClient()
    await supabase.auth.signOut()
    router.push('/auth/login')
  }

  const displayName = accountDisplayName(publisherName, user)
  const mark = initials(displayName)

  return (
    <header className="bg-card border-b border-black/10 px-4 lg:px-8 h-16 flex items-center justify-between gap-3 flex-shrink-0">
      {/* `min-w-0` so the title can actually truncate — a flex child defaults to min-content width,
          which makes `truncate` a no-op and pushes the credits pill and bell off a phone screen. */}
      <div className="min-w-0">
        <h1 className="font-display text-xl font-bold text-foreground truncate">
          {displayTitle}
        </h1>
        {/* The subtitle is context, not navigation. Below `sm` the row needs the height more. */}
        {subtitle && (
          <p className="hidden sm:block text-xs text-muted-foreground font-sans truncate">
            {subtitle}
          </p>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-3 lg:gap-5">
        <div
          className="flex items-center gap-1.5 px-3 py-1.5 bg-background rounded-lg text-xs"
          aria-label={creditBalance === null ? 'Credits loading' : `${creditBalance} credits`}
        >
          <Zap className="h-3.5 w-3.5 text-primary" />
          <span className="font-bold tabular-nums">
            {creditBalance === null ? '—' : creditFormatter.format(Math.max(0, creditBalance))}
          </span>
          <span className="text-muted-foreground text-[11px]">Credits</span>
        </div>

        <NotificationBell userId={user.id} />

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button className="focus:outline-none">
              <Avatar
                data-testid="account-avatar"
                data-initials={mark}
                className="h-9 w-9 border-2 border-gray-200"
              >
                <AvatarFallback className="bg-primary text-white text-xs font-bold">
                  {mark}
                </AvatarFallback>
              </Avatar>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuItem onClick={() => router.push('/dashboard/settings')}>
              <Settings className="h-4 w-4 mr-2" />
              Settings
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={handleLogout}>
              <LogOut className="h-4 w-4 mr-2" />
              Log out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  )
}
