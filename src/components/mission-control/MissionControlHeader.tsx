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
import type { User as SupabaseUser } from '@supabase/supabase-js'

interface MissionControlHeaderProps {
  user: SupabaseUser
  creditBalance?: number | null
  title?: string
  subtitle?: string
}

export function MissionControlHeader({
  user,
  creditBalance,
  title,
  subtitle,
}: MissionControlHeaderProps) {
  const router = useRouter()
  const pathname = usePathname()

  const displayTitle = title || (pathname === '/mission-control' ? 'Mission Control' : 'Mission Control')

  const handleLogout = async () => {
    const supabase = createClient()
    await supabase.auth.signOut()
    router.push('/auth/login')
  }

  const initials = user.email
    ? user.email.slice(0, 2).toUpperCase()
    : 'U'

  return (
    <header className="bg-white border-b border-black/10 px-8 h-16 flex items-center justify-between flex-shrink-0">
      <div>
        <h1 className="font-['Saira_Semi_Condensed',sans-serif] text-xl font-bold text-foreground">
          {displayTitle}
        </h1>
        {subtitle && (
          <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">
            {subtitle}
          </p>
        )}
      </div>

      <div className="flex items-center gap-5">
        {/* Credits */}
        {creditBalance !== null && creditBalance !== undefined && (
          <div className="flex items-center gap-1.5 px-3 py-1.5 bg-[#F5F6FC] rounded-lg text-xs">
            <Zap className="h-3.5 w-3.5 text-primary" />
            <span className="font-bold">{creditBalance}</span>
            <span className="text-muted-foreground text-[11px]">Credits</span>
          </div>
        )}

        {/* Notifications */}
        <NotificationBell />

        {/* User Menu */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button className="focus:outline-none">
              <Avatar className="h-9 w-9 border-2 border-gray-200">
                <AvatarFallback className="bg-gradient-to-br from-primary to-purple-500 text-white text-xs font-bold">
                  {initials}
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
