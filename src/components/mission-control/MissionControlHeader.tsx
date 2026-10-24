'use client'

import { useRouter, usePathname } from 'next/navigation'
import { cn } from '@/lib/utils'
import { createClient } from '@/lib/supabase/client'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Settings, LogOut } from 'lucide-react'
import { NotificationBell } from '@/components/notifications/NotificationBell'
import { useCreditBalance } from '@/components/credits/CreditBalanceProvider'
import { UsageMeter } from '@/components/usage/UsageMeter'
import { accountDisplayName } from '@/lib/clients/publisher-display-name'
import { initials } from '@/lib/format/initials'
import type { User as SupabaseUser } from '@supabase/supabase-js'

interface MissionControlHeaderProps {
  user: SupabaseUser
  publisherName?: string | null
  title?: string
  subtitle?: string
  /**
   * ENG-1486 — inside the creator `AppShell`, the sidebar already carries the usage meter and the
   * account menu, so the header keeps them for phones only (below `lg`, where the nav is hidden).
   */
  inShell?: boolean
}

export function MissionControlHeader({
  user,
  publisherName,
  title,
  subtitle,
  inShell = false,
}: MissionControlHeaderProps) {
  const router = useRouter()
  const pathname = usePathname()
  const { usage } = useCreditBalance()

  const displayTitle = title || (pathname === '/mission-control' ? 'Mission Control' : 'Mission Control')

  const handleLogout = async () => {
    const supabase = createClient()
    await supabase.auth.signOut()
    router.push('/auth/login')
  }

  const displayName = accountDisplayName(publisherName, user)
  const mark = initials(displayName)

  return (
    <header className="bg-card border-b border-border px-4 lg:px-8 h-16 flex items-center justify-between gap-3 flex-shrink-0">
      {/* `min-w-0` so the title can actually truncate — a flex child defaults to min-content width,
          which makes `truncate` a no-op and pushes the usage bar and bell off a phone screen. */}
      <div className="min-w-0">
        <h1 className="type-heading-sm text-foreground truncate">
          {displayTitle}
        </h1>
        {/* The subtitle is context, not navigation. Below `sm` the row needs the height more. */}
        {subtitle && (
          <p className="hidden sm:block type-caption text-muted-foreground truncate">
            {subtitle}
          </p>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-3 lg:gap-5">
        {/* ENG-1142 (b): the weekly usage bar replaces the credit chip. */}
        <div className={cn(inShell && 'lg:hidden')}>
          <UsageMeter usage={usage} variant="inline" />
        </div>

        <NotificationBell userId={user.id} />

        <div className={cn(inShell && 'lg:hidden')}>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" aria-label="Account menu" className="rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2">
              <Avatar
                data-testid="account-avatar"
                data-initials={mark}
                className="h-9 w-9 border-2 border-border"
              >
                <AvatarFallback className="bg-primary text-primary-foreground text-xs font-semibold">
                  {mark}
                </AvatarFallback>
              </Avatar>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="theme-creator theme-a47 w-48">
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
      </div>
    </header>
  )
}
