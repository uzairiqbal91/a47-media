'use client'

/** Extend a clip template preview (Figma 546:17945): a finished example, the direction behind it, then your own clip. */

import { useEffect, useRef, useState } from 'react'
import { Play } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { a47Button } from '@/components/creation/button-types'
import { TemplateTitleBand } from '@/components/power-studio/TemplatePage'
import { EXTEND_LENGTHS, type ExtendLength } from '@/lib/power-studio/extend-graph'
import { cn } from '@/lib/utils'

/**
 * The worked example is the Extend showreel clip: the first 5 s dive from the grandstand roof
 * onto the track (the original), the last 5 s catch car 23 and ride alongside it (added).
 */
const EXAMPLE = {
  finishedSrc: '/power-studio/showreel/extend-f1.mp4',
  finishedPoster: '/power-studio/showreel/extend-f1.jpg',
  originalPoster: '/power-studio/showreel/extend-f1.jpg',
  originalName: 'Grandstand dive.mp4',
  originalSeconds: 5,
  addedSeconds: 5 as ExtendLength,
  direction:
    'Catch up to the car, then swing alongside it through the corner. Keep the golden light and the fast, low drone move.',
}

function clock(seconds: number) {
  const m = Math.floor(seconds / 60)
  const s = seconds % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

function FinishedResult() {
  const [playing, setPlaying] = useState(false)
  const videoRef = useRef<HTMLVideoElement>(null)
  const { originalSeconds, addedSeconds } = EXAMPLE

  // The Play button goes away when the clip starts, so keyboard focus moves to the player.
  useEffect(() => {
    if (playing) videoRef.current?.focus()
  }, [playing])
  const total = originalSeconds + addedSeconds

  return (
    <figure className="flex min-w-0 flex-col gap-3.5">
      <div className="relative aspect-[744/374] overflow-hidden rounded-card bg-stage-deep">
        {playing ? (
          <video
            ref={videoRef}
            tabIndex={0}
            src={EXAMPLE.finishedSrc}
            poster={EXAMPLE.finishedPoster}
            controls
            autoPlay
            playsInline
            aria-label="Finished result"
            className="absolute inset-0 size-full object-cover"
          />
        ) : (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element -- static template still */}
            <img src={EXAMPLE.finishedPoster} alt="" className="absolute inset-0 size-full object-cover" />
            <button
              type="button"
              onClick={() => setPlaying(true)}
              aria-label="Play the finished result"
              className="a47-press-icon absolute left-1/2 top-1/2 z-10 grid size-[52px] -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-white/15 bg-[rgba(16,17,17,0.85)] text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stage-accent"
            >
              <Play strokeWidth={1.75} className="size-5 translate-x-px" aria-hidden="true" />
            </button>
          </>
        )}
        <span className="type-caption pointer-events-none absolute left-3.5 top-3.5 rounded-control bg-primary px-2.5 py-1.5 text-stage-foreground">
          Finished result · Original + {addedSeconds}s
        </span>
      </div>
      <div className="flex flex-col gap-2">
        <div className="flex h-2 gap-[3px]" aria-hidden="true">
          <span className="rounded-[2px] bg-[hsl(var(--stage-foreground)/0.4)]" style={{ flexGrow: originalSeconds, flexBasis: 0 }} />
          <span className="rounded-[2px] bg-stage-accent" style={{ flexGrow: addedSeconds, flexBasis: 0 }} />
        </div>
        <p className="type-caption flex gap-[3px]">
          <span className="text-stage-muted" style={{ flexGrow: originalSeconds, flexBasis: 0 }}>
            {clock(0)} — {clock(originalSeconds)} · Original
          </span>
          <span className="text-stage-accent" style={{ flexGrow: addedSeconds, flexBasis: 0 }}>
            {clock(originalSeconds)} — {clock(total)} · +{addedSeconds}s added
          </span>
        </p>
      </div>
      <figcaption className="type-caption text-stage-muted">
        {total} seconds total · Same track. Same light. The chase keeps going.
      </figcaption>
    </figure>
  )
}

function ExampleDirection() {
  return (
    <section aria-labelledby="extend-example-direction" className="flex flex-col gap-5 rounded-card bg-stage-card p-6">
      <div className="flex flex-col gap-2">
        <p className="type-label-sm uppercase text-stage-accent">Example direction</p>
        <h2 id="extend-example-direction" className="type-heading-md text-stage-foreground !text-[28px] !leading-[34px]">
          What happens after the last frame?
        </h2>
      </div>
      <div className="flex items-center gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element -- static template still */}
        <img src={EXAMPLE.originalPoster} alt="" className="h-[60px] w-[88px] shrink-0 rounded-card object-cover" />
        <div className="flex min-w-0 flex-col gap-1">
          <p className="type-label-md truncate text-stage-foreground">{EXAMPLE.originalName}</p>
          <p className="type-caption text-stage-muted">Your original · {EXAMPLE.originalSeconds} seconds</p>
        </div>
      </div>
      <div className="flex flex-col gap-2.5 rounded-control border border-[hsl(var(--stage-foreground)/0.14)] bg-[hsl(var(--stage-foreground)/0.05)] p-4">
        <p className="type-caption uppercase text-stage-muted">What happens next</p>
        <p className="type-body-md text-stage-foreground">{EXAMPLE.direction}</p>
      </div>
      <div className="flex items-center justify-between gap-3">
        <p id="extend-example-length" className="type-label-md text-stage-foreground">Add to the end</p>
        {/* Shows the example's setting. The real choice is made on the template's canvas. */}
        <ul role="list" aria-labelledby="extend-example-length" className="flex gap-1.5 rounded-control bg-[hsl(var(--stage-foreground)/0.05)] p-1">
          {EXTEND_LENGTHS.map(seconds => {
            const current = seconds === EXAMPLE.addedSeconds
            return (
              <li
                key={seconds}
                aria-current={current ? 'true' : undefined}
                className={cn('type-label-sm rounded-[4px] px-3.5 py-2 text-stage-foreground', current && 'bg-primary')}
              >
                +{seconds}s
              </li>
            )
          })}
        </ul>
      </div>
      <p className="type-caption text-stage-muted">
        A little direction is enough. Change this example to fit your clip in the template.
      </p>
    </section>
  )
}

export function ExtendTemplatePage({
  onBack, onUse, onStartBlank, busy = false, error = null,
}: {
  onBack: () => void
  /** Opens the Extend canvas. */
  onUse: () => void
  onStartBlank: () => void
  busy?: boolean
  error?: string | null
}) {
  return (
    <div className="flex w-full max-w-6xl flex-col gap-7">
      <TemplateTitleBand
        title="Extend a clip"
        line="Keep a finished clip going. Add 5 or 10 new seconds."
        backdropSrc={EXAMPLE.originalPoster}
        atmosphere="full"
        onBack={onBack}
        onUse={onUse}
        onStartBlank={onStartBlank}
        busy={busy}
      />
      {error && <p role="alert" className="type-body-sm -mt-4 text-destructive">{error}</p>}

      <div className="flex flex-col gap-5">
        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_388px]">
          <FinishedResult />
          <ExampleDirection />
        </div>
        <div className="flex flex-col gap-4 rounded-card border border-stage-border bg-stage-card p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-col gap-1">
            <p className="type-title-md text-stage-foreground">Your clip. The next few seconds, imagined.</p>
            <p className="type-body-sm text-stage-muted">
              Add your finished clip in the template. Nothing runs until you press Run.
            </p>
          </div>
          <Button type="button" onClick={onUse} disabled={busy} className={cn(a47Button({ type: 'outline' }), 'shrink-0')}>
            Use my own clip
          </Button>
        </div>
      </div>
    </div>
  )
}
