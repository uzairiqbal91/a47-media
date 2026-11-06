'use client'

import type { ReactNode } from 'react'
import type { User as SupabaseUser } from '@supabase/supabase-js'
import { AppShell } from '@/components/shell/app-shell'
import { AccountTrigger } from '@/components/shell/sidebar'
import { DashboardAccountMenu } from '@/components/dashboard/DashboardAccountMenu'
import { useCreditBalance } from '@/components/credits/CreditBalanceProvider'
import { UsageBanner } from '@/components/usage/UsageBanner'
import { MissionControlHeader } from './MissionControlHeader'
import { ClientsNav, type ClientsNavClient } from './ClientsNav'

/**
 * ENG-1486 — Mission Control on the creator app shell (`AppShell`, PR #1890's one sidebar), the way
 * `CreatorNewDirectionFrame` does it for the dashboard. A client component because the shell takes
 * render props, which a server layout cannot pass.
 *
 * Layout is the old one: sidebar · header · usage banner · page. What moves is only what the creator
 * shell already carries: the usage meter and the account menu live in the sidebar at `lg` and up, and
 * the header keeps them for phones (`MissionControlHeader inShell`). The Studio row, the client list
 * and Add client sit under the nav items through `renderExtra` (`ClientsNav`).
 */
export function MissionControlFrame({
  user,
  publisherName,
  isStaff,
  isExternal = false,
  clients,
  studioNewCount = 0,
  title,
  subtitle,
  banner,
  padding = 'none',
  mobileNavClearance = true,
  children,
}: {
  user: SupabaseUser
  publisherName: string | null
  isStaff: boolean
  isExternal?: boolean
  clients: ClientsNavClient[]
  studioNewCount?: number
  title?: string
  subtitle?: string
  /** Rows under the usage banner (the workspace layout's `ClientUsageBar`). */
  banner?: ReactNode
  padding?: 'default' | 'none'
  /** See `AppShellProps.mobileNavClearance`: the workspace layout clears the tab bar itself. */
  mobileNavClearance?: boolean
  children: ReactNode
}) {
  const { usage } = useCreditBalance()
  const name = publisherName || 'Account'

  return (
    <AppShell
      variant="app"
      usage={usage}
      isStaff={isStaff}
      isExternal={isExternal}
      padding={padding}
      mobileNavClearance={mobileNavClearance}
      product="mission-control"
      productSubtitle={clients.length === 1 ? '1 client' : `${clients.length} clients`}
      banner={(
        <>
          <MissionControlHeader user={user} publisherName={publisherName} title={title} subtitle={subtitle} inShell />
          {/* ENG-1142 (b): the 75% / 100% weekly usage banner. */}
          <UsageBanner />
          {banner}
        </>
      )}
      renderAccount={(layout) => (
        <DashboardAccountMenu
          user={user}
          avatarUrl={null}
          publisherName={publisherName}
          side="top"
          trigger={<AccountTrigger name={name} avatarUrl={null} showName={layout === 'sidebar'} />}
        />
      )}
      renderExtra={({ open, onNavigate }) => (
        <ClientsNav
          open={open}
          onNavigate={onNavigate}
          clients={clients}
          studioNewCount={studioNewCount}
          isExternal={isExternal}
          isStaff={isStaff}
        />
      )}
    >
      {children}
    </AppShell>
  )
}
