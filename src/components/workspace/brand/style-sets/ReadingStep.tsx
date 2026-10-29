'use client'

import { useEffect, useState } from 'react'
import { Check, ChevronDown, ChevronLeft, Loader2 } from 'lucide-react'
import { PlainButton } from '@/components/ui/plain-button'
import { cn } from '@/lib/utils'
import type { StyleRound, StyleRoundReadingItem } from '@/lib/brand/style-set-generator'
import { STYLE_ROUND_MINUTES, styleRoundUsageLabel } from '@/lib/brand/style-set-generator'

/**
 * ENG-1544 step 2 — What we read, round 2 (Fish, 23 Oct). While the AI reads, a progress panel
 * with rotating lines, so the wait has a shape. Then two groups: "Keep this", green, what the sets
 * will carry from the example; "I don't want this", grey, what they leave out. Tapping a row flips
 * it. Green here is a status, not a second accent: it says "in". Painting, and the charge, start
 * on the button.
 *
 * The engine lists every piece of the example's text as its own leave-out (`leave:words:*`), so a
 * text-heavy carousel gave 30 grey rows that all said the same thing (Fish, 28 Oct). They show as one
 * "The example's words" row that flips all of them, with the pieces behind "Show them". Colours carry
 * a swatch. The ids sent on Paint are unchanged.
 *
 * ENG-1767 — new rounds no longer stop here: they read and paint in one go, and Customise shows the
 * progress card over the five sets. This form stays only for a round started before that, still
 * waiting on its Paint click.
 */

const READING_LINES = ['Reading your example', 'Learning its patterns', 'Matching them to your brand', 'Planning five sets']

/** `paintsNext`: the five sets start painting straight after (ENG-1767), so the wait is not "free". */
export function ReadingProgress({ paintsNext = false, className }: { paintsNext?: boolean; className?: string }) {
  const [step, setStep] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => setStep((s) => Math.min(s + 1, READING_LINES.length - 1)), 1400)
    return () => clearInterval(timer)
  }, [])
  return (
    <div className={cn('mx-auto flex w-full max-w-[880px] flex-col gap-5 rounded-lg border border-border bg-card p-8', className)} role="status" aria-live="polite" data-testid="style-set-reading-wait">
      <div className="flex items-center gap-3">
        <Loader2 className="h-5 w-5 animate-spin text-primary" aria-hidden="true" />
        <span className="font-sans text-lg font-semibold text-foreground">{READING_LINES[step]}…</span>
      </div>
      <span className="block h-1.5 overflow-hidden rounded-full bg-border" aria-hidden="true">
        <span className="block h-full bg-foreground transition-[width] duration-700" style={{ width: `${((step + 1) / (READING_LINES.length + 1)) * 100}%` }} />
      </span>
      <ol className="flex flex-wrap gap-x-6 gap-y-1 font-sans text-sm" aria-hidden="true">
        {READING_LINES.map((line, index) => (
          <li key={line} className={cn('flex items-center gap-1.5', index < step ? 'text-foreground' : index === step ? 'font-medium text-foreground' : 'text-muted-foreground')}>
            {index < step && <Check className="h-3.5 w-3.5 text-success" aria-hidden="true" />}
            {line}
          </li>
        ))}
      </ol>
      <p className="font-sans text-sm text-muted-foreground">{paintsNext ? 'The five sets start painting as soon as this is done.' : 'This takes a moment and is not charged.'}</p>
    </div>
  )
}

interface ReadingStepProps {
  round: StyleRound
  busy: boolean
  onBack: () => void
  onApprove: (picks: { keep: string[]; leaveOut: string[] }) => void
}

export function ReadingStep(props: ReadingStepProps) {
  // ENG-1766 — an approved reading (one that approved itself, or a Paint already pressed) has no form.
  if (!props.round.reading || props.round.approved) return <ReadingProgress paintsNext={props.round.approved === true} />
  // Mounted only once the reading exists, so the rows start from what was read.
  return <ReadingForm {...props} reading={props.round.reading} />
}

function ReadingForm({ round, reading, busy, onBack, onApprove }: ReadingStepProps & { reading: NonNullable<StyleRound['reading']> }) {
  // Which rows are "in": kept layout ideas, and off-brand things the person decided to keep after all.
  const [inSet, setInSet] = useState<Set<string>>(() => new Set([...reading.keep.filter((i) => i.checked), ...reading.leaveOut.filter((i) => !i.checked)].map((i) => i.id)))
  const toggle = (id: string) => setInSet((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next })
  const keepCount = reading.keep.filter((i) => inSet.has(i.id)).length

  return (
    <div className="mx-auto flex w-full max-w-[1060px] flex-col gap-5" data-testid="style-set-reading">
      <section className="flex flex-wrap items-center gap-x-6 gap-y-3 rounded-lg border border-border bg-card px-6 py-4">
        {round.reference && (
          <>
            <div className="flex gap-1.5">
              {round.reference.slides.slice(0, 6).map((slide, index) => slide.url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={slide.assetId} src={slide.url} alt={`Example slide ${index + 1}`} className="h-16 w-12 rounded border border-border object-cover" />
              ) : (
                <span key={slide.assetId} className="h-16 w-12 rounded border border-dashed border-border bg-muted/40" aria-hidden="true" />
              ))}
            </div>
            <span className="font-sans text-sm text-muted-foreground">{round.reference.name} · {round.reference.slides.length} slides</span>
          </>
        )}
        <span className="flex-1" />
        {round.brand && (
          <div className="flex items-center gap-2">
            {round.brand.colours.map((colour) => <span key={colour} className="h-6 w-6 rounded border border-border" style={{ backgroundColor: colour }} aria-label={colour} />)}
            <span className="ml-1 font-sans text-sm text-muted-foreground">{round.brand.headingFont} · {round.brand.bodyFont}</span>
          </div>
        )}
      </section>

      <div className="grid gap-5 md:grid-cols-2">
        <ReadingGroup title="Keep this" count={`${keepCount} of ${reading.keep.length}`} tone="keep" items={reading.keep} inSet={inSet} onToggle={toggle} testId="reading-keep" />
        <LeaveOutGroup items={reading.leaveOut} inSet={inSet} setInSet={setInSet} />
      </div>
      <p className="font-sans text-sm text-muted-foreground">Tap a row to change it. Green goes into every set; grey stays out.</p>

      <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3 border-t border-border pt-4">
        <button type="button" onClick={onBack} disabled={busy} className="inline-flex h-11 items-center gap-1 rounded-md border border-border bg-card px-4 font-sans text-sm font-medium text-foreground hover:border-foreground">
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          Back
        </button>
        <div className="flex flex-wrap items-center gap-4">
          <span className="font-sans text-sm text-muted-foreground">Charged when painting starts. A set that fails is refunded.</span>
          <button
            type="button"
            onClick={() => onApprove({ keep: reading.keep.filter((i) => inSet.has(i.id)).map((i) => i.id), leaveOut: reading.leaveOut.filter((i) => !inSet.has(i.id)).map((i) => i.id) })}
            disabled={busy}
            className="inline-flex h-11 items-center gap-2.5 rounded-md bg-primary px-5 font-sans text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
            data-testid="reading-paint"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            Paint 5 sets
            <span className="font-normal opacity-85">· about {round.quote.minutes || STYLE_ROUND_MINUTES} min · {styleRoundUsageLabel(round.quote.usageCents)}</span>
          </button>
        </div>
      </div>
    </div>
  )
}

function ReadingGroup({ title, count, tone, items, inSet, onToggle, testId }: {
  title: string
  count: string
  tone: 'keep' | 'drop'
  items: StyleRoundReadingItem[]
  inSet: Set<string>
  onToggle: (id: string) => void
  testId: string
}) {
  return (
    <section className="flex flex-col rounded-lg border border-border bg-card px-5 py-4" data-testid={testId}>
      <GroupHeading title={title} count={count} tone={tone} />
      {items.map((item) => (
        <ReadingRow key={item.id} on={inSet.has(item.id)} onClick={() => onToggle(item.id)}>
          {item.text}
          {item.why && <span className={inSet.has(item.id) ? 'text-muted-foreground' : ''}> · {item.why}</span>}
        </ReadingRow>
      ))}
    </section>
  )
}

const WORDS_PREFIX = 'leave:words:'
const COLOUR_PREFIX = 'leave:colour:'

function LeaveOutGroup({ items, inSet, setInSet }: {
  items: StyleRoundReadingItem[]
  inSet: Set<string>
  setInSet: (update: (prev: Set<string>) => Set<string>) => void
}) {
  const [showWords, setShowWords] = useState(false)
  const words = items.filter((i) => i.id.startsWith(WORDS_PREFIX))
  const rest = items.filter((i) => !i.id.startsWith(WORDS_PREFIX))
  // "In" means kept in the sets after all; the words row is in only when every piece is.
  const wordsOn = words.length > 0 && words.every((i) => inSet.has(i.id))
  const flipWords = () => setInSet((prev) => {
    const next = new Set(prev)
    for (const word of words) { if (wordsOn) next.delete(word.id); else next.add(word.id) }
    return next
  })
  const flip = (id: string) => setInSet((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next })
  const rows = (words.length > 0 ? 1 : 0) + rest.length
  const out = (words.length > 0 && !wordsOn ? 1 : 0) + rest.filter((i) => !inSet.has(i.id)).length

  return (
    <section className="flex flex-col rounded-lg border border-border bg-card px-5 py-4" data-testid="reading-leave-out">
      <GroupHeading title="I don’t want this" count={`${out} of ${rows}`} tone="drop" />
      {words.length > 0 && (
        <div>
          <ReadingRow on={wordsOn} onClick={flipWords} testId="reading-words">
            The example’s words <span className="text-muted-foreground">({words.length} {words.length === 1 ? 'piece' : 'pieces'} of text)</span>
            <span className={wordsOn ? 'text-muted-foreground' : ''}> · The previews use an approved piece instead.</span>
          </ReadingRow>
          <PlainButton
            aria-expanded={showWords}
            onClick={() => setShowWords((v) => !v)}
            className="ml-11 inline-flex items-center gap-1 pb-1 font-sans text-xs font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
          >
            {showWords ? 'Hide them' : 'Show them'}
            <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', showWords && 'rotate-180')} aria-hidden="true" />
          </PlainButton>
          {showWords && (
            <ul className="mb-2 ml-11 flex flex-col gap-1 border-l border-border pl-3" data-testid="reading-words-list">
              {words.map((word) => <li key={word.id} className="truncate font-sans text-xs text-muted-foreground" title={word.text}>{word.text}</li>)}
            </ul>
          )}
        </div>
      )}
      {rest.map((item) => {
        const on = inSet.has(item.id)
        const colour = item.id.startsWith(COLOUR_PREFIX) ? item.text : null
        return (
          <ReadingRow key={item.id} on={on} onClick={() => flip(item.id)}>
            {colour && <span className="mr-1.5 inline-block h-3.5 w-3.5 rounded-sm border border-border align-text-bottom" style={{ backgroundColor: colour }} aria-hidden="true" />}
            {item.text}
            {item.why && <span className={on ? 'text-muted-foreground' : ''}> · {item.why}</span>}
          </ReadingRow>
        )
      })}
    </section>
  )
}

function GroupHeading({ title, count, tone }: { title: string; count: string; tone: 'keep' | 'drop' }) {
  return (
    <div className="flex items-baseline justify-between gap-3 pb-2">
      <h2 className={cn('font-sans text-base font-semibold', tone === 'keep' ? 'text-success' : 'text-muted-foreground')}>{title}</h2>
      <span className="font-sans text-sm text-muted-foreground">{count}</span>
    </div>
  )
}

function ReadingRow({ on, onClick, testId, children }: { on: boolean; onClick: () => void; testId?: string; children: React.ReactNode }) {
  return (
    <PlainButton
      aria-pressed={on}
      onClick={onClick}
      data-testid={testId}
      className={cn(
        'flex w-full items-start gap-3 rounded-md border-l-2 px-3 py-2.5 text-left font-sans text-sm leading-snug transition-colors',
        on ? 'border-success bg-success/[0.08] text-foreground' : 'border-transparent text-muted-foreground hover:bg-muted/40',
      )}
    >
      <span className={cn('mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border', on ? 'border-success bg-success text-white' : 'border-dashed border-border')} aria-hidden="true">
        {on && <Check className="h-3 w-3" />}
      </span>
      <span>{children}</span>
    </PlainButton>
  )
}
