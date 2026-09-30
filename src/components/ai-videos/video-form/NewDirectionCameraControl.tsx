'use client'

/**
 * A47 New Direction · Camera row (Video V01 / V05, ENG-874): "Camera" + Segmented Static | Move.
 * Move opens the Camera movement picker on the stage (StudioShell's stage overlay). The form keeps the
 * camera state and the prompt rewrite (VideoGeneratorForm › handleCameraModeChange / handleCameraPick);
 * this row only decides when the picker is open.
 *
 * - Choosing Move, or clicking Move again, opens the picker. The switch shows Move while it's open.
 * - Closing it without a pick leaves Camera as it was (Static stays Static, so the
 *   "Pick a camera shot" toast can't happen).
 * - Once a move is picked the segment reads "Move · Drone push-in". Not drawn in V05; TBC Fish.
 * - Focus goes back to Move when the picker closes.
 */

import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Segmented } from '@/components/creation/segmented'
import { CameraMovePicker } from '@/components/creation/camera-move-picker'
import { useStageOverlay } from '@/components/shell/studio-shell'
import { CAMERA_VOCAB } from '@/lib/ai/seedance-prompt-kit'
import type { CameraMode } from './CameraMoveControl'

const MOVES = CAMERA_VOCAB.filter(move => move.key !== 'static').map(({ key, label }) => ({ key, label }))

export function NewDirectionCameraControl({ mode, moveKey, onStatic, onPick }: {
  mode: CameraMode
  moveKey: string | null
  onStatic: () => void
  onPick: (key: string) => void
}) {
  const [open, setOpen] = useState(false)
  const overlay = useStageOverlay()
  const rowRef = useRef<HTMLDivElement>(null)
  const picked = mode === 'move' ? MOVES.find(move => move.key === moveKey) ?? null : null

  const close = () => {
    setOpen(false)
    // After the re-render: the Move radio is the trigger, whichever option is now checked.
    requestAnimationFrame(() => rowRef.current?.querySelectorAll<HTMLElement>('[role="radio"]')[1]?.focus())
  }

  const picker = open && (
    <CameraMovePicker
      moves={MOVES}
      value={picked?.key ?? null}
      onPick={(key) => {
        onPick(key)
        close()
      }}
      onClose={close}
    />
  )

  return (
    <div ref={rowRef} className="flex flex-col gap-3">
      <div className="flex items-center gap-4">
        <span aria-hidden="true" className="type-label-md w-16 shrink-0 text-foreground">Camera</span>
        <Segmented
          label="Camera"
          options={[
            { value: 'static', label: 'Static' },
            { value: 'move', label: picked ? `Move · ${picked.label}` : 'Move' },
          ]}
          value={open ? 'move' : mode}
          onChange={(next) => {
            if (next === 'move') {
              setOpen(true)
              return
            }
            setOpen(false)
            onStatic()
          }}
          className="min-w-0 flex-1"
        />
      </div>
      {/* Outside a StudioShell (no stage overlay) the picker opens in place, under the row. */}
      {picker && (overlay ? createPortal(picker, overlay) : picker)}
    </div>
  )
}
