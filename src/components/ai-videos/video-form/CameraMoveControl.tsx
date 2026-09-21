'use client'

import { CAMERA_VOCAB } from '@/lib/ai/seedance-prompt-kit'
import { cn } from '@/lib/utils'

const MOVE_VOCAB = CAMERA_VOCAB.filter(move => move.key !== 'static')

export type CameraMode = 'static' | 'move'

export function CameraMoveControl({
  mode,
  moveKey,
  onModeChange,
  onMoveSelect,
}: {
  mode: CameraMode
  moveKey: string | null
  onModeChange: (mode: CameraMode) => void
  onMoveSelect: (key: string) => void
}) {
  const selectedMove = MOVE_VOCAB.find(move => move.key === moveKey)
  const hint = mode === 'static'
    ? CAMERA_VOCAB.find(move => move.key === 'static')?.intent
    : selectedMove?.intent

  return (
    <div>
      <label className="text-xs text-muted-foreground mb-2 block" id="camera-move-label">
        Camera
      </label>
      <div className="flex gap-1.5" role="group" aria-labelledby="camera-move-label">
        <button
          type="button"
          aria-pressed={mode === 'static'}
          onClick={() => onModeChange('static')}
          className={cn(
            'rounded-xl border px-2.5 py-1 text-xs font-medium transition-colors lg:rounded-md',
            mode === 'static'
              ? 'border-primary bg-primary/10 text-primary'
              : 'border-border bg-background text-muted-foreground hover:border-primary/50',
          )}
        >
          Static
        </button>
        <button
          type="button"
          aria-pressed={mode === 'move'}
          onClick={() => onModeChange('move')}
          className={cn(
            'rounded-xl border px-2.5 py-1 text-xs font-medium transition-colors lg:rounded-md',
            mode === 'move'
              ? 'border-primary bg-primary/10 text-primary'
              : 'border-border bg-background text-muted-foreground hover:border-primary/50',
          )}
        >
          Move
        </button>
      </div>
      {mode === 'move' && (
        <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Camera shot">
          {MOVE_VOCAB.map(move => (
            <button
              key={move.key}
              type="button"
              aria-pressed={moveKey === move.key}
              onClick={() => onMoveSelect(move.key)}
              className={cn(
                'rounded-xl border px-2.5 py-1 text-xs font-medium transition-colors lg:rounded-md',
                moveKey === move.key
                  ? 'border-primary bg-primary/10 text-primary'
                  : 'border-border bg-background text-muted-foreground hover:border-primary/50',
              )}
            >
              {move.label}
            </button>
          ))}
        </div>
      )}
      {hint && (
        <p className="mt-1.5 text-[10px] text-muted-foreground/60 leading-snug">{hint}</p>
      )}
    </div>
  )
}
