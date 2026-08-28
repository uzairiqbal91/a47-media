'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { cn } from '@/lib/utils'
import { A47Logo } from '@/components/brand/A47Logo'
import { DEFAULT_DASHBOARD_ROUTE } from '@/lib/dashboard/routes'
import { initials } from '@/lib/format/initials'
import {
  House,
  Zap,
  Plus,
  Settings,
  HelpCircle,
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
}

const STATUS_COLORS: Record<string, string> = {
  active: 'bg-emerald-500',
  idle: 'bg-muted-foreground',
  warning: 'bg-amber-500',
  error: 'bg-destructive',
}

export function WorkspaceSidebar({ workspaces }: WorkspaceSidebarProps) {
  const pathname = usePathname()

  return (
    // Hidden below `lg`, where `MobileTabBar` takes its place (ENG-436 / DESIGN.md §14). It is
    // `hidden lg:flex`, not `lg:flex` appended to `flex`: two display utilities on one element leave
    // the winner to source order in the stylesheet, which is not a rule anyone can read.
    <aside className="hidden lg:flex w-[260px] min-w-[260px] bg-secondary flex-col h-full border-r border-sidebar-border">
      {/* Logo */}
      <div className="px-6 py-5 border-b border-sidebar-border min-h-[73px] flex flex-col justify-center">
        {/* Home, not `/mission-control`. This sidebar renders on Mission Control AND on
            every `/w/[workspaceId]` page, so linking it at Mission Control made the logo a
            no-op on the one surface with no other exit — the creator tools (Image, Video,
            Voice, Library) were unreachable without retyping the URL. `NavSheetContent`
            (the dashboard shell's sidebar) points its logo at the same constant. */}
        <Link href={DEFAULT_DASHBOARD_ROUTE} className="flex items-center gap-3">
          <A47Logo variant="icon" className="text-sidebar-foreground flex-shrink-0" />
          <div className="overflow-hidden">
            <h1 className="text-sidebar-foreground font-display text-lg font-bold leading-tight whitespace-nowrap">
              Media Workbench
            </h1>
            <p className="text-white/70 text-xs font-sans whitespace-nowrap">
              Content Studio
            </p>
          </div>
        </Link>
      </div>

      {/* Nav */}
      <div className="flex-1 px-3 py-4 flex flex-col gap-1 overflow-y-auto">
        {/* Home — the visible route back to the creator tools. The logo above goes to the
            same place; this row exists because a logo is not a signposted exit. */}
        <Link
          href={DEFAULT_DASHBOARD_ROUTE}
          className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg text-[13px] font-medium text-white/70 hover:bg-white/10 hover:text-sidebar-foreground transition-all"
        >
          <House className="h-4 w-4 flex-shrink-0" />
          <span>Home</span>
        </Link>

        {/* Mission Control */}
        <Link
          href="/mission-control"
          className={cn(
            'flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg text-[13px] font-medium transition-all',
            pathname === '/mission-control'
              ? 'bg-primary text-white'
              : 'text-white/70 hover:bg-white/10 hover:text-sidebar-foreground'
          )}
        >
          <Zap className="h-4 w-4 flex-shrink-0" />
          <span>Mission Control</span>
        </Link>

        {/* Clients Section */}
        <div className="mt-4 mb-1">
          <span className="px-3.5 text-[10px] uppercase tracking-[0.15em] text-muted-foreground font-semibold">
            Clients
          </span>
        </div>

        {workspaces.map((ws) => {
          const isActive =
            pathname === `/w/${ws.id}` || pathname?.startsWith(`/w/${ws.id}/`)
          const statusColor = STATUS_COLORS[ws.status || 'idle']

          return (
            <Link
              key={ws.id}
              href={`/w/${ws.id}`}
              className={cn(
                'flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg text-[13px] font-medium transition-all',
                isActive
                  ? 'bg-primary text-white'
                  : 'text-white/70 hover:bg-white/10 hover:text-sidebar-foreground'
              )}
            >
              <span
                className={cn('w-2 h-2 rounded-full flex-shrink-0', statusColor)}
              />
              <span className="truncate">{ws.name}</span>
              {ws.pendingReviewCount != null && ws.pendingReviewCount > 0 && (
                <span className="ml-auto bg-amber-500 text-white text-[9px] font-bold w-5 h-5 rounded-full flex items-center justify-center flex-shrink-0">
                  {ws.pendingReviewCount > 9 ? '9+' : ws.pendingReviewCount}
                </span>
              )}
            </Link>
          )
        })}

        {/* Add Client */}
        <Link
          href="/mission-control?action=create"
          className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg text-[13px] text-muted-foreground border border-dashed border-sidebar-border mt-1 hover:border-white/30 hover:text-white/70 transition-colors"
        >
          <Plus className="h-4 w-4" />
          <span>Add Client</span>
        </Link>
      </div>

      {/* Bottom */}
      <div className="px-3 py-3 border-t border-sidebar-border flex flex-col gap-1">
        <Link
          href="/dashboard/settings"
          className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg text-[13px] text-white/70 hover:bg-white/10 hover:text-sidebar-foreground transition-colors"
        >
          <Settings className="h-4 w-4" />
          <span>Settings</span>
        </Link>
        <Link
          href="/dashboard/help"
          className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg text-[13px] text-white/70 hover:bg-white/10 hover:text-sidebar-foreground transition-colors"
        >
          <HelpCircle className="h-4 w-4" />
          <span>Help</span>
        </Link>
      </div>
    </aside>
  )
}
