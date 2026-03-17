'use client'

import { useState } from 'react'
import Link from 'next/link'
import { cn } from '@/lib/utils'
import {
  BarChart3,
  AlertTriangle,
  CheckCircle2,
  Send,
  Bot,
  ArrowRight,
  Plus,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { CreateWorkspaceDialog } from '@/components/workspace/CreateWorkspaceDialog'

interface WorkspaceStats {
  draft_count: number
  pending_review_count: number
  approved_count: number
  published_count: number
}

interface WorkspaceItem {
  id: string
  name: string
  slug: string
  lenses?: { id: string; name: string } | { id: string; name: string }[] | null
  workspace_content_stats?: WorkspaceStats | WorkspaceStats[] | null
}

interface LensOption {
  id: string
  name: string
}

interface BrandKitOption {
  id: string
  name: string
}

interface MissionControlDashboardProps {
  workspaces: WorkspaceItem[]
  lenses?: LensOption[]
  brandKits?: BrandKitOption[]
  showCreateDialog?: boolean
}

function getStats(ws: WorkspaceItem): WorkspaceStats {
  const stats = ws.workspace_content_stats
  if (Array.isArray(stats)) return stats[0] ?? EMPTY_STATS
  return stats ?? EMPTY_STATS
}

const EMPTY_STATS: WorkspaceStats = {
  draft_count: 0,
  pending_review_count: 0,
  approved_count: 0,
  published_count: 0,
}

function getInitials(name: string): string {
  return name
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .toUpperCase()
    .slice(0, 2)
}

const AVATAR_COLORS = [
  'bg-gradient-to-br from-primary to-pink-400',
  'bg-gradient-to-br from-purple-500 to-violet-400',
  'bg-gradient-to-br from-teal-600 to-emerald-400',
  'bg-gradient-to-br from-amber-500 to-yellow-400',
  'bg-gradient-to-br from-secondary to-slate-500',
]

export function MissionControlDashboard({
  workspaces,
  lenses = [],
  brandKits = [],
  showCreateDialog: initialShowCreate = false,
}: MissionControlDashboardProps) {
  const [createDialogOpen, setCreateDialogOpen] = useState(initialShowCreate)
  // Aggregate stats across all workspaces
  const totals = workspaces.reduce(
    (acc, ws) => {
      const s = getStats(ws)
      acc.produced += s.draft_count + s.pending_review_count + s.approved_count + s.published_count
      acc.pendingReview += s.pending_review_count
      acc.approved += s.approved_count
      acc.published += s.published_count
      return acc
    },
    { produced: 0, pendingReview: 0, approved: 0, published: 0 }
  )

  // Workspaces with pending review items
  const attentionItems = workspaces
    .filter((ws) => getStats(ws).pending_review_count > 0)
    .sort((a, b) => getStats(b).pending_review_count - getStats(a).pending_review_count)

  return (
    <div className="p-6 lg:p-8 space-y-6">
      {/* Header with Add Client button */}
      <div className="flex items-center justify-between">
        <div />
        <Button
          onClick={() => setCreateDialogOpen(true)}
          className="text-[13px]"
        >
          <Plus className="h-4 w-4 mr-1.5" />
          Add Client
        </Button>
      </div>

      {/* Stat Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          value={totals.produced}
          label="Total Produced"
          icon={<BarChart3 className="h-5 w-5 text-secondary" />}
          color="text-secondary"
        />
        <StatCard
          value={totals.pendingReview}
          label="Pending Review"
          icon={<AlertTriangle className="h-5 w-5 text-amber-600" />}
          color="text-amber-600"
          accent={totals.pendingReview > 0}
        />
        <StatCard
          value={totals.approved}
          label="Approved"
          icon={<CheckCircle2 className="h-5 w-5 text-teal-600" />}
          color="text-teal-600"
        />
        <StatCard
          value={totals.published}
          label="Published"
          icon={<Send className="h-5 w-5 text-primary" />}
          color="text-primary"
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
        {/* Needs Attention */}
        <div className="lg:col-span-3 bg-white rounded-2xl border border-black/10 shadow-sm">
          <div className="px-5 py-4 border-b border-black/10 flex items-center justify-between">
            <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-sm font-semibold flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-500" />
              Needs Attention
              {attentionItems.length > 0 && (
                <span className="bg-primary/10 text-primary text-[11px] font-semibold px-2.5 py-0.5 rounded">
                  {attentionItems.length}
                </span>
              )}
            </h3>
          </div>
          <div className="px-5 py-2">
            {attentionItems.length === 0 ? (
              <div className="py-8 text-center text-sm text-muted-foreground">
                All caught up! No items need attention.
              </div>
            ) : (
              attentionItems.map((ws, i) => {
                const s = getStats(ws)
                return (
                  <div
                    key={ws.id}
                    className="flex items-center gap-3 py-3 border-b border-black/10 last:border-b-0"
                  >
                    <div
                      className={cn(
                        'w-9 h-9 rounded-lg flex items-center justify-center text-white text-xs font-bold flex-shrink-0',
                        AVATAR_COLORS[i % AVATAR_COLORS.length]
                      )}
                    >
                      {getInitials(ws.name)}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="font-semibold text-[13px]">{ws.name}</div>
                      <div className="text-xs text-muted-foreground">
                        {s.pending_review_count} item{s.pending_review_count !== 1 ? 's' : ''} awaiting review
                      </div>
                    </div>
                    <Link
                      href={`/w/${ws.id}`}
                      className="text-[11px] font-semibold border border-black/10 px-3 py-1.5 rounded hover:bg-muted transition-colors"
                    >
                      Review
                    </Link>
                  </div>
                )
              })
            )}
          </div>
        </div>

        {/* Agent Activity */}
        <div className="lg:col-span-2 bg-white rounded-2xl border border-black/10 shadow-sm">
          <div className="px-5 py-4 border-b border-black/10 flex items-center justify-between">
            <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-sm font-semibold flex items-center gap-2">
              <Bot className="h-4 w-4" />
              Agent Activity
            </h3>
            <span className="bg-teal-600 text-white text-[10px] font-semibold px-2 py-0.5 rounded flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
              Live
            </span>
          </div>
          <div className="px-5 py-2">
            {workspaces.length === 0 ? (
              <div className="py-8 text-center text-sm text-muted-foreground">
                No workspaces yet. Create your first client workspace to get started.
              </div>
            ) : (
              workspaces.map((ws, i) => (
                <div
                  key={ws.id}
                  className="flex items-center gap-3 py-2.5 border-b border-black/10 last:border-b-0"
                >
                  <span className="w-2 h-2 rounded-full bg-blue-500 shadow-[0_0_6px_rgba(59,130,246,0.5)] flex-shrink-0" />
                  <div className="flex-1 min-w-0">
                    <div className="font-semibold text-[13px]">{ws.name}</div>
                    <div className="text-xs text-muted-foreground">
                      Idle
                    </div>
                  </div>
                  <Link
                    href={`/w/${ws.id}`}
                    className="text-muted-foreground hover:text-foreground transition-colors"
                  >
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Workspace Cards */}
      {workspaces.length > 0 && (
        <div>
          <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-sm font-semibold mb-3">
            All Workspaces
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {workspaces.map((ws, i) => {
              const s = getStats(ws)
              const total = s.draft_count + s.pending_review_count + s.approved_count + s.published_count
              return (
                <Link
                  key={ws.id}
                  href={`/w/${ws.id}`}
                  className="bg-white rounded-2xl border border-black/10 shadow-sm p-5 hover:shadow-md transition-shadow group"
                >
                  <div className="flex items-center gap-3 mb-4">
                    <div
                      className={cn(
                        'w-10 h-10 rounded-lg flex items-center justify-center text-white text-sm font-bold',
                        AVATAR_COLORS[i % AVATAR_COLORS.length]
                      )}
                    >
                      {getInitials(ws.name)}
                    </div>
                    <div>
                      <div className="font-semibold text-sm group-hover:text-primary transition-colors">
                        {ws.name}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {(Array.isArray(ws.lenses) ? ws.lenses[0]?.name : ws.lenses?.name) ?? 'No lens assigned'}
                      </div>
                    </div>
                  </div>
                  <div className="grid grid-cols-4 gap-2 text-center">
                    <div>
                      <div className="text-lg font-bold font-['Saira_Semi_Condensed',sans-serif]">{total}</div>
                      <div className="text-[10px] text-muted-foreground">Total</div>
                    </div>
                    <div>
                      <div className="text-lg font-bold font-['Saira_Semi_Condensed',sans-serif] text-amber-600">
                        {s.pending_review_count}
                      </div>
                      <div className="text-[10px] text-muted-foreground">Review</div>
                    </div>
                    <div>
                      <div className="text-lg font-bold font-['Saira_Semi_Condensed',sans-serif] text-teal-600">
                        {s.approved_count}
                      </div>
                      <div className="text-[10px] text-muted-foreground">Approved</div>
                    </div>
                    <div>
                      <div className="text-lg font-bold font-['Saira_Semi_Condensed',sans-serif] text-primary">
                        {s.published_count}
                      </div>
                      <div className="text-[10px] text-muted-foreground">Published</div>
                    </div>
                  </div>
                </Link>
              )
            })}
          </div>
        </div>
      )}

      {/* Create Workspace Dialog */}
      <CreateWorkspaceDialog
        open={createDialogOpen}
        onOpenChange={setCreateDialogOpen}
        lenses={lenses}
        brandKits={brandKits}
      />
    </div>
  )
}

function StatCard({
  value,
  label,
  icon,
  color,
  accent,
}: {
  value: number
  label: string
  icon: React.ReactNode
  color: string
  accent?: boolean
}) {
  return (
    <div
      className={cn(
        'bg-white rounded-2xl border border-black/10 shadow-sm p-5',
        accent && 'ring-1 ring-amber-200'
      )}
    >
      <div className="flex items-center justify-between mb-2">
        {icon}
      </div>
      <div className={cn('font-["Saira_Semi_Condensed",sans-serif] text-3xl font-bold', color)}>
        {value}
      </div>
      <div className="text-xs text-muted-foreground mt-1">{label}</div>
    </div>
  )
}
