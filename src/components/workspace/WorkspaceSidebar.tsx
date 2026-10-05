'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { cn } from '@/lib/utils'
import { A47Logo } from '@/components/brand/A47Logo'
import { DEFAULT_DASHBOARD_ROUTE } from '@/lib/dashboard/routes'
import { initials } from '@/lib/format/initials'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import {
  Clapperboard,
  House,
  HelpCircle,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Settings,
  Zap,
  type LucideIcon,
} from 'lucide-react'

interface WorkspaceListItem {
  id: string
  name: string
  slug: string
  status?: 'active' | 'idle' | 'warning' | 'error'
  pendingReviewCount?: number
}

interface WorkspaceSidebarProps {
  workspaces: WorkspaceListItem[]
  /** ENG-721: the viewer's Studio results that are ready and not yet looked at. */
  studioNewCount?: number
  /** ENG-885: Hide staff-only surfaces (Studio, Add Client) for external users. */
  isExternalUser?: boolean
}

const SIDEBAR_STORAGE_KEY = 'a47-workspace-sidebar-collapsed'

const STATUS_COLORS: Record<string, string> = {
  active: 'bg-emerald-500',
  idle: 'bg-muted-foreground',
  warning: 'bg-amber-500',
  error: 'bg-destructive',
}

function ReviewCountBadge({ count, className }: { count: number; className?: string }) {
  return (
    <span
      className={cn(
        'flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full bg-amber-500 text-[9px] font-bold text-white',
        className,
      )}
    >
      {count > 9 ? '9+' : count}
    </span>
  )
}

function RailNavLink({
  href,
  collapsed,
  active = false,
  label,
  icon: Icon,
  className,
  badgeCount = 0,
}: {
  href: string
  collapsed: boolean
  active?: boolean
  label: string
  icon: LucideIcon
  className?: string
  badgeCount?: number
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Link
          href={href}
          aria-current={active ? 'page' : undefined}
          aria-label={collapsed ? label : undefined}
          className={cn(
            'relative flex items-center rounded-lg text-[13px] font-medium transition-all',
            collapsed ? 'justify-center px-2 py-2.5' : 'gap-2.5 px-3.5 py-2.5',
            active
              ? 'bg-primary text-white'
              : 'text-white/70 hover:bg-white/10 hover:text-sidebar-foreground',
            className,
          )}
        >
          <Icon className="h-4 w-4 flex-shrink-0" aria-hidden="true" />
          {!collapsed && <span>{label}</span>}
          {badgeCount > 0 && <ReviewCountBadge count={badgeCount} className={collapsed ? 'absolute -right-1 -top-1' : 'ml-auto'} />}
        </Link>
      </TooltipTrigger>
      {collapsed && <TooltipContent side="right">{label}</TooltipContent>}
    </Tooltip>
  )
}

export function WorkspaceSidebar({ workspaces, studioNewCount = 0, isExternalUser = false }: WorkspaceSidebarProps) {
  const pathname = usePathname()
  const [collapsed, setCollapsed] = useState(false)
  const [allowWidthTransition, setAllowWidthTransition] = useState(false)

  useEffect(() => {
    setCollapsed(window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === 'true')
  }, [])

  const toggleCollapsed = () => {
    setAllowWidthTransition(true)
    setCollapsed((current) => {
      const next = !current
      window.localStorage.setItem(SIDEBAR_STORAGE_KEY, String(next))
      return next
    })
  }

  return (
    // Hidden below `lg`, where `MobileTabBar` takes its place (ENG-436). It is
    // `hidden lg:flex`, not `lg:flex` appended to `flex`: two display utilities on one element leave
    // the winner to source order in the stylesheet, which is not a rule anyone can read.
    <aside
      data-collapsed={collapsed}
      className={cn(
        'hidden lg:flex h-full flex-shrink-0 flex-col overflow-hidden border-r border-sidebar-border bg-secondary',
        allowWidthTransition && 'transition-[width] duration-200',
        collapsed ? 'w-20' : 'w-[260px]',
      )}
    >
      <TooltipProvider delayDuration={150}>
        {/* Logo */}
        <div
          className={cn(
            'flex min-h-[73px] border-b border-sidebar-border',
            collapsed
              ? 'flex-col items-center justify-center gap-1 px-2 py-3'
              : 'items-center justify-between px-3 py-5',
          )}
        >
          {/* Home, not `/mission-control`. This sidebar renders on Mission Control AND on
              every `/w/[workspaceId]` page, so linking it at Mission Control made the logo a
              no-op on the one surface with no other exit — the creator tools (Image, Video,
              Voice, Library) were unreachable without retyping the URL. `NavSheetContent`
              (the dashboard shell's sidebar) points its logo at the same constant. */}
          <Tooltip>
            <TooltipTrigger asChild>
              <Link
                href={DEFAULT_DASHBOARD_ROUTE}
                aria-label={collapsed ? 'Media Workbench' : undefined}
                className={cn('flex min-w-0 items-center', collapsed ? 'justify-center' : 'gap-3')}
              >
                <A47Logo variant="icon" className="flex-shrink-0 text-sidebar-foreground" />
                {!collapsed && (
                  <div className="overflow-hidden">
                    <h1 className="whitespace-nowrap font-display text-lg font-bold leading-tight text-sidebar-foreground">
                      Media Workbench
                    </h1>
                    <p className="whitespace-nowrap font-sans text-xs text-white/70">Content Studio</p>
                  </div>
                )}
              </Link>
            </TooltipTrigger>
            {collapsed && <TooltipContent side="right">Media Workbench</TooltipContent>}
          </Tooltip>
          <button
            type="button"
            onClick={toggleCollapsed}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg text-white/70 transition-colors hover:bg-white/10 hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {collapsed ? (
              <PanelLeftOpen className="h-5 w-5" />
            ) : (
              <PanelLeftClose className="h-5 w-5" />
            )}
          </button>
        </div>

        {/* Nav */}
        <div
          className={cn(
            'flex flex-1 flex-col gap-1 overflow-y-auto py-4',
            collapsed ? 'px-2' : 'px-3',
          )}
        >
          {/* Home — the visible route back to the creator tools. The logo above goes to the
              same place; this row exists because a logo is not a signposted exit. */}
          <RailNavLink
            href={DEFAULT_DASHBOARD_ROUTE}
            collapsed={collapsed}
            label="Home"
            icon={House}
          />

          <RailNavLink
            href="/mission-control"
            collapsed={collapsed}
            active={pathname === '/mission-control'}
            label="Mission Control"
            icon={Zap}
          />

          {/* ENG-885: Studio is staff-only, hidden for external users */}
          {!isExternalUser && (
            <RailNavLink
              href="/mission-control/studio"
              collapsed={collapsed}
              active={pathname?.startsWith('/mission-control/studio') ?? false}
              label="Studio"
              icon={Clapperboard}
              badgeCount={studioNewCount}
            />
          )}

          {collapsed ? (
            <div role="separator" aria-label="Clients" className="mx-2 my-2 border-t border-sidebar-border" />
          ) : (
            <div className="mb-1 mt-4">
              <span className="px-3.5 text-[10px] font-semibold uppercase tracking-[0.15em] text-muted-foreground">
                Clients
              </span>
            </div>
          )}

          {workspaces.map((ws) => {
            const isActive =
              pathname === `/w/${ws.id}` || pathname?.startsWith(`/w/${ws.id}/`)
            const statusColor = STATUS_COLORS[ws.status || 'idle']
            const pending = ws.pendingReviewCount ?? 0
            const showPending = pending > 0

            return (
              <Tooltip key={ws.id}>
                <TooltipTrigger asChild>
                  <Link
                    href={`/w/${ws.id}`}
                    aria-current={isActive ? 'page' : undefined}
                    aria-label={collapsed ? ws.name : undefined}
                    className={cn(
                      'flex items-center rounded-lg text-[13px] font-medium transition-all',
                      collapsed ? 'justify-center px-2 py-2.5' : 'gap-2.5 px-3.5 py-2.5',
                      isActive
                        ? 'bg-primary text-white'
                        : 'text-white/70 hover:bg-white/10 hover:text-sidebar-foreground',
                    )}
                  >
                    {collapsed ? (
                      <span className="relative flex h-8 w-8 items-center justify-center">
                        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white/15 text-[10px] font-bold leading-none text-sidebar-foreground">
                          {initials(ws.name)}
                        </span>
                        <span
                          className={cn(
                            'absolute bottom-0 right-0 h-2 w-2 rounded-full ring-2',
                            isActive ? 'ring-primary' : 'ring-secondary',
                            statusColor,
                          )}
                        />
                        {showPending && (
                          <ReviewCountBadge
                            count={pending}
                            className="absolute -right-1 -top-1 h-4 w-4 text-[8px]"
                          />
                        )}
                      </span>
                    ) : (
                      <>
                        <span className={cn('h-2 w-2 flex-shrink-0 rounded-full', statusColor)} />
                        <span className="truncate">{ws.name}</span>
                        {showPending && <ReviewCountBadge count={pending} className="ml-auto" />}
                      </>
                    )}
                  </Link>
                </TooltipTrigger>
                {collapsed && <TooltipContent side="right">{ws.name}</TooltipContent>}
              </Tooltip>
            )
          })}

          {/* ENG-885: Add Client is staff-only, hidden for external users */}
          {!isExternalUser && (
            <RailNavLink
              href="/mission-control?action=create"
              collapsed={collapsed}
              label="Add Client"
              icon={Plus}
              className="mt-1 border border-dashed border-sidebar-border text-muted-foreground hover:border-white/30 hover:text-white/70"
            />
          )}
        </div>

        {/* Bottom */}
        <div className={cn('flex flex-col gap-1 border-t border-sidebar-border py-3', collapsed ? 'px-2' : 'px-3')}>
          <RailNavLink
            href="/dashboard/settings"
            collapsed={collapsed}
            label="Settings"
            icon={Settings}
          />
          <RailNavLink
            href="/dashboard/help"
            collapsed={collapsed}
            label="Help Center"
            icon={HelpCircle}
          />
        </div>
      </TooltipProvider>
    </aside>
  )
}
