/**
 * A47 New Direction · Studio intro (Figma 26:372), the empty-Creations state (screen 05).
 * Goes to: src/components/creation/studio-intro.tsx
 * Replaces: <CreatorEmptyState kind="empty" …> inside src/components/ai-images/ImageGrid.tsx (desktop).
 *
 * Illustration 166 × 120 (object-contain) · studio name in display/lg (font/heading: Fraunces in A47)
 * · one line in body/lg, both text/on-stage. Gap 12, centred.
 * Screen 05 follows it with three Starter template cards and "Browse all templates" (Button › Outline pill);
 * that composition is in CODE.md › Image studio.
 *
 * Assets: one illustration per studio, public/studio/{image,video,audio}-studio-illustration.png: 2× (240px
 * tall) transparent PNGs exported from the illustration set (A47 folder:
 * 04_Design/prototypes/media/step/studio-states-v1/, 1448 × 1086 RGBA). Re-export from there, never crop
 * a screenshot (the old Image crop carried a black box, ENG-1244).
 */

import { cn } from '@/lib/utils'

export interface StudioIntroProps {
  /** "Image Studio" */
  title: string
  /** "Start with an idea, or make one your own." */
  subtitle: string
  /** Decorative (alt=""). Omit for no illustration (Audio Studio, AU07/AU08: none is drawn). */
  illustrationSrc?: string
  /** The studio page's heading level. Default h2 (the page's h1 is TBC: none is drawn). */
  as?: 'h1' | 'h2'
  className?: string
}

export function StudioIntro({ title, subtitle, illustrationSrc, as: Heading = 'h2', className }: StudioIntroProps) {
  return (
    <div className={cn('flex flex-col items-center gap-3 text-center', className)}>
      {illustrationSrc && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={illustrationSrc} alt="" width={166} height={120} className="h-[120px] w-[166px] object-contain" />
      )}
      <Heading className="type-display-lg text-stage-foreground">{title}</Heading>
      <p className="type-body-lg text-stage-foreground">{subtitle}</p>
    </div>
  )
}
