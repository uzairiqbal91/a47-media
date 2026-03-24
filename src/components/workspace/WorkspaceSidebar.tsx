'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { cn } from '@/lib/utils'
import { A47Logo } from '@/components/brand/A47Logo'
import {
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
  active: 'bg-emerald-500 shadow-[0_0_6px_rgba(16,185,129,0.5)]',
  idle: 'bg-blue-500 shadow-[0_0_6px_rgba(59,130,246,0.5)]',
  warning: 'bg-amber-500 shadow-[0_0_6px_rgba(245,158,11,0.5)]',
  error: 'bg-red-500 shadow-[0_0_6px_rgba(239,68,68,0.5)]',
}

function getInitials(name: string): string {
  return name
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .toUpperCase()
    .slice(0, 2)
}

export function WorkspaceSidebar({ workspaces }: WorkspaceSidebarProps) {
  const pathname = usePathname()

  return (
    <aside className="w-[260px] min-w-[260px] bg-secondary flex flex-col h-full border-r border-[#393B54]">
      {/* Logo */}
      <div className="px-6 py-5 border-b border-[#393B54] min-h-[73px] flex flex-col justify-center">
        <Link href="/mission-control" className="flex items-center gap-3">
          <A47Logo variant="icon" className="text-[#F5F6FC] flex-shrink-0" />
          <div className="overflow-hidden">
            <h1 className="text-[#F5F6FC] font-['Saira_Semi_Condensed',sans-serif] text-lg font-bold leading-tight whitespace-nowrap">
              Media Workbench
            </h1>
            <p className="text-[#DDE0E3] text-xs font-['Montserrat',sans-serif] whitespace-nowrap">
              Content Studio
            </p>
          </div>
        </Link>
      </div>

      {/* Nav */}
      <div className="flex-1 px-3 py-4 flex flex-col gap-1 overflow-y-auto">
        {/* Mission Control */}
        <Link
          href="/mission-control"
          className={cn(
            'flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg text-[13px] font-medium transition-all',
            pathname === '/mission-control'
              ? 'bg-primary text-white shadow-lg shadow-primary/30'
              : 'text-[#DDE0E3] hover:bg-[#1C1C47] hover:text-[#F5F6FC]'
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
                  ? 'bg-primary text-white shadow-lg shadow-primary/30'
                  : 'text-[#DDE0E3] hover:bg-[#1C1C47] hover:text-[#F5F6FC]'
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
          className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg text-[13px] text-muted-foreground border border-dashed border-[#393B54] mt-1 hover:border-[#DDE0E3] hover:text-[#DDE0E3] transition-colors"
        >
          <Plus className="h-4 w-4" />
          <span>Add Client</span>
        </Link>
      </div>

      {/* Bottom */}
      <div className="px-3 py-3 border-t border-[#393B54] flex flex-col gap-1">
        <Link
          href="/dashboard/settings"
          className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg text-[13px] text-[#DDE0E3] hover:bg-[#1C1C47] hover:text-[#F5F6FC] transition-colors"
        >
          <Settings className="h-4 w-4" />
          <span>Settings</span>
        </Link>
        <Link
          href="/dashboard/help"
          className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg text-[13px] text-[#DDE0E3] hover:bg-[#1C1C47] hover:text-[#F5F6FC] transition-colors"
        >
          <HelpCircle className="h-4 w-4" />
          <span>Help</span>
        </Link>
      </div>
    </aside>
  )
}
