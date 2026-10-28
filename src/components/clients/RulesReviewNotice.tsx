import { AlertTriangle, CheckCircle2, HelpCircle, RefreshCw } from 'lucide-react'

import {
  RULES_NEVER_REVIEWED,
  RULES_REBUILDING,
  RULES_REGENERATED_SINCE_REVIEW,
  RULES_REVIEWED_CURRENT,
  RULES_REVIEW_UNKNOWN,
  WRITING_RULES_CONFIRMED_CURRENT,
  WRITING_RULES_CONFIRMED_OLDER,
  WRITING_RULES_UNCONFIRMED,
} from '@/lib/clients/brand-setup-copy'
import type { RulesReviewState } from '@/lib/clients/rules-review-state'

/**
 * ENG-421 U4 (R15, R16 · KTD9) — the review notice for the Rules chapter and the build board.
 *
 * ONE component for both surfaces, for the same reason `GuidelineNeverApprovedBanner` was one: two
 * copies of a state description drift into saying different things about the same client.
 *
 * ─── Why it is scoped, and no longer workspace-wide ───
 *
 * The banner it replaces sat in the workspace chrome, above every tab. Under U3 every voice edit
 * inserts a fresh unreviewed rulebook version, so that banner would have been permanently lit for
 * every client whose operator maintains their voice — and a warning that is always on is a warning
 * nobody reads. It belongs beside the thing it is about.
 *
 * ─── Tone ───
 *
 * Nothing here is an alarm except `never_reviewed`, and even that leads with what is working. The
 * writer reads the latest saved rules throughout (ENG-404), so an operator who reads "not reviewed"
 * and infers "not working" would go looking for an outage that does not exist.
 */

type Tone = 'attention' | 'progress' | 'settled' | 'muted'

const TONE_CLASSES: Record<Tone, string> = {
  attention: 'border-warning/30 bg-warning/[0.08] text-warning',
  progress: 'border-sky-200 bg-sky-50 text-sky-900',
  settled: 'border-success/30 bg-success/[0.08] text-success',
  muted: 'border-border bg-muted/40 text-muted-foreground',
}

interface Line {
  tone: Tone
  text: string
  Icon: typeof AlertTriangle
}

function guidelineLine(state: RulesReviewState['guideline']): Line | null {
  switch (state.kind) {
    case 'never_reviewed':
      return { tone: 'attention', text: RULES_NEVER_REVIEWED, Icon: AlertTriangle }
    case 'rebuilding':
      return { tone: 'progress', text: RULES_REBUILDING, Icon: RefreshCw }
    case 'regenerated_since_review':
      return { tone: 'attention', text: RULES_REGENERATED_SINCE_REVIEW, Icon: RefreshCw }
    case 'reviewed_current':
      return { tone: 'settled', text: RULES_REVIEWED_CURRENT, Icon: CheckCircle2 }
    case 'unknown':
      return { tone: 'muted', text: RULES_REVIEW_UNKNOWN, Icon: HelpCircle }
    case 'absent':
      // There is no rulebook yet. The surrounding surface already says so; a second notice about
      // the review state of a document that does not exist is noise.
      return null
  }
}

function writingRulesLine(state: RulesReviewState['writingRules']): Line | null {
  switch (state.kind) {
    case 'unconfirmed':
      return { tone: 'attention', text: WRITING_RULES_UNCONFIRMED, Icon: AlertTriangle }
    case 'confirmed_older_version':
      return { tone: 'progress', text: WRITING_RULES_CONFIRMED_OLDER, Icon: RefreshCw }
    case 'confirmed_current':
      return { tone: 'settled', text: WRITING_RULES_CONFIRMED_CURRENT, Icon: CheckCircle2 }
    case 'unknown':
      return { tone: 'muted', text: RULES_REVIEW_UNKNOWN, Icon: HelpCircle }
  }
}

function NoticeLine({ line }: { line: Line }) {
  const { Icon } = line
  return (
    <div
      className={`flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 ${TONE_CLASSES[line.tone]}`}
    >
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <p className="font-sans text-sm">{line.text}</p>
    </div>
  )
}

export function RulesReviewNotice({
  state,
  className,
  /**
   * Render the writing-limits half.
   *
   * The board shows both. A surface that renders the constraints card right beside this notice can
   * turn it off rather than say the same thing twice within one screenful — the design call the
   * plan left open ("one banner or two in the Rules chapter").
   */
  includeWritingRules = true,
}: {
  state: RulesReviewState
  className?: string
  includeWritingRules?: boolean
}) {
  const lines = [
    guidelineLine(state.guideline),
    includeWritingRules ? writingRulesLine(state.writingRules) : null,
  ].filter((line): line is Line => line !== null)

  if (lines.length === 0) return null

  return (
    // `role="status"` and not `alert`: none of these interrupt anything, and R30's baseline is that
    // a state is readable as text rather than inferred from colour.
    <div role="status" className={`space-y-2 ${className ?? ''}`}>
      {lines.map((line) => (
        <NoticeLine key={line.text} line={line} />
      ))}
    </div>
  )
}
