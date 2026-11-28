'use client'

import { useEffect, useState } from 'react'
import { Check, ChevronDown, Loader2 } from 'lucide-react'
import { PlainButton } from '@/components/ui/plain-button'
import { cn } from '@/lib/utils'
import type { StyleVariationLetter } from '@/lib/brand/style-generations'
import type { StyleRound, StyleRoundReadingItem, StyleRoundVariation } from '@/lib/brand/style-set-generator'
import { failedSetLine, isChargeUnderReview, paintingVersion, readyCount, slideLogoWarning, slideReadabilityWarning, slideWordWarning, styleRoundEtaLabel } from '@/lib/brand/style-set-generator'
import { UNSAVED_LETTER_NOTE } from '@/lib/brand/style-generation-contract'
import { RefineDeck, type DraftNote, type RefineActions } from './RefineDeck'
import { ReadingProgress } from './ReadingStep'

/**
 * ENG-1544 step 3 — Customise, round 2 (Fish, 23 Oct): five named sets in a row, no letters and no
 * "closest to your example" axis. Tap a cover and that set opens large below with its four slides
 * and Pick. Covers fill in as each set finishes; a painting set shows which slide it is on; a failed
 * set says why and, when its charge is settled either way and the round is still open, offers to try
 * again in its own place.
 *
 * ENG-1562 — with `refine`, the open set takes notes and versions (Fish's pick A, `RefineDeck`); Pick
 * saves the version in use and waits while a new one paints.
 *
 * ENG-1767 (Fish's pick A, 29 Oct) — Start goes straight here. While the example is read, the reading
 * card sits over the five placeholders; once painting starts they fill in as before. Under the covers,
 * a collapsed "What we kept from your example" shows what the sets carry and leave out, read only:
 * changes after painting are notes on a set.
 */
export function CustomiseStep({
  round,
  busyLetters,
  onRetry,
  onPick,
  refine,
}: {
  round: StyleRound
  busyLetters: ReadonlySet<StyleVariationLetter>
  onRetry: (letter: StyleVariationLetter) => void
  onPick: (variation: StyleRoundVariation) => void
  /** Notes and versions on the open set. Left out, the set shows its slides only. */
  refine?: RefineActions
}) {
  const ready = readyCount(round)
  const total = round.variations.length
  const firstReady = round.variations.find((v) => v.status === 'ready')?.letter ?? null
  const [selected, setSelected] = useState<StyleVariationLetter | null>(firstReady)
  const [touched, setTouched] = useState(false)
  useEffect(() => {
    if (!touched && firstReady && selected === null) setSelected(firstReady)
  }, [firstReady, selected, touched])
  const chosen = round.variations.find((v) => v.letter === selected) ?? null
  const [drafts, setDrafts] = useState<Record<string, DraftNote[]>>({})
  // A set still on its first paint (or a plain retry) shows its slides filling in, not the notes deck.
  const refining = Boolean(refine && chosen?.versions?.some((item) => item.status === 'ready'))
  const chosenPainting = chosen ? paintingVersion(chosen.versions ?? []) : null
  const reading = round.mode !== 'trends' && round.stage === 'reading'

  return (
    <div className="mx-auto flex w-full max-w-[1060px] flex-col gap-5" data-testid="style-set-customise">
      <div role="status" className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 className="font-sans text-base font-semibold text-foreground">Pick the set that feels most like you</h2>
        <span className="flex-1" />
        <span className="block h-1.5 w-[120px] overflow-hidden rounded-full bg-border" aria-hidden="true">
          <span className="block h-full bg-foreground transition-[width]" style={{ width: `${total > 0 ? (ready / total) * 100 : 0}%` }} />
        </span>
        {/* ENG-1565 — a trends round comes here before its sets exist (the formats are still being drawn). */}
        <span className="font-sans text-sm font-medium text-foreground">{total > 0 ? `${ready} of ${total} ready` : 'Getting your 5 sets ready'}</span>
        {round.stage === 'painting' && round.eta && <span className="font-sans text-sm text-muted-foreground">{styleRoundEtaLabel(round.eta.secondsLeft)} · you can leave this page</span>}
      </div>

      {/* ENG-2419 — unsaved letters are removed 30 days after the round's last activity. */}
      {round.status !== 'running' && round.variations.some((variation) => !variation.adoptedReferenceSetId && !variation.removed) && (
        <p className="m-0 font-sans text-sm text-muted-foreground" data-testid="unsaved-letter-note">{UNSAVED_LETTER_NOTE}</p>
      )}

      {reading && <ReadingProgress paintsNext={round.approved === true} className="max-w-none p-6" />}

      <div role="radiogroup" aria-label="Sets" className="grid grid-cols-5 gap-4">
        {total === 0 && Array.from({ length: 5 }, (_, n) => (
          <span key={n} aria-hidden="true" className="aspect-[3/4] w-full animate-pulse rounded-md border border-dashed border-border bg-muted/40 motion-reduce:animate-none" data-testid="set-placeholder" />
        ))}
        {round.variations.map((variation) => {
          const cover = variation.slides[0]?.url ?? null
          const isSelected = variation.letter === selected
          const failed = variation.status === 'failed'
          return (
            <div key={variation.letter} className="flex flex-col gap-2" data-testid={`set-${variation.letter}`} data-status={variation.status}>
              {failed ? (
                <span className="flex aspect-[3/4] w-full flex-col items-center justify-center gap-2.5 rounded-md border border-border bg-card p-3 text-center">
                  <span className="font-sans text-sm leading-snug text-muted-foreground" data-testid={`set-${variation.letter}-reason`}>{failedSetLine(variation)}</span>
                  {variation.error && !variation.removed && isChargeUnderReview(variation) && (
                    <span className="font-sans text-xs leading-snug text-muted-foreground">The A47 team is checking this set’s charge.</span>
                  )}
                  {round.status !== 'failed' && !variation.removed && !isChargeUnderReview(variation) && (
                    <button
                      type="button"
                      onClick={() => onRetry(variation.letter)}
                      disabled={busyLetters.has(variation.letter)}
                      className="inline-flex h-[34px] items-center gap-1.5 rounded-md border border-border bg-card px-3 font-sans text-sm font-medium text-foreground hover:border-foreground disabled:opacity-50"
                    >
                      {busyLetters.has(variation.letter) && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                      Try again
                    </button>
                  )}
                </span>
              ) : (
                <button
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  aria-label={variation.name}
                  disabled={!cover}
                  onClick={() => { setSelected(variation.letter); setTouched(true) }}
                  className={cn('relative block aspect-[3/4] w-full overflow-hidden rounded-md border border-border bg-muted text-left', isSelected && 'outline outline-2 outline-offset-2 outline-primary', cover && !isSelected && 'hover:outline hover:outline-2 hover:outline-offset-2 hover:outline-border')}
                >
                  {cover ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={cover} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <span className="flex h-full w-full items-center justify-center font-sans text-sm text-muted-foreground">{variation.status === 'painting' ? 'Painting the cover' : 'Waiting'}</span>
                  )}
                  {variation.status === 'painting' && (
                    <span className="absolute inset-x-0 bottom-0 flex flex-col gap-1.5 bg-card/95 px-2.5 py-2 font-sans text-xs font-medium text-foreground">
                      Painting slide {Math.min(variation.progress.done + 1, variation.progress.total)} of {variation.progress.total}
                      <span className="block h-[3px] overflow-hidden rounded-full bg-border"><span className="block h-full bg-foreground" style={{ width: `${(variation.progress.done / variation.progress.total) * 100}%` }} /></span>
                    </span>
                  )}
                </button>
              )}
              <span className={cn('font-sans text-sm font-semibold', failed ? 'text-muted-foreground' : isSelected ? 'text-primary' : 'text-foreground')}>{variation.name}</span>
            </div>
          )
        })}
      </div>

      {round.mode !== 'trends' && round.reading && <WhatWeKept reading={round.reading} />}

      {chosen ? (
        <section className="flex flex-col gap-4 rounded-lg border border-border bg-card p-6" data-testid="customise-deck">
          <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
            <div className="flex max-w-[620px] flex-col gap-1">
              <h3 className="font-sans text-lg font-semibold text-foreground">{chosen.name}</h3>
              <span className="font-sans text-sm text-muted-foreground">{chosen.fonts.heading} · {chosen.fonts.body}</span>
              <p className="mt-1.5 font-sans text-sm leading-relaxed text-muted-foreground">{chosen.description}</p>
            </div>
            <button
              type="button"
              onClick={() => onPick(chosen)}
              disabled={chosen.status !== 'ready' || chosenPainting !== null}
              className="inline-flex h-11 items-center rounded-md bg-primary px-5 font-sans text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
              data-testid="customise-pick"
            >
              Select Style
            </button>
          </div>
          {refining && refine ? (
            <RefineDeck
              key={chosen.letter}
              round={round}
              variation={chosen}
              actions={refine}
              drafts={drafts}
              setDraft={(key, notes) => setDrafts((prev) => ({ ...prev, [key]: notes }))}
            />
          ) : (
          <div className="grid grid-cols-4 gap-3">
            {chosen.slides.map((slide) => (
              // Keyed by set and slide: a shared key kept the last set's picture up until the new one loaded.
              <figure key={`${chosen.letter}-${slide.label}`} className="m-0 flex flex-col gap-1.5">
                {slide.url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={slide.url} alt={`${chosen.name}, ${slide.label} slide`} className="aspect-[3/4] w-full rounded-md border border-border object-cover" />
                ) : (
                  <span className="flex aspect-[3/4] w-full items-center justify-center rounded-md border border-dashed border-border bg-muted/40 font-sans text-xs text-muted-foreground">Painting</span>
                )}
                <figcaption className="font-sans text-xs text-muted-foreground">{slide.label}</figcaption>
                {slideWordWarning(slide) && (
                  <span className="font-sans text-xs text-destructive" data-testid="slide-word-warning">{slideWordWarning(slide)}</span>
                )}
                {slideLogoWarning(slide) && (
                  <span className="font-sans text-xs text-destructive" data-testid="slide-logo-warning">{slideLogoWarning(slide)}</span>
                )}
                {slideReadabilityWarning(slide) && (
                  <span className="font-sans text-xs text-destructive" data-testid="slide-readability-warning">{slideReadabilityWarning(slide)}</span>
                )}
              </figure>
            ))}
          </div>
          )}
          {round.story && <p className="font-sans text-sm text-muted-foreground">Every set shows the same recent story, {round.story.title}, so you judge the set, not one cover.</p>}
        </section>
      ) : !reading && (
        <section className="flex items-center gap-2 rounded-lg border border-border bg-card p-6 font-sans text-sm text-muted-foreground" role="status">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          The first set opens here as soon as it is painted.
        </section>
      )}
    </div>
  )
}

const WORDS_PREFIX = 'leave:words:'
const COLOUR_PREFIX = 'leave:colour:'

/**
 * ENG-1767 — what the reading kept and left out, read only. A kept row is `checked` on `keep`; a
 * left-out row is `checked` on `leaveOut`. The example's words come as one row, as on the old form.
 */
function WhatWeKept({ reading }: { reading: NonNullable<StyleRound['reading']> }) {
  const [open, setOpen] = useState(false)
  const kept = reading.keep.filter((item) => item.checked)
  const out = reading.leaveOut.filter((item) => item.checked)
  const words = out.filter((item) => item.id.startsWith(WORDS_PREFIX))
  const rest = out.filter((item) => !item.id.startsWith(WORDS_PREFIX))
  const outCount = rest.length + (words.length > 0 ? 1 : 0)
  if (kept.length === 0 && outCount === 0) return null

  return (
    <section className="rounded-lg border border-border bg-card" data-testid="what-we-kept">
      <PlainButton
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center gap-3 px-5 py-3.5 text-left font-sans text-sm"
        data-testid="what-we-kept-toggle"
      >
        <span className="font-semibold text-foreground">What we kept from your example</span>
        <span className="text-muted-foreground">{kept.length} kept · {outCount} left out</span>
        <span className="flex-1" />
        <ChevronDown className={cn('h-4 w-4 text-muted-foreground transition-transform', open && 'rotate-180')} aria-hidden="true" />
      </PlainButton>
      {open && (
        <div className="grid gap-5 border-t border-border px-5 py-4 md:grid-cols-2">
          <KeptList title="Kept in every set" tone="keep" items={kept} />
          <KeptList title="Left out" tone="drop" items={rest} wordsCount={words.length} />
          <p className="font-sans text-sm text-muted-foreground md:col-span-2">To change something, open a set and add a note.</p>
        </div>
      )}
    </section>
  )
}

function KeptList({ title, tone, items, wordsCount = 0 }: { title: string; tone: 'keep' | 'drop'; items: StyleRoundReadingItem[]; wordsCount?: number }) {
  return (
    <div className="flex flex-col gap-1.5">
      <h3 className={cn('font-sans text-sm font-semibold', tone === 'keep' ? 'text-success' : 'text-muted-foreground')}>{title}</h3>
      <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
        {wordsCount > 0 && (
          <li className="font-sans text-sm leading-snug text-muted-foreground">
            The example’s words ({wordsCount} {wordsCount === 1 ? 'piece' : 'pieces'} of text) · The previews use an approved piece instead.
          </li>
        )}
        {items.map((item) => (
          <li key={item.id} className={cn('flex items-start gap-2 font-sans text-sm leading-snug', tone === 'keep' ? 'text-foreground' : 'text-muted-foreground')}>
            {tone === 'keep' && <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" />}
            {item.id.startsWith(COLOUR_PREFIX) && <span className="mt-0.5 inline-block h-3.5 w-3.5 shrink-0 rounded-sm border border-border" style={{ backgroundColor: item.text }} aria-hidden="true" />}
            <span>
              {item.text}
              {item.why && <span className="text-muted-foreground"> · {item.why}</span>}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
