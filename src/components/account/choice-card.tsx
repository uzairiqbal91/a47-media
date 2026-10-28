'use client'

/**
 * A47 New Direction · Choice card (Figma 87:1149: State = Default / Selected × Layout = Card / Compact). Batch 2.
 * Goes to: src/components/account/choice-card.tsx
 * Used by: onboarding O1 (Card, with a real A47 output) and Settings › Preferences (Compact).
 *
 * A radio in a radiogroup (use-radio-group.ts): one tab stop, arrows move, Space / Enter picks.
 *   default  surface/panel, 1 px border/default (the card's content identifies it, so no 3:1 outline needed).
 *   picked   accent/wash + 1 px accent/brand (7.6:1) + the filled check (action/primary).
 * Card: cover 4:3 (decorative) · icon + title (title/lg) · line (body/sm, muted) · check.
 * Compact: icon · title (title/md) + line · check, one row.
 */

import type { KeyboardEvent, Ref } from 'react'
import { Check, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { PlainButton } from '@/components/ui/plain-button'

export interface ChoiceCardProps {
  title: string
  line: string
  icon: LucideIcon
  picked: boolean
  layout?: 'card' | 'compact'
  /** Card layout only. Decorative (alt=""). */
  coverSrc?: string
  /** Spread from useRadioGroup().getRadioProps(value). */
  radioProps: {
    type: 'button'
    role: 'radio'
    'aria-checked': boolean
    tabIndex: number
    ref: Ref<HTMLButtonElement>
    onClick: () => void
    onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void
  }
  className?: string
}

export function ChoiceCard({ title, line, icon: Icon, picked, layout = 'card', coverSrc, radioProps, className }: ChoiceCardProps) {
  const check = (
    <span
      aria-hidden="true"
      className={cn(
        'flex size-6 shrink-0 items-center justify-center rounded-pill border',
        picked ? 'border-primary-dark bg-primary-dark text-primary-foreground' : 'border-input bg-card',
      )}
    >
      {picked && <Check className="size-4" strokeWidth={2} />}
    </span>
  )
  return (
    <PlainButton
      {...radioProps}
      className={cn(
        'a47-press flex w-full overflow-hidden rounded-card border text-left',
        picked ? 'border-primary bg-accent' : 'border-border bg-card hover-fine:bg-muted',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
        layout === 'card' ? 'flex-col' : 'items-center gap-4 p-4',
        className,
      )}
    >
      {layout === 'card' ? (
        <>
          <span className="relative block aspect-[4/3] w-full bg-muted">
            {coverSrc && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={coverSrc} alt="" className="absolute inset-0 size-full object-cover" />
            )}
          </span>
          <span className="flex items-start gap-3 p-5">
            <span className="min-w-0 flex-1">
              <span className="type-title-lg flex items-center gap-2 text-foreground">
                <Icon aria-hidden="true" className={cn('size-5', picked ? 'text-primary' : 'text-muted-foreground')} strokeWidth={1.75} />
                {title}
              </span>
              <span className="type-body-sm mt-1 block text-muted-foreground">{line}</span>
            </span>
            {check}
          </span>
        </>
      ) : (
        <>
          <Icon aria-hidden="true" className={cn('size-6 shrink-0', picked ? 'text-primary' : 'text-muted-foreground')} strokeWidth={1.75} />
          <span className="min-w-0 flex-1">
            <span className="type-title-md block text-foreground">{title}</span>
            <span className="type-body-sm block text-muted-foreground">{line}</span>
          </span>
          {check}
        </>
      )}
    </PlainButton>
  )
}
