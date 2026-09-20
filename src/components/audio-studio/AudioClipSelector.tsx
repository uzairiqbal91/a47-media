'use client'

import { useEffect, useRef, useState } from 'react'
import { AUDIO_SCENE_MAX_REFERENCE_SECONDS } from '@/lib/ai/audio-scene-model'

interface Props {
  previewUrl: string
  durationSeconds: number | null
  onSelect(clip: { clipStartSeconds: number; clipDurationSeconds: number }): void
  onCancel(): void
}

export function releaseAudioPreview(audio: HTMLAudioElement | null) {
  if (!audio) return
  if (!audio.paused) audio.pause()
  audio.removeAttribute('src')
  if (audio.networkState !== HTMLMediaElement.NETWORK_EMPTY) audio.load()
}

export function AudioClipSelector({ previewUrl, durationSeconds, onSelect, onCancel }: Props) {
  const audio = useRef<HTMLAudioElement>(null)
  const [sourceDuration, setSourceDuration] = useState(durationSeconds ?? 0)
  const [start, setStart] = useState(0)
  const [duration, setDuration] = useState(Math.min(AUDIO_SCENE_MAX_REFERENCE_SECONDS, durationSeconds ?? 30))
  const [error, setError] = useState('')
  useEffect(() => {
    const element = audio.current
    element?.setAttribute('src', previewUrl)
    return () => releaseAudioPreview(element)
  }, [previewUrl])
  const limit = Math.max(0, Math.min(AUDIO_SCENE_MAX_REFERENCE_SECONDS, sourceDuration - start))
  const selectedDuration = Math.min(duration, limit)
  const valid = Number.isFinite(sourceDuration) && sourceDuration > 0 && start >= 0 && selectedDuration > 0

  return <section aria-label="Choose audio clip" className="space-y-3 rounded-xl border border-border p-4">
    <p className="text-sm">Choose up to 30 seconds to use as a reference.</p>
    <audio ref={audio} src={previewUrl} preload="metadata" aria-label="Clip preview"
      onLoadedMetadata={event => setSourceDuration(event.currentTarget.duration)}
      onError={() => setError('Could not preview this audio. Select another reference.')}
      onTimeUpdate={event => { if (event.currentTarget.currentTime >= start + selectedDuration) event.currentTarget.pause() }} />
    <div className="flex flex-wrap gap-3">
      <label className="text-sm">Clip start (seconds)<input type="number" min={0} max={Math.max(0, sourceDuration - 0.1)} step="0.1" value={start}
        className="mt-1 block w-32 rounded-lg border border-border bg-background p-2"
        onChange={event => setStart(Math.max(0, Math.min(Number(event.target.value), Math.max(0, sourceDuration - 0.1))))} /></label>
      <label className="text-sm">Clip duration (seconds)<input type="number" min="0.1" max={limit} step="0.1" value={selectedDuration}
        className="mt-1 block w-32 rounded-lg border border-border bg-background p-2"
        onChange={event => setDuration(Math.max(0, Math.min(Number(event.target.value), limit)))} /></label>
    </div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <div className="flex flex-wrap gap-3 text-sm">
      <button type="button" disabled={!valid || !!error} onClick={() => {
        if (!audio.current) return
        audio.current.currentTime = start
        void audio.current.play().catch(() => setError('Could not preview this audio. Select another reference.'))
      }} className="rounded-lg border border-border px-3 py-2 transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50">Preview clip</button>
      <button type="button" disabled={!valid || !!error} onClick={() => onSelect({ clipStartSeconds: start, clipDurationSeconds: selectedDuration })} className="rounded-lg border border-primary bg-primary px-3 py-2 text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50">Use clip</button>
      <button type="button" onClick={onCancel} className="rounded-lg border border-border px-3 py-2 transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Cancel clip</button>
    </div>
  </section>
}
