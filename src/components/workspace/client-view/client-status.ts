import { AlertTriangle, CheckCircle2, Clock, PencilLine, CircleDashed, type LucideIcon } from 'lucide-react'

/** Every state a post can show in the client view. `changes` is a rejected piece (request changes). */
export type ClientPostStatus = 'planned' | 'awaiting' | 'changes' | 'scheduled' | 'published' | 'failed'

interface StatusStyle {
  label: string
  icon: LucideIcon
  /** Chip colours from the existing Tailwind palette; no new token layer (DESIGN.md). */
  chip: string
}

export const CLIENT_STATUS: Record<ClientPostStatus, StatusStyle> = {
  planned: { label: 'Planned', icon: CircleDashed, chip: 'bg-muted text-foreground border-foreground/15' },
  awaiting: { label: 'Awaiting approval', icon: Clock, chip: 'bg-amber-100 text-amber-900 border-amber-900/25' },
  changes: { label: 'Changes requested', icon: PencilLine, chip: 'bg-muted text-foreground border-foreground/20' },
  scheduled: { label: 'Scheduled', icon: Clock, chip: 'bg-slate-100 text-slate-700 border-slate-700/25' },
  published: { label: 'Published', icon: CheckCircle2, chip: 'bg-emerald-50 text-emerald-800 border-emerald-800/25' },
  failed: { label: 'Failed', icon: AlertTriangle, chip: 'bg-destructive/10 text-destructive border-destructive/30' },
}

/** Maps a `content_outputs.review_status` to the client view's status. */
export function statusFromReview(reviewStatus: string | null | undefined): ClientPostStatus {
  switch (reviewStatus) {
    case 'approved':
      return 'scheduled'
    case 'published':
      return 'published'
    case 'rejected':
      return 'changes'
    default:
      return 'awaiting'
  }
}
