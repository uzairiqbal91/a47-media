/**
 * A47 New Direction · Section header (Figma 26:446: Kind = Eyebrow / Heading), on the stage.
 * Goes to: src/components/home/section-header.tsx
 * New (today's Home has CreatorPageHeader, a page title, not section heads).
 *
 * Title + an optional section link, bottom hairline border/on-stage, 12 below.
 *   heading  heading/md (font/heading: Fraunces in A47), aligned to the bottom. Both Home sections use this
 *            ("A good place to start", "UGC"): critique 25 Sep, one style for both.
 *   eyebrow  eyebrow style (Inter 600, 13, uppercase, 8%), centred. For small sub-sections.
 * The link is grey on purpose (label/md, text/on-stage-muted + 16 px →): "rust = a card's own action,
 * grey = a section link" (Figma). It goes to the full list (Explore, when it ships).
 * TBC: link hover (none drawn); the link's target while Explore is off.
 */

import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { cn } from '@/lib/utils'

export interface SectionHeaderProps {
  kind?: 'heading' | 'eyebrow'
  title: string
  /** "Browse all" / "View all". */
  action?: { label: string; href: string }
  as?: 'h2' | 'h3'
  id?: string
  className?: string
}

export function SectionHeader({ kind = 'heading', title, action, as: Heading = 'h2', id, className }: SectionHeaderProps) {
  const isHeading = kind === 'heading'
  return (
    <div className={cn('flex justify-between gap-4 border-b border-stage-border pb-3', isHeading ? 'items-end' : 'items-center', className)}>
      <Heading id={id} className={cn(isHeading ? 'type-heading-md' : 'type-eyebrow', 'text-stage-foreground')}>
        {title}
      </Heading>
      {action && (
        <Link
          href={action.href}
          aria-label={`${action.label}, ${title}`}
          className={cn(
            'a47-press type-label-md flex shrink-0 items-center gap-1 rounded-control text-stage-muted',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stage-accent focus-visible:ring-offset-2 focus-visible:ring-offset-stage',
          )}
        >
          {action.label}
          <ArrowRight aria-hidden="true" className="size-4" strokeWidth={1.75} />
        </Link>
      )}
    </div>
  )
}
