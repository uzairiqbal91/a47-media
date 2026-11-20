'use client'

import {
  Sparkles,
  HelpCircle,
  Settings,
  MessagesSquare,
  Lock,
  CheckCircle,
  type LucideIcon,
} from 'lucide-react'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import type { StatusMarker } from '@/lib/clients/editorial-guideline-types'

/**
 * Status marker pill (U6).
 *
 * One of seven semantic states rendered as a tiny rounded-full pill with
 * icon + label + tooltip. State is never communicated by colour alone —
 * the icon plus the label carry the meaning, and the `aria-label` mirrors
 * the tooltip prose so screen readers get the same hint a hovering user
 * gets. The container classes route through semantic tokens (amber /
 * emerald / purple / slate surfaces) — no raw hex.
 *
 * The seven states map verbatim to the U6 plan's marker → pill spec table.
 *
 * Used by `EditorialGuidelineFieldControl` to annotate every editable
 * field with provenance.
 */
export interface StatusMarkerPillProps {
  marker: StatusMarker
  fieldLabel: string
  className?: string
}

interface PillSpec {
  label: string
  icon: LucideIcon
  containerClasses: string
  tooltip: string
}

/**
 * Source-of-truth lookup table. Exported for tests so the assertions don't
 * drift from the rendered copy.
 *
 * M12 (B6 review): this is the CANONICAL source for the marker → pill UI
 * spec (label, icon, colors, tooltip). The plan doc at
 * `historical implementation record in Git`
 * carries a derived table (the "Marker → pill spec" section under U6) as
 * documentation, which may drift from this file. Treat the plan as
 * documentation and THIS file as truth — if the two disagree, the test
 * suite and rendered UI follow this constant.
 */
export const STATUS_MARKER_SPEC: Record<StatusMarker, PillSpec> = {
  INFERRED: {
    label: 'Inferred',
    icon: Sparkles,
    containerClasses: 'bg-editorial-callout text-editorial-teal border-editorial-teal/30',
    tooltip: 'AI inferred this from your inputs. Review and edit if needed.',
  },
  INFERRED_NEEDS_VALIDATION: {
    label: 'Needs validation',
    icon: HelpCircle,
    containerClasses: 'bg-warning/[0.08] text-warning border-warning/30',
    tooltip:
      'AI inferred this with low confidence. Confirm with the client during the interview.',
  },
  DEFAULT_APPLIED: {
    label: 'Default',
    icon: Settings,
    containerClasses: 'bg-slate-50 text-slate-600 border-slate-200',
    tooltip:
      'A standard A47 default was applied. Edit if this client needs something different.',
  },
  NEEDS_INTERVIEW: {
    label: 'Needs interview',
    icon: MessagesSquare,
    containerClasses: 'bg-warning/[0.08] text-warning border-warning/30',
    tooltip:
      'This field needs an answer from the client. Use Generate operational questions to surface a probe.',
  },
  NEEDS_TECH: {
    label: 'Needs tech',
    icon: Lock,
    containerClasses: 'bg-slate-50 text-slate-500 border-slate-200',
    tooltip:
      'Handled offline by the technical team. No action needed here.',
  },
  'confirmed by interview': {
    label: 'Confirmed (interview)',
    icon: CheckCircle,
    containerClasses: 'bg-success/[0.08] text-success border-success/30',
    tooltip: 'Confirmed by the client during the interview.',
  },
  'confirmed by chat check': {
    label: 'Confirmed (chat)',
    icon: CheckCircle,
    containerClasses: 'bg-success/[0.08] text-success border-success/30',
    tooltip: 'Confirmed when the brand\'s rules were checked in chat. Edit to update.',
  },
  'confirmed by AM': {
    label: 'Confirmed (AM)',
    icon: CheckCircle,
    containerClasses: 'bg-success/[0.08] text-success border-success/30',
    tooltip: 'Confirmed by the AM. Edit again to update.',
  },
}

const BASE_PILL_CLASSES =
  'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs'

export function StatusMarkerPill({
  marker,
  fieldLabel,
  className,
}: StatusMarkerPillProps) {
  const spec = STATUS_MARKER_SPEC[marker]
  const Icon = spec.icon
  const ariaLabel = `${fieldLabel} status: ${spec.tooltip}`

  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip>
        <TooltipTrigger asChild>
          <span
            role="status"
            aria-label={ariaLabel}
            className={cn(
              BASE_PILL_CLASSES,
              spec.containerClasses,
              className
            )}
          >
            <Icon className="h-3 w-3" aria-hidden="true" />
            <span>{spec.label}</span>
          </span>
        </TooltipTrigger>
        <TooltipContent className="theme-creator theme-a47">{spec.tooltip}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}
