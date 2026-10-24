'use client'

import type * as React from 'react'
import { useRouter } from 'next/navigation'
import { LogOut } from 'lucide-react'
import type { User as SupabaseUser } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/client'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { accountMenuItems } from '@/lib/dashboard/nav-items'
import { accountDisplayName } from '@/lib/clients/publisher-display-name'
import { initials } from '@/lib/format/initials'
import { cn } from '@/lib/utils'

interface DashboardAccountMenuProps {
  user: SupabaseUser
  avatarUrl?: string | null
  publisherName?: string | null
  side?: 'top' | 'right' | 'bottom' | 'left'
  showLabel?: boolean
  /** Optional custom trigger (A47 New Direction sidebar avatar). Defaults to today's avatar button. */
  trigger?: React.ReactElement
}

export function DashboardAccountMenu({
  user,
  avatarUrl,
  publisherName,
  side = 'bottom',
  showLabel = false,
  trigger,
}: DashboardAccountMenuProps) {
  const router = useRouter()
  const displayName = accountDisplayName(publisherName, user)
  const mark = initials(displayName)

  const handleSignOut = async () => {
    const supabase = createClient()
    await supabase.auth.signOut()
    router.push('/')
    router.refresh()
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {trigger ?? <Button
          variant="ghost"
          className={cn(
            'h-auto min-h-11 text-muted-foreground hover:bg-muted hover:text-foreground',
            showLabel
              ? 'w-full justify-start gap-3 rounded-xl px-2 py-1'
              : 'w-11 rounded-xl p-1'
          )}
          aria-label={showLabel ? `Open account menu for ${displayName}` : 'Open account menu'}
        >
          <Avatar
            data-testid="account-avatar"
            data-avatar-url={avatarUrl || ''}
            data-initials={mark}
            className="h-9 w-9 cursor-pointer border border-border"
          >
            <AvatarImage src={avatarUrl || undefined} alt={`Profile photo for ${displayName}`} />
            <AvatarFallback className="bg-secondary text-xs font-bold text-white">
              {mark}
            </AvatarFallback>
          </Avatar>
          {showLabel && <span className="min-w-0 truncate text-sm font-medium">{displayName}</span>}
        </Button>}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        className="theme-creator w-48 rounded-lg p-1.5"
        side={side}
        sideOffset={side === 'bottom' ? 4 : 8}
        align="end"
        forceMount
      >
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
          className="text-primary focus:bg-primary/10 focus:text-primary"
        >
          <LogOut className="mr-2 h-4 w-4" />
          Log out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
