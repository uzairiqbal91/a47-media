'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { PanelLeftClose, PanelLeftOpen, Zap } from 'lucide-react'
import type { User as SupabaseUser } from '@supabase/supabase-js'
import { NavSheetContent } from '@/components/dashboard/NavSheetContent'
import { DashboardAccountMenu } from '@/components/dashboard/DashboardAccountMenu'
import { useCreditBalance } from '@/components/credits/CreditBalanceProvider'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

interface DashboardNavProps {
  user: SupabaseUser
  avatarUrl?: string | null
  publisherName?: string | null
  isStaff?: boolean
  /** ENG-885: External users can access Mission Control too. */
  isExternal?: boolean
}

const SIDEBAR_STORAGE_KEY = 'a47-dashboard-sidebar-collapsed'
const creditFormatter = new Intl.NumberFormat(
  typeof navigator !== 'undefined' ? navigator.language : 'en-US'
)

function formatCredits(balance: number | null): string {
  if (balance === null) return '—'
  return creditFormatter.format(Math.max(0, balance))
}

export function DashboardNav({ user, avatarUrl, publisherName, isStaff = false, isExternal = false }: DashboardNavProps) {
  const router = useRouter()
  const { balance } = useCreditBalance()
  const [collapsed, setCollapsed] = useState(false)

  useEffect(() => {
    setCollapsed(window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === 'true')
  }, [])

  const toggleCollapsed = () => {
    setCollapsed((current) => {
      const next = !current
      window.localStorage.setItem(SIDEBAR_STORAGE_KEY, String(next))
      return next
    })
  }

  const creditLabel = balance === null ? 'Credits loading' : `${formatCredits(balance)} credits`

  const footer = (
    <div className="space-y-1 px-3 pb-3">
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            onClick={() => router.push('/dashboard/settings?tab=billing')}
            aria-label={creditLabel}
            className={cn(
              'flex min-h-11 w-full items-center gap-1 rounded-xl px-2 py-2.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-primary',
              collapsed ? 'justify-center' : 'justify-start'
            )}
          >
            <Zap className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
            {!collapsed && (
              <span className="min-w-0 truncate whitespace-nowrap tabular-nums">
                {formatCredits(balance)} Credits
              </span>
            )}
          </button>
        </TooltipTrigger>
        {collapsed && <TooltipContent side="right">{creditLabel}</TooltipContent>}
      </Tooltip>

      <div
        role="separator"
        aria-label="Credits and account divider"
        className="my-2 border-t border-border"
      />

      <div className={cn('flex', collapsed ? 'justify-center' : 'justify-start')}>
        <DashboardAccountMenu user={user} avatarUrl={avatarUrl} publisherName={publisherName} side="top" showLabel={!collapsed} />
      </div>
    </div>
  )

  return (
    <aside
      data-collapsed={collapsed}
      className={cn(
        'peer fixed inset-y-0 left-0 z-40 hidden flex-col border-r border-border bg-card transition-[width] duration-200 lg:flex',
        collapsed ? 'w-20' : 'w-48'
      )}
    >
      <NavSheetContent
        showLabels={!collapsed}
        isStaff={isStaff}
        isExternal={isExternal}
        headerAction={
          <button
            type="button"
            onClick={toggleCollapsed}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {collapsed ? (
              <PanelLeftOpen className="h-5 w-5" />
            ) : (
              <PanelLeftClose className="h-5 w-5" />
            )}
          </button>
        }
        footer={footer}
      />
    </aside>
  )
}
