'use client'

import { PlainButton } from '@/components/ui/plain-button'
import { useEffect, useId, useRef, useState } from 'react'
import { CAMERA_VOCAB } from '@/lib/ai/seedance-prompt-kit'
import { cameraPreview } from '@/lib/studio/camera-previews'
import { cn } from '@/lib/utils'

const MOVES = CAMERA_VOCAB.filter(move => move.key !== 'static')

export function CameraMoveField({
  mode,
  moveKey,
  onStatic,
  onPick,
}: {
  mode: 'static' | 'move'
  moveKey: string | null
  onStatic: () => void
  onPick: (key: string) => void
}) {
  const [open, setOpen] = useState(false)
  const labelId = useId()
  const moveRef = useRef<HTMLButtonElement>(null)
  const selected = MOVES.find(move => move.key === moveKey) ?? null

  function close() {
    setOpen(false)
    moveRef.current?.focus()
  }

  useEffect(() => {
    if (!open) return
    function onKey(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setOpen(false)
      moveRef.current?.focus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  return (
    <div className="grid gap-1.5 text-sm">
      <span className="text-muted-foreground" id={labelId}>
        Camera
      </span>
      <div className="flex gap-1.5" role="group" aria-labelledby={labelId}>
        <PlainButton
          type="button"
          aria-pressed={mode === 'static'}
          className={cn(
            'rounded-control border px-2.5 py-1 text-xs font-medium',
            mode === 'static'
              ? 'border-primary bg-primary/10 text-primary'
              : 'border-border bg-background text-muted-foreground',
          )}
          onClick={() => {
            setOpen(false)
            onStatic()
          }}
        >
          Static
        </PlainButton>
        <PlainButton
          ref={moveRef}
          type="button"
          aria-pressed={mode === 'move'}
          className={cn(
            'rounded-control border px-2.5 py-1 text-xs font-medium',
            mode === 'move'
              ? 'border-primary bg-primary/10 text-primary'
              : 'border-border bg-background text-muted-foreground',
          )}
          onClick={() => setOpen(true)}
        >
          Move
        </PlainButton>
      </div>
      {mode === 'move' && selected ? (
        <p className="text-xs text-foreground">
          {selected.label}{' '}
          <PlainButton type="button" className="text-primary" onClick={() => setOpen(true)}>
            Change
          </PlainButton>
        </p>
      ) : null}
      {open ? (
        <div
          className="theme-creator theme-a47 fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={close}
        >
          <div
            role="dialog"
            aria-label="Camera movement"
            className="w-full max-w-xl rounded-card border border-stage-border bg-stage-card p-6 text-stage-foreground shadow-lg"
            onClick={event => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="type-heading-sm">Camera movement</h2>
                <p className="mt-1 text-sm text-stage-muted">
                  Select how the camera moves through your clip.
                </p>
              </div>
              <PlainButton type="button" aria-label="Close" className="text-stage-muted" onClick={close}>
                ×
              </PlainButton>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4" role="group" aria-label="Camera shot">
              {MOVES.map(move => {
                const preview = cameraPreview(move.key)
                const picked = moveKey === move.key
                return (
                  <PlainButton
                    key={move.key}
                    type="button"
                    aria-pressed={picked}
                    className="flex min-w-0 flex-col gap-1.5 text-left"
                    onClick={() => {
                      onPick(move.key)
                      close()
                    }}
                  >
                    <span
                      className={cn(
                        'relative block aspect-[7/6] w-full overflow-hidden rounded-control bg-stage-deep',
                        picked ? 'ring-2 ring-stage-accent' : 'ring-1 ring-stage-border',
                      )}
                    >
                      {preview ? (
                        <picture>
                          {preview.animated ? (
                            <source
                              srcSet={preview.animated}
                              type="image/webp"
                              media="(prefers-reduced-motion: no-preference)"
                            />
                          ) : null}
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={preview.still}
                            alt=""
                            className="absolute inset-0 h-full w-full object-cover"
                          />
                        </picture>
                      ) : null}
                    </span>
                    <span className={cn('truncate text-xs', picked ? 'text-stage-foreground' : 'text-stage-muted')}>
                      {move.label}
                    </span>
                  </PlainButton>
                )
              })}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
