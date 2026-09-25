/**
 * A47 New Direction · Studio shell body (Figma template 28:2 minus the Rail, which AppShell renders):
 * the white create panel on the left and the charcoal stage on the right.
 * Goes to: src/components/shell/studio-shell.tsx
 * Replaces: the desktop branch of src/components/ai-images/AiImageStudio.tsx (the two rounded cards
 *           "Image creation controls" / "Image creations library"). Same for AiVideoStudio / audio later.
 *
 * Create panel: 432 wide, surface/panel, padding 24, gap 24 (README › Layout). It scrolls on its own.
 *   TBC: today's ImagePromptBar pins Generate below a scrolling area; the Figma panel just flows
 *   (Generate at y 596). Keep today's pinning until Fish says otherwise.
 * Stage: fills the rest (920 at 1440), padding top 32, sides 16 (Fish's v2 values). Surface =
 *   `.stage-surface` (theme-creator.css): surface/stage + dots + Fish's texture at 20%, all tokens.
 *   Put <StageHeader> and <StagePanel>s from stage-header.tsx inside it.
 *
 * Below 1024 this renders nothing (`hidden lg:flex`), same guard as AiImageStudio's desktop branch;
 * the studio's existing phone branch (useIsPhoneViewport) stays as it is.
 * At 1024–1279 the panel stays 432 and the stage grid drops to 2-up by itself (StageGrid, min 240).
 */

import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export interface StudioShellProps {
  /** The create panel: media tabs → model → prompt → options → Generate (focus order, README › A11y). */
  panel: ReactNode
  /** <Tabs> with <StageHeader> + <StagePanel>s. */
  stage: ReactNode
  /** e.g. "Image creation controls" (today's label, kept for the tests). */
  panelLabel: string
  /** e.g. "Image creations library" (today's label, kept for the tests). */
  stageLabel: string
  className?: string
  /**
   * Phone/tablet: stack the panel over the stage instead of hiding both.
   * Default stays desktop-only so today's phone studio branch is unchanged.
   */
  responsive?: boolean
}

export function StudioShell({ panel, stage, panelLabel, stageLabel, className, responsive = false }: StudioShellProps) {
  return (
    <div className={cn(
      responsive ? 'flex h-full min-h-0 w-full flex-col lg:flex-row' : 'hidden h-full min-h-0 w-full lg:flex',
      className,
    )}>
      <section
        aria-label={panelLabel}
        className={cn(
          'flex shrink-0 flex-col gap-6 overflow-y-auto bg-card p-6',
          responsive ? 'max-h-[70vh] w-full lg:h-full lg:max-h-none lg:w-[432px]' : 'w-[432px]',
        )}
      >
        {panel}
      </section>
      <section aria-label={stageLabel} className="stage-surface flex min-h-[28rem] min-w-0 flex-1 flex-col overflow-hidden px-4 pt-8 lg:min-h-0">
        {stage}
      </section>
    </div>
  )
}
