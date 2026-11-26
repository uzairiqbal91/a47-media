'use client'

import { useEffect, useRef } from 'react'
import { X as XIcon } from 'lucide-react'
import { toast } from 'sonner'
import type { WanR2vMedia } from '@/lib/ai/wan-video-inputs'
import { FrameUploadSlot } from './FrameUploadSlot'
import { ACCEPTED_AUDIO_TYPES, ACCEPTED_IMAGE_TYPES, ACCEPTED_VIDEO_TYPES } from './image-constants'
import type { WanInputUploads } from './WanI2vInputSection'
import { PlainButton } from '@/components/ui/plain-button'

const references = (media: WanR2vMedia[]) => media.filter((entry): entry is Extract<WanR2vMedia, { type: 'reference_image' | 'reference_video' }> =>
  entry.type === 'reference_image' || entry.type === 'reference_video')

function FileButton({ label, accept, disabled, onSelect }: {
  label: string
  accept: string
  disabled?: boolean
  onSelect: (file: File) => Promise<void>
}) {
  const ref = useRef<HTMLInputElement>(null)
  return <>
    <input ref={ref} type="file" className="hidden" aria-label={label} accept={accept} disabled={disabled}
      onChange={event => {
        const file = event.target.files?.[0]
        if (file) void onSelect(file).catch(() => undefined)
        event.target.value = ''
      }} />
    <PlainButton type="button" disabled={disabled} onClick={() => ref.current?.click()} className="rounded-lg border border-border px-3 py-1.5 text-xs text-muted-foreground disabled:opacity-50">
      {label}
    </PlainButton>
  </>
}

export function WanR2vInputSection({ media, onChange, uploads }: {
  media: WanR2vMedia[]
  onChange: (media: WanR2vMedia[]) => void
  uploads: WanInputUploads
}) {
  const mediaRef = useRef(media)
  useEffect(() => {
    mediaRef.current = media
  }, [media])
  const openingFrame = media.find(entry => entry.type === 'first_frame')
  const visualReferences = references(media)

  function updateMedia(updater: (current: WanR2vMedia[]) => WanR2vMedia[]) {
    const next = updater(mediaRef.current)
    mediaRef.current = next
    onChange(next)
  }

  function replaceOpeningFrame(next?: Extract<WanR2vMedia, { type: 'first_frame' }>) {
    updateMedia(current => [...(next ? [next] : []), ...references(current)])
  }

  function replaceReference(index: number, next?: typeof visualReferences[number]) {
    updateMedia(current => {
      const currentReferences = references(current)
      const nextReferences = currentReferences.filter((_, currentIndex) => currentIndex !== index)
      if (next) nextReferences.splice(index, 0, next)
      const currentOpeningFrame = current.find(entry => entry.type === 'first_frame')
      return [...(currentOpeningFrame ? [currentOpeningFrame] : []), ...nextReferences]
    })
  }

  return <section className="space-y-4" aria-label="Wan reference to video inputs">
    <div>
      <p className="mb-2 text-xs text-muted-foreground">Opening frame <span className="text-muted-foreground/60">(optional)</span></p>
      <FrameUploadSlot label="Opening frame" url={openingFrame?.url ?? null} isUploading={false}
        accept={ACCEPTED_IMAGE_TYPES} helpText="JPEG, PNG, WebP, or iPhone HEIC up to 4 MB. Does not use a reference slot."
        onUpload={async file => replaceOpeningFrame({ type: 'first_frame', ...(await uploads.image(file)) })}
        onClear={() => replaceOpeningFrame()} />
    </div>

    <div className="space-y-2">
      <div>
        <p className="text-xs text-muted-foreground">References ({visualReferences.length}/5)</p>
        <p className="mt-1 type-micro text-muted-foreground/60">References can be people, objects, animals, or scenes. Use Image 1, Video 1, and so on in your prompt; images and videos are numbered independently.</p>
      </div>
      {visualReferences.length > 0 && <ol className="space-y-2">
        {visualReferences.map((reference, index) => <li key={`${reference.type}-${reference.url}`} className="flex flex-wrap items-center gap-2 rounded-lg border border-border p-2 text-xs">
          <span className="min-w-0 flex-1 truncate">{reference.name}</span>
          <FileButton label={`Add voice reference to ${reference.name}`} accept={ACCEPTED_AUDIO_TYPES}
            onSelect={async file => {
              const voice = await uploads.audio(file)
              replaceReference(index, { ...reference, reference_voice: voice.url, ...(voice.durationSec !== undefined && { referenceVoiceDurationSec: voice.durationSec }) })
            }} />
          <PlainButton type="button" aria-label={`Remove ${reference.name}`} onClick={() => replaceReference(index)} className="text-muted-foreground hover:text-destructive">
            <XIcon className="h-4 w-4" aria-hidden="true" />
          </PlainButton>
        </li>)}
      </ol>}
      <div className="flex flex-wrap gap-2">
        <FileButton label="Add reference image" accept={ACCEPTED_IMAGE_TYPES} disabled={visualReferences.length >= 5}
          onSelect={async file => {
            const image = await uploads.image(file)
            updateMedia(current => {
              const currentReferences = references(current)
              if (currentReferences.length >= 5) return current
              const currentOpeningFrame = current.find(entry => entry.type === 'first_frame')
              return [...(currentOpeningFrame ? [currentOpeningFrame] : []), ...currentReferences, { type: 'reference_image', ...image }]
            })
          }} />
        <FileButton label="Add reference video" accept={ACCEPTED_VIDEO_TYPES} disabled={visualReferences.length >= 5}
          onSelect={async file => {
            const video = await uploads.video(file)
            const durationSec = video.durationSec
            if (durationSec === undefined) {
              toast.error('Could not read the video duration. Please choose a valid MP4 or MOV file.')
              return
            }
            updateMedia(current => {
              const currentReferences = references(current)
              if (currentReferences.length >= 5) return current
              const currentOpeningFrame = current.find(entry => entry.type === 'first_frame')
              return [...(currentOpeningFrame ? [currentOpeningFrame] : []), ...currentReferences, { type: 'reference_video', ...video, durationSec }]
            })
          }} />
        {visualReferences.length === 0 && <FileButton label="Add voice reference" accept={ACCEPTED_AUDIO_TYPES} disabled
          onSelect={async () => undefined} />}
      </div>
      <p className="type-micro text-muted-foreground/60">JPEG, PNG, WebP, or iPhone HEIC up to 4 MB. MP4 or MOV up to 50 MB. WAV or MP3 up to 15 MB. Add an image or video reference before attaching its voice reference; it guides vocal identity, not dialogue.</p>
    </div>
  </section>
}
