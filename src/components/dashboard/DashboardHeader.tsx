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
import { Bell, Settings, User, LogOut, Zap, Eye, Menu } from 'lucide-react'
import type { User as SupabaseUser } from '@supabase/supabase-js'

interface DashboardHeaderProps {
  user: SupabaseUser
}

const PAGE_TITLES: Record<string, string> = {
  '/dashboard': 'Dashboard',
  '/dashboard/create': 'Create Content',
  '/dashboard/library': 'My Library',
  '/dashboard/lens': 'House Lens',
  '/dashboard/templates': 'Templates',
  '/dashboard/settings': 'Settings',
  '/dashboard/articles': 'Sources',
  '/dashboard/automations': 'Schedule & Automate',
  '/dashboard/analytics': 'Analytics',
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

  const displayName = user.user_metadata?.display_name || user.email?.split('@')[0] || 'User'
  const initials = displayName.slice(0, 2).toUpperCase()

  const handleSignOut = async () => {
    const supabase = createClient()
    await supabase.auth.signOut()
    router.push('/')
    router.refresh()
  }

  return (
    <header className="sticky top-0 z-30 bg-white border-b border-gray-200 px-4 lg:px-8 py-4">
      <div className="flex items-center justify-between">
        {/* Page Title */}
        <h2 className="text-xl font-['Saira_Semi_Condensed',sans-serif] font-bold text-[#0A0A0A]">
          {pageTitle}
        </h2>

        {/* Right Section */}
        <div className="flex items-center gap-3">
          {/* Header Metrics */}
          <div className="hidden sm:flex items-center gap-3 lg:gap-4">
            <button
              onClick={() => router.push('/dashboard/settings')}
              className="flex items-center gap-1.5 text-gray-500 hover:text-[#FF3C51] transition-colors cursor-pointer"
            >
              <Zap className="h-3.5 w-3.5" />
              <span className="text-xs font-semibold tabular-nums">50</span>
              <span className="hidden md:inline text-[11px] text-gray-400 font-medium">Credits</span>
            </button>
            <button
              onClick={() => router.push('/dashboard/lens')}
              className="flex items-center gap-1.5 text-gray-500 hover:text-[#FF3C51] transition-colors cursor-pointer"
            >
              <Eye className="h-3.5 w-3.5" />
              <span className="text-xs font-semibold tabular-nums">0</span>
              <span className="hidden md:inline text-[11px] text-gray-400 font-medium">Lenses</span>
            </button>
          </div>

          {/* Separator */}
          <div className="hidden sm:block h-5 w-px bg-gray-200" />

          {/* Notification Bell */}
          <Button
            variant="ghost"
            size="icon"
            className="relative text-gray-700 hover:bg-[#FF3C51] hover:text-white transition-colors group"
            aria-label="Notifications"
          >
            <Bell className="h-5 w-5" />
            <span className="absolute top-1 right-1 h-2 w-2 bg-[#FF3C51] rounded-full border-2 border-white group-hover:bg-white group-hover:border-[#FF3C51]" />
          </Button>

          {/* Avatar Dropdown */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" className="relative h-9 w-9 rounded-full p-0">
                <Avatar className="h-9 w-9 cursor-pointer border border-gray-200">
                  <AvatarFallback className="bg-[#12122E] text-white text-xs font-bold">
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
                className="text-[#FF3C51] focus:text-[#FF3C51] focus:bg-[#FF3C51]/10"
              >
                <LogOut className="mr-2 h-4 w-4" />
                Log out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </header>
  )
}
