'use client'

/**
 * ENG-1000 — under a carousel's caption: the articles it was built from, with links, and slide by
 * slide where its photo came from and why (or why the slide has none).
 *
 * Both lists are built on the server (`piece-review-sources.ts`) from the stored records — this
 * component only lays them out. Type-only imports: the builder pulls server code a browser bundle
 * must not load.
 */
import { useState, type ReactNode } from 'react'
import { ExternalLink } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { ReviewSource, SlidePhotoReason, SlidePhotoOutcome, SlidePictureTag } from '@/lib/content/piece-review-sources'

const OUTCOME_LABEL: Record<SlidePhotoOutcome, string> = {
  photo: 'Photo',
  photo_redrawn: 'Drawn from a photo',
  no_photo: 'No photo',
  // ENG-1358 — the slide's picture is a photo-style AI picture, not a real photo.
  ai_photo_style: 'AI-generated picture (photo style)',
  no_picture_by_design: 'No picture',
}

/** ENG-2447 — what each slide's picture is, at a glance. */
const TAG_LABEL: Record<SlidePictureTag, string> = {
  real: 'Real photo',
  cleaned: 'Cleaned',
  edited: 'Edited',
  painted_from_photo: 'Painted from photo',
  ai: 'AI',
}

const TAG_TITLE: Record<SlidePictureTag, string> = {
  real: 'A real photo, as it was found.',
  cleaned: 'A real photo with an outlet’s text or logo removed, or enlarged, by AI, then checked against the original.',
  edited: 'Changed by an edit someone asked for.',
  painted_from_photo: 'Drawn in the carousel’s style from a real photo.',
  ai: 'Made by AI: no real photo is on this slide.',
}

function SourceLink({ url, children }: { url: string; children: ReactNode }) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-baseline gap-1 text-foreground underline decoration-black/20 underline-offset-2 hover:decoration-foreground"
    >
      {children}
      <ExternalLink aria-hidden className="h-3 w-3 shrink-0 self-center text-muted-foreground" />
    </a>
  )
}

export function PieceSources({
  sources,
  slidePhotos,
  onSwap,
}: {
  /** Absent: a deployment that predates the field — render nothing rather than "no sources". */
  sources?: ReviewSource[]
  slidePhotos?: SlidePhotoReason[]
  /**
   * ENG-2447 — puts another photo the render already found on a slide (no new search; the slide is painted again).
   * Absent: no swaps (a read-only view, or a deck that cannot take a fix). Resolves to an error message, or null.
   */
  onSwap?: (position: number, candidateId: string) => Promise<string | null>
}) {
  const [swapping, setSwapping] = useState<string | null>(null)
  const [swapNote, setSwapNote] = useState<{ position: number; text: string; error?: boolean } | null>(null)
  if (!sources && !slidePhotos?.length) return null
  const swap = async (position: number, candidateId: string) => {
    if (!onSwap) return
    setSwapping(`${position}:${candidateId}`)
    setSwapNote(null)
    const error = await onSwap(position, candidateId).catch(() => 'That did not go through. Check your connection and try again.')
    setSwapping(null)
    setSwapNote(error
      ? { position, text: error, error: true }
      : { position, text: 'Swapping: the slide is being painted again with that photo. Follow it under "Fix slides"; it shows here in a few minutes.' })
  }
  return (
    <div className="space-y-4" data-testid="piece-sources">
      {sources && (
        <div className="space-y-1.5">
          <p className="type-micro uppercase text-muted-foreground">
            Sources{sources.length > 0 ? ` (${sources.length})` : ''}
          </p>
          {sources.length === 0 ? (
            <p className="text-xs text-muted-foreground">This piece cites no sources.</p>
          ) : (
            <ol className="space-y-2">
              {sources.map((source, index) => (
                <li key={source.url} className="flex gap-2 type-label-sm">
                  <span className="w-4 shrink-0 text-right type-micro tabular-nums text-muted-foreground">{index + 1}</span>
                  <span className="min-w-0">
                    <span className="block type-micro text-muted-foreground">{source.name}</span>
                    <SourceLink url={source.url}>
                      <span className="break-words">{source.title || source.name}</span>
                    </SourceLink>
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
      {slidePhotos && slidePhotos.length > 0 && (
        <div className="space-y-1.5">
          <p className="type-micro uppercase text-muted-foreground">Why each photo</p>
          {/* ENG-2448 — in-app help for the picture standard (ENG-2441): what the tags mean and what a swap does. */}
          <p className="type-micro text-muted-foreground" data-testid="slide-photo-help">
            We use a real photo first, cleaned or extended only when needed, and AI last. The tag on each slide says which. &ldquo;Use this photo&rdquo; swaps in another photo that also passed the checks: only that slide is painted again.
          </p>
          <ul className="space-y-2.5">
            {slidePhotos.map((slide) => (
              <li key={slide.position} className="text-xs" data-testid={`slide-photo-${slide.position}`}>
                <p className="font-medium text-foreground">
                  {/* ENG-2447 — the picture's tag. */}
                  {slide.tag && (
                    <span title={TAG_TITLE[slide.tag]} className="mr-1.5 inline-block rounded border border-border px-1 py-px type-micro text-muted-foreground" data-testid={`slide-photo-tag-${slide.position}`}>
                      {TAG_LABEL[slide.tag]}
                    </span>
                  )}
                  Slide {slide.position} · {OUTCOME_LABEL[slide.outcome]}
                  {slide.from && (
                    <>
                      {' from '}
                      {slide.from.url
                        ? <SourceLink url={slide.from.url}>{slide.from.outlet}</SourceLink>
                        : slide.from.outlet}
                    </>
                  )}
                  {/* ENG-1893 — a several-panel slide names every photo it shows. */}
                  {slide.alsoFrom?.map((also, alsoIndex) => (
                    <span key={alsoIndex}>
                      {alsoIndex === 0 ? (slide.from ? ', and from ' : ' from ') : ', '}
                      {also.url ? <SourceLink url={also.url}>{also.outlet}</SourceLink> : also.outlet}
                    </span>
                  ))}
                </p>
                <p className="text-muted-foreground">{slide.why}</p>
                {/* ENG-2447 — other photos that passed for this slide: one tap puts one on it (no new search). */}
                {onSwap && slide.runnerUps && slide.runnerUps.length > 0 && (
                  <div className="mt-1.5" data-testid={`slide-photo-swaps-${slide.position}`}>
                    <p className="type-micro text-muted-foreground">Other photos that passed for this slide:</p>
                    <div className="mt-1 flex flex-wrap gap-2">
                      {slide.runnerUps.map((runnerUp) => (
                        <div key={runnerUp.candidateId} className="w-24 space-y-1">
                          {/* eslint-disable-next-line @next/next/no-img-element -- a found photo on its own site: never through the image optimiser */}
                          <img src={runnerUp.imageUrl} alt={`Photo from ${runnerUp.outlet}`} referrerPolicy="no-referrer" loading="lazy" className="h-16 w-24 rounded border border-border object-cover" />
                          <p className="truncate type-micro text-muted-foreground">
                            {runnerUp.url ? <SourceLink url={runnerUp.url}>{runnerUp.outlet}</SourceLink> : runnerUp.outlet}
                          </p>
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={swapping !== null}
                            onClick={() => { void swap(slide.position, runnerUp.candidateId) }}
                            className="w-full"
                            data-testid={`slide-photo-swap-${slide.position}-${runnerUp.candidateId}`}
                          >
                            {swapping === `${slide.position}:${runnerUp.candidateId}` ? 'Swapping…' : 'Use this photo'}
                          </Button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {swapNote?.position === slide.position && (
                  <p className={swapNote.error ? 'mt-1 text-destructive' : 'mt-1 text-muted-foreground'} role="status">{swapNote.text}</p>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
