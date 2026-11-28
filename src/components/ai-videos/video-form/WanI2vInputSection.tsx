'use client'

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import type { WanI2vMedia } from '@/lib/ai/wan-video-inputs'
import { cn } from '@/lib/utils'
import { FrameUploadSlot } from './FrameUploadSlot'
import { ACCEPTED_AUDIO_TYPES, ACCEPTED_IMAGE_TYPES, ACCEPTED_VIDEO_TYPES } from './image-constants'
import { PlainButton } from '@/components/ui/plain-button'

export interface WanUploadResult {
  url: string
  name: string
  durationSec?: number
}

/** Existing upload transports supplied by VideoGeneratorForm; these sections never upload directly. */
export interface WanInputUploads {
  image: (file: File) => Promise<WanUploadResult>
  video: (file: File) => Promise<WanUploadResult>
  audio: (file: File) => Promise<WanUploadResult>
}

type I2vMode = 'first_frame' | 'first_last_frame' | 'first_clip'

function modeFor(media: WanI2vMedia[]): I2vMode {
  if (media.some(item => item.type === 'first_clip')) return 'first_clip'
  if (media.some(item => item.type === 'last_frame')) return 'first_last_frame'
  return 'first_frame'
}

function item(media: WanI2vMedia[], type: WanI2vMedia['type']) {
  return media.find(entry => entry.type === type)
}

function UploadControl({ label, accept, helpText, onUpload }: {
  label: string
  accept: string
  helpText: string
  onUpload: (file: File) => Promise<void>
}) {
  return <div className="space-y-1">
    <label className="inline-flex cursor-pointer items-center rounded-lg border border-dashed border-border px-3 py-2 text-xs text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground">
      <span>{label}</span>
      <input
        type="file"
        aria-label={label}
        accept={accept}
        className="sr-only"
        onChange={event => {
          const file = event.target.files?.[0]
          if (file) void onUpload(file).catch(() => undefined)
          event.target.value = ''
        }}
      />
    </label>
    <p className="type-micro text-muted-foreground/60">{helpText}</p>
  </div>
}

export function WanI2vInputSection({ media, onChange, uploads }: {
  media: WanI2vMedia[]
  onChange: (media: WanI2vMedia[]) => void
  uploads: WanInputUploads
}) {
  const [mode, setMode] = useState<I2vMode>(() => modeFor(media))
  useEffect(() => {
    // Media can tell us about an externally restored continuation/end frame,
    // but an empty list cannot tell us which mode the person just selected.
    // Do not turn a click on "Connect" or "Continue" back into start-image
    // mode merely because changing modes clears incompatible media.
    if (media.some(item => item.type === 'first_clip')) {
      setMode('first_clip')
    } else if (media.some(item => item.type === 'last_frame')) {
      setMode('first_last_frame')
    }
  }, [media])
  const firstFrame = item(media, 'first_frame')
  const lastFrame = item(media, 'last_frame')
  const firstClip = item(media, 'first_clip')
  const drivingAudio = item(media, 'driving_audio')

  function changeMode(next: I2vMode) {
    setMode(next)
    onChange([])
  }

  function update(type: WanI2vMedia['type'], next?: WanI2vMedia) {
    const allowed = mode === 'first_frame'
      ? ['first_frame', 'driving_audio']
      : mode === 'first_last_frame'
        ? ['first_frame', 'last_frame', 'driving_audio']
        : ['first_clip', 'last_frame']
    const retained = media.filter(entry => entry.type !== type && allowed.includes(entry.type))
    onChange(next ? [...retained, next] : retained)
  }

  return <section className="space-y-3" aria-label="Wan image to video inputs">
    <div>
      <p className="mb-2 text-xs text-muted-foreground">Generation mode</p>
      <div className="flex flex-wrap gap-1.5">
        {([
          ['first_frame', 'Animate a start image'],
          ['first_last_frame', 'Connect start and end images'],
          ['first_clip', 'Continue a video'],
        ] as const).map(([value, label]) => (
          <PlainButton key={value} type="button" aria-pressed={mode === value} onClick={() => changeMode(value)}
            className={cn('rounded-lg border px-3 py-1.5 text-xs', mode === value ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground')}>
            {label}
          </PlainButton>
        ))}
      </div>
    </div>

    {mode !== 'first_clip' ? <div className="flex flex-wrap gap-3">
      <FrameUploadSlot label="Start image" url={firstFrame?.url ?? null} isUploading={false}
        accept={ACCEPTED_IMAGE_TYPES} helpText="JPEG, PNG, WebP, or iPhone HEIC up to 4 MB."
        onUpload={async file => update('first_frame', { type: 'first_frame', ...(await uploads.image(file)) })}
        onClear={() => update('first_frame')} />
      {mode === 'first_last_frame' && <FrameUploadSlot label="End image" url={lastFrame?.url ?? null} isUploading={false}
        accept={ACCEPTED_IMAGE_TYPES} helpText="JPEG, PNG, WebP, or iPhone HEIC up to 4 MB."
        onUpload={async file => update('last_frame', { type: 'last_frame', ...(await uploads.image(file)) })}
        onClear={() => update('last_frame')} />}
    </div> : <div className="space-y-3">
      <UploadControl label="Video to continue" accept={ACCEPTED_VIDEO_TYPES} helpText="MP4 or MOV up to 50 MB."
        onUpload={async file => {
          const result = await uploads.video(file)
          if (result.durationSec === undefined) {
            toast.error('Could not read the video duration. Please choose a valid MP4 or MOV file.')
            return
          }
          update('first_clip', { type: 'first_clip', ...result, durationSec: result.durationSec })
        }} />
      {firstClip && <p className="text-xs text-muted-foreground">{firstClip.name}</p>}
      <FrameUploadSlot label="Optional final image" url={lastFrame?.url ?? null} isUploading={false}
        accept={ACCEPTED_IMAGE_TYPES} helpText="JPEG, PNG, WebP, or iPhone HEIC up to 4 MB."
        onUpload={async file => update('last_frame', { type: 'last_frame', ...(await uploads.image(file)) })}
        onClear={() => update('last_frame')} />
    </div>}

    {mode !== 'first_clip' && <div className="space-y-1">
      <p className="text-xs text-muted-foreground">Driving audio</p>
      <UploadControl label="Upload driving audio" accept={ACCEPTED_AUDIO_TYPES} helpText="WAV or MP3 up to 15 MB. Guides speech and timing; it is not a replacement soundtrack."
        onUpload={async file => update('driving_audio', { type: 'driving_audio', ...(await uploads.audio(file)) })} />
      {drivingAudio && <p className="text-xs text-muted-foreground">{drivingAudio.name}</p>}
    </div>}
  </section>
}
