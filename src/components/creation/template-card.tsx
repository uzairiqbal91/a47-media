'use client'

/**
 * A47 New Direction · Template card (Figma 26:404: Kind = Starter / Library). Recipes, ticket 94.
 * Goes to: src/components/creation/template-card.tsx
 * New: today's studios have no template cards (the Home InspirationGallery is the closest relative).
 *
 * surface/stage-raised card, 1 px border/on-stage, radius/card, clipped.
 *   Starter (05, three under the Studio intro): cover 274 × 180 · title (title/lg) · one line (body/md,
 *     text/on-stage-muted, 2 lines max) · "View template →" (title/md, accent/on-stage; "Create this style" since 6 Oct, Fish). Body 16 / 16 / 24.
 *   Library (06, Template Library tab): cover 220 × 246 · title · "View template →". Body 16.
 * Covers keep the drawn ratios and scale with the grid cell (StageGrid, min 240).
 * The WHOLE card is the link/button (Figma); "View template →" is the visible cue, not a second target.
 * Click opens the template preview: "Video 03 pattern, next batch" (README). Pass `href` or `onOpen`.
 *
 * States: press .97; focus = 2 px accent/on-stage ring, 2 px gap. TBC: hover (none drawn).
 * Missing cover: surface/stage-raised with Icon/image centred in text/on-stage-muted (README › Edge cases).
 * TBC (Fish): in screen 06 the fixed 330 px card clips "View template"; here the card grows to fit instead.
 * TBC: Library cards' "type · output · variations" line (Figma description) is not drawn, so not built.
 */

import type { ReactNode } from 'react'
import Link from 'next/link'
import { ArrowRight, ImageIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

export type TemplateCardKind = 'starter' | 'library'

export interface TemplateCardProps {
  kind: TemplateCardKind
  title: string
  /** Starter only: one line, clamps to 2. */
  detail?: string
  coverSrc?: string | null
  /** Whole-card link. Use this or onOpen. */
  href?: string
  onOpen?: () => void
  linkLabel?: string
  /** Rendered as data-template-id, so a template preview can hand focus back to this card. */
  templateId?: string
  className?: string
}

export function TemplateCard({ kind, title, detail, coverSrc, href, onOpen, linkLabel = 'Create this style', templateId, className }: TemplateCardProps) {
  const starter = kind === 'starter'
  const classes = cn(
    'a47-press group flex w-full flex-col overflow-hidden rounded-card border border-stage-border bg-stage-card text-left',
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stage-accent focus-visible:ring-offset-2 focus-visible:ring-offset-stage',
    className,
  )

  const content: ReactNode = (
    <>
      <span className={cn('relative block w-full bg-stage-card', starter ? 'aspect-[274/180]' : 'aspect-[220/246]')}>
        {coverSrc ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={coverSrc} alt="" loading="lazy" decoding="async" className="absolute inset-0 size-full object-cover" />
        ) : (
          <span className="absolute inset-0 flex items-center justify-center text-stage-muted">
            <ImageIcon aria-hidden="true" className="size-6" strokeWidth={1.75} />
          </span>
        )}
      </span>
      <span className={cn('flex w-full flex-col gap-2 px-4 pt-4', starter ? 'pb-6' : 'pb-4')}>
        <span className="type-title-lg truncate text-stage-foreground">{title}</span>
        {starter && detail && <span className="type-body-md line-clamp-2 text-stage-muted">{detail}</span>}
        <span className="type-title-md flex h-6 items-center gap-2 text-stage-accent">
          {linkLabel}
          <ArrowRight aria-hidden="true" className="size-[18px]" strokeWidth={1.75} />
        </span>
      </span>
    </>
  )

  if (href) {
    return (
      <Link href={href} data-template-id={templateId} className={classes}>
        {content}
      </Link>
    )
  }
  return (
    <button type="button" onClick={onOpen} data-template-id={templateId} className={classes}>
      {content}
    </button>
  )
}
