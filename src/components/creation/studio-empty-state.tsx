/**
 * The empty Creations state every studio shares (ENG-1244): Image, Video, Sound scene, Voiceover and Music.
 * One layout, so the studios can't drift apart again:
 *   illustration (StudioIntro, 166 × 120, transparent) → title → one-line subtitle
 *   → starters (`children`, three in one row on desktop) → an optional outline-pill "Browse all …" action.
 * Every studio passes its starters in a StarterRow: three equal cards at STARTER_COVER_RATIO, Audio's layout.
 * (Image and Video used a masonry here, so the row's height followed each template's own ratio.)
 * The contract is written up in the A47 folder: 04_Design/handoff/studio-new-direction/README.md › Studio stage contract.
 */

import { Children, isValidElement, type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { StudioIntro } from './studio-intro'

export const STUDIO_ILLUSTRATION = {
  image: '/studio/image-studio-illustration.png',
  video: '/studio/video-studio-illustration.png',
  audio: '/studio/audio-studio-illustration.png',
} as const

export function StudioEmptyState({ studio, title, subtitle, action, children, className }: {
  studio: keyof typeof STUDIO_ILLUSTRATION
  title: string
  subtitle: string
  /** "Browse all templates" · "Browse all sounds" (Button › Outline pill). */
  action?: ReactNode
  /** The starters. Leave out when a studio has none yet (Music). */
  children?: ReactNode
  className?: string
}) {
  return (
    <div data-testid="studio-empty-state" className={cn('mx-auto flex w-full max-w-5xl flex-col items-center gap-10 py-6', className)}>
      <StudioIntro as="h1" title={title} subtitle={subtitle} illustrationSrc={STUDIO_ILLUSTRATION[studio]} />
      {children}
      {action}
    </div>
  )
}

/** The starter cover's shape in every studio: the Sound card's cover (aspect-[13/14], audio-cards.tsx). */
export const STARTER_COVER_RATIO = 13 / 14

/**
 * The starters in every studio (Image, Video, Sound scene, Voiceover): three equal columns on desktop, two on tablet,
 * one on phone. Full width on purpose: an auto-fill grid inside the centred column shrinks to its
 * content, which stacked the audio cards one per row.
 */
export function StarterRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <ul role="list" aria-label={label} className="grid w-full grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
      {Children.toArray(children).map((child, index) => (
        <li key={isValidElement(child) && child.key != null ? child.key : index} className="min-w-0">
          {child}
        </li>
      ))}
    </ul>
  )
}
