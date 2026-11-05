'use client'

/**
 * ENG-1000 — under a carousel's caption: the articles it was built from, with links, and slide by
 * slide where its photo came from and why (or why the slide has none).
 *
 * Both lists are built on the server (`piece-review-sources.ts`) from the stored records — this
 * component only lays them out. Type-only imports: the builder pulls server code a browser bundle
 * must not load.
 */
import type { ReactNode } from 'react'
import { ExternalLink } from 'lucide-react'
import type { ReviewSource, SlidePhotoReason, SlidePhotoOutcome } from '@/lib/content/piece-review-sources'

const OUTCOME_LABEL: Record<SlidePhotoOutcome, string> = {
  photo: 'Photo',
  photo_redrawn: 'Drawn from a photo',
  no_photo: 'No photo',
  // ENG-1358 — the slide's picture is a photo-style AI picture, not a real photo.
  ai_photo_style: 'AI-generated picture (photo style)',
  no_picture_by_design: 'No picture',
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
}: {
  /** Absent: a deployment that predates the field — render nothing rather than "no sources". */
  sources?: ReviewSource[]
  slidePhotos?: SlidePhotoReason[]
}) {
  if (!sources && !slidePhotos?.length) return null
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
          <ul className="space-y-2.5">
            {slidePhotos.map((slide) => (
              <li key={slide.position} className="text-xs" data-testid={`slide-photo-${slide.position}`}>
                <p className="font-medium text-foreground">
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
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
