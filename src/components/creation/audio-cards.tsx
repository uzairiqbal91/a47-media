'use client'

/**
 * A47 New Direction · Sound card (Figma 98:1228) and Voice card (98:1272). Batch 2, AU07 / AU08.
 * Goes to: src/components/creation/audio-cards.tsx
 *
 * Sound card: the starter on the Sound scene stage. Cover (today's inspiration poster, radius/card) with a
 *   decorative wave strip · title (title/md, on-stage) · "Use this sound →" (accent/on-stage). The whole card
 *   is one button; it opens today's InspirationVariationSheet. Samples play only when asked (in the sheet).
 * Voice card: the starter on the Voiceover stage. surface/stage-raised, 1 px border/on-stage; picked =
 *   1 px accent/on-stage + a "Picked" tag. Name in heading/md (Fraunces), the voice's character in body/sm.
 *   Two buttons: the card picks the voice (aria-pressed); "Hear this voice" plays its sample.
 *   Real stock voices only (ai-voice-models.ts has 16); the Figma names Alex / Sofia were placeholders.
 *   The three starter voices show the landing's Voiceover portraits (ENG-1244, Fish); any other voice keeps
 *   the person icon.
 */

import { ArrowRight, Pause, Play, User } from 'lucide-react'
import { cn } from '@/lib/utils'
import { PlainButton } from '@/components/ui/plain-button'

const stageFocus =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stage-accent focus-visible:ring-offset-2 focus-visible:ring-offset-stage'

export function SoundCard({ title, coverSrc, onOpen, openLabel, templateId, className }: {
  title: string
  coverSrc: string
  onOpen: () => void
  /** Today's label is "Explore {title}"; kept so the old tests' names still match. */
  openLabel?: string
  /** The template preview returns focus here when it closes (data-template-id). */
  templateId?: string
  className?: string
}) {
  return (
    <PlainButton
      data-template-id={templateId}
      aria-label={openLabel ?? `Explore ${title}`}
      onClick={onOpen}
      className={cn('a47-press flex w-full flex-col gap-2 rounded-card text-left', stageFocus, className)}
    >
      <span className="relative block aspect-[13/14] w-full overflow-hidden rounded-card bg-stage-card">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={coverSrc} alt="" loading="lazy" decoding="async" className="absolute inset-0 size-full object-cover" />
        <span
          aria-hidden="true"
          className="absolute inset-x-0 bottom-0 h-10 bg-[url('/studio/wave-strip.svg')] bg-center bg-no-repeat opacity-80"
        />
      </span>
      <span className="type-title-md block truncate text-stage-foreground">{title}</span>
      <span aria-hidden="true" className="type-title-md flex items-center gap-2 text-stage-accent">
        Use this sound <ArrowRight className="size-4" strokeWidth={1.75} />
      </span>
    </PlainButton>
  )
}

/** The landing's Voiceover portraits (public/landing/studio/a1-1…3.jpg), resized to 320 px for the card. */
export const VOICE_PORTRAITS: Readonly<Record<string, string>> = {
  Maia: '/studio/voices/maia.jpg',
  Serena: '/studio/voices/serena.jpg',
  Ethan: '/studio/voices/ethan.jpg',
}

/**
 * Music starter card (ENG-1244, option A): the Sound card's layout for a starter brief. Cover with the wave
 * strip · title with its type and length tags · "Use this brief →". The whole card is one button; it fills
 * the Music panel and never generates on its own.
 */
export function MusicStarterCard({ title, coverSrc, tags, onUse, className }: {
  title: string
  coverSrc: string
  /** e.g. ["Background", "30 s"]: what the click sets in the panel. */
  tags: readonly string[]
  onUse: () => void
  className?: string
}) {
  return (
    <PlainButton
      aria-label={`Use the ${title} brief, ${tags.join(', ')}`}
      onClick={onUse}
      className={cn('a47-press flex w-full flex-col gap-2 rounded-card text-left', stageFocus, className)}
    >
      <span className="relative block aspect-[13/14] w-full overflow-hidden rounded-card bg-stage-card">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={coverSrc} alt="" loading="lazy" decoding="async" className="absolute inset-0 size-full object-cover" />
        <span
          aria-hidden="true"
          className="absolute inset-x-0 bottom-0 h-10 bg-[url('/studio/wave-strip.svg')] bg-center bg-no-repeat opacity-80"
        />
      </span>
      <span className="flex items-center justify-between gap-2">
        <span className="type-title-md truncate text-stage-foreground">{title}</span>
        <span aria-hidden="true" className="flex shrink-0 gap-1">
          {tags.map(tag => <span key={tag} className="type-label-sm rounded-pill border border-stage-border px-2 py-0.5 text-stage-muted">{tag}</span>)}
        </span>
      </span>
      <span aria-hidden="true" className="type-title-md flex items-center gap-2 text-stage-accent">
        Use this brief <ArrowRight className="size-4" strokeWidth={1.75} />
      </span>
    </PlainButton>
  )
}

export function VoiceCard({ name, descriptor, picked, onPick, onPlay, playing, className }: {
  name: string
  descriptor: string
  picked: boolean
  onPick: () => void
  /** Omit when the voice has no sample. */
  onPlay?: () => void
  playing?: boolean
  className?: string
}) {
  return (
    <div
      className={cn(
        'relative flex flex-col items-center gap-3 rounded-card border bg-stage-card px-4 pb-4 pt-6 text-center',
        picked ? 'border-stage-accent' : 'border-stage-border',
        className,
      )}
    >
      {picked && (
        <span className="type-label-sm absolute right-3 top-3 rounded-pill bg-stage-accent px-2 py-0.5 text-foreground">Picked</span>
      )}
      <PlainButton
        aria-pressed={picked}
        aria-label={`Select ${name}`}
        onClick={onPick}
        className={cn('a47-press flex w-full flex-col items-center gap-3 rounded-card', stageFocus)}
      >
        {VOICE_PORTRAITS[name] ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={VOICE_PORTRAITS[name]} alt="" loading="lazy" decoding="async" className="size-28 rounded-pill object-cover" />
        ) : (
          <span className="flex size-14 items-center justify-center rounded-pill bg-stage-control text-stage-foreground">
            <User aria-hidden="true" className="size-6" strokeWidth={1.75} />
          </span>
        )}
        <span className="type-heading-md text-stage-foreground">{name}</span>
        <span className="type-body-sm line-clamp-2 text-stage-muted">{descriptor}</span>
      </PlainButton>
      {onPlay && (
        <PlainButton
          aria-label={`${playing ? 'Pause' : 'Play'} ${name} sample`}
          onClick={onPlay}
          className={cn('a47-press type-label-md flex h-10 items-center gap-2 rounded-pill pr-3 text-stage-foreground hover-fine:bg-stage-control', stageFocus)}
        >
          <span className="flex size-10 items-center justify-center rounded-pill bg-stage-control">
            {playing ? <Pause aria-hidden="true" className="size-4" strokeWidth={1.75} /> : <Play aria-hidden="true" className="size-4" strokeWidth={1.75} />}
          </span>
          Hear this voice
        </PlainButton>
      )}
    </div>
  )
}
