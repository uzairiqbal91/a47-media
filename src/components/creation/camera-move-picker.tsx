'use client'

/**
 * A47 New Direction · Camera movement picker (Figma 151:9553 in V05, tile = Camera move 98:1384). ENG-874.
 * Goes to: src/components/creation/camera-move-picker.tsx
 * Replaces: the chip row in src/components/ai-videos/video-form/CameraMoveControl.tsx, in the new look.
 *
 * A non-modal panel on the stage (StudioShell's stage overlay), opened from Camera › Move in the create panel.
 *   surface/stage-raised, 1 px border/on-stage, radius/card, padding 24, gap 16.
 *   Header: "Camera movement" (heading/sm) + one line (body/sm, muted) · × (Icon button › Ghost stage).
 *   Grid: 4 columns, the 12 CAMERA_VOCAB moves as Camera move tiles, in a radiogroup (use-radio-group.ts).
 * Tile: media 7:6 (radius/control) + label (label/sm; muted, text/on-stage when picked).
 *   picked = 2 px accent/on-stage border inside the media + a check badge, top right.
 *   Figma draws the labels at 7.74 px (the grid is a scaled instance). Built at label/sm (13 px); TBC Fish.
 * Previews (Fish, 28 Sep, OpenArt style): every tile loops while the picker is open. It only opens on a
 *   click, so nothing moves on page load. Reduced motion → the still. A move with no clip yet → the still.
 *   The WebPs load when the picker first mounts, not with the page (see src/lib/studio/camera-previews.ts).
 * Keyboard: focus lands on the picked tile (or the first) when it opens. Arrows move, Space / Enter picks,
 *   Esc or × closes; the caller returns focus to Camera › Move.
 * Picking closes the picker (like a select). TBC Fish: V05 shows the check with the panel still open.
 */

import { useEffect, useId, useRef, type KeyboardEvent } from 'react'
import { Check, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { a47IconButton } from '@/components/creation/button-types'
import { useRadioGroup } from '@/hooks/use-radio-group'
import { cameraPreview } from '@/lib/studio/camera-previews'
import { cn } from '@/lib/utils'

export interface CameraMoveOption {
  key: string
  label: string
}

export interface CameraMovePickerProps {
  moves: readonly CameraMoveOption[]
  /** The picked move's key, or null while Camera is Static. */
  value: string | null
  onPick: (key: string) => void
  onClose: () => void
  className?: string
}

const stageFocus =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stage-accent focus-visible:ring-offset-2 focus-visible:ring-offset-stage-card'

export function CameraMovePicker({ moves, value, onPick, onClose, className }: CameraMovePickerProps) {
  const titleId = useId()
  const gridRef = useRef<HTMLDivElement>(null)
  const keys = moves.map((move) => move.key)
  const { getRadioProps } = useRadioGroup({ options: keys, value: value ?? '', onChange: onPick })

  useEffect(() => {
    const grid = gridRef.current
    const target = grid?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]') ?? grid?.querySelector<HTMLElement>('[role="radio"]')
    target?.focus()
  }, [])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    onClose()
  }

  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      onKeyDown={onKeyDown}
      className={cn(
        'pointer-events-auto flex max-h-full w-[min(38rem,100%)] flex-col gap-4 overflow-y-auto rounded-card border border-stage-border bg-stage-card p-6 shadow-overlay',
        'animate-in fade-in-0 duration-200 ease-out motion-safe:zoom-in-[.98]',
        className,
      )}
    >
      <div className="flex items-start gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h2 id={titleId} className="type-heading-sm text-stage-foreground">Camera movement</h2>
          <p className="type-body-sm text-stage-muted">Select how the camera moves through your clip.</p>
        </div>
        <Button type="button" size="icon" aria-label="Close camera movement" onClick={onClose} className={a47IconButton({ style: 'ghostStage' })}>
          <X strokeWidth={1.75} aria-hidden="true" />
        </Button>
      </div>

      <div ref={gridRef} role="radiogroup" aria-label="Camera move" className="grid grid-cols-4 gap-x-3 gap-y-4">
        {moves.map((move, index) => {
          const picked = move.key === value
          const radio = getRadioProps(move.key)
          const preview = cameraPreview(move.key)
          return (
            <button
              key={move.key}
              {...radio}
              // Nothing picked yet: the first tile is the group's tab stop.
              tabIndex={value ? radio.tabIndex : index === 0 ? 0 : -1}
              data-camera-move={move.key}
              className={cn('a47-press group flex min-w-0 flex-col gap-2 rounded-control text-left', stageFocus)}
            >
              <span
                className={cn(
                  'relative block aspect-[7/6] w-full overflow-hidden rounded-control bg-stage-control',
                  picked && "after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:border-2 after:border-stage-accent after:content-['']",
                )}
              >
                {preview && (
                  <picture>
                    {preview.animated && (
                      <source srcSet={preview.animated} type="image/webp" media="(prefers-reduced-motion: no-preference)" />
                    )}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={preview.still} alt="" decoding="async" className="absolute inset-0 size-full object-cover" />
                  </picture>
                )}
                {picked && (
                  <span aria-hidden="true" className="absolute right-1.5 top-1.5 flex size-6 items-center justify-center rounded-pill bg-stage-accent text-foreground">
                    <Check className="size-3.5" strokeWidth={2.5} />
                  </span>
                )}
              </span>
              <span className={cn('type-label-sm truncate', picked ? 'text-stage-foreground' : 'text-stage-muted')}>{move.label}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
