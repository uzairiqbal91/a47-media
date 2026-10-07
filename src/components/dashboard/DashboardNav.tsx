'use client'

import { useEffect, useState } from 'react'
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import type { User as SupabaseUser } from '@supabase/supabase-js'
import { NavSheetContent } from '@/components/dashboard/NavSheetContent'
import { DashboardAccountMenu } from '@/components/dashboard/DashboardAccountMenu'
import { useCreditBalance } from '@/components/credits/CreditBalanceProvider'
import { UsageMeter } from '@/components/usage/UsageMeter'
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

export function DashboardNav({ user, avatarUrl, publisherName, isStaff = false, isExternal = false }: DashboardNavProps) {
  const { usage } = useCreditBalance()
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

  const footer = (
    <div className="space-y-1 px-3 pb-3">
      {/* ENG-1142 (b): the weekly usage bar replaces the credit chip. */}
      <UsageMeter usage={usage} variant={collapsed ? 'compact' : 'panel'} align={collapsed ? 'center' : 'left'} />

      <div
        role="separator"
        aria-label="Usage and account divider"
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
