'use client'

/**
 * A47 New Direction · Player controls (Figma 98:1211). Batch 2.
 * Goes to: src/components/creation/audio-player.tsx
 * Replaces: the native <audio controls> in the audio history rows and the audio preview, in the new look.
 *   The browser's own controls can't take the tokens (and differ per browser), so this draws them over a
 *   hidden <audio>: play / pause · "0:00 / 0:08" · seek · mute.
 *
 * Surfaces: `stage` (rows and the preview media pane, text/on-stage) or `panel` (white).
 * Keyboard: every control is a real button / range. The seek range reads "0:03 of 0:08".
 * Behaviour kept from today's players:
 *   - preload="none": nothing downloads until play (signed URLs, and 50 rows on a page);
 *   - `active` false pauses it (the Audio studio keeps inactive modes mounted, hidden);
 *   - on unmount the element is released (src removed), as SoundSceneHistoryList does;
 *   - `onError` lets the row say the signed link expired.
 * Only one player plays at a time (the same custom-event idea as VoiceStudio's sample previews).
 */

import { useEffect, useId, useRef, useState } from 'react'
import { Pause, Play, Volume2, VolumeX } from 'lucide-react'
import { releaseAudioPreview } from '@/components/audio-studio/AudioClipSelector'
import { cn } from '@/lib/utils'
import { PlainButton } from '@/components/ui/plain-button'

const PLAY_EVENT = 'a47:audio-player-play'

export function formatAudioTime(seconds: number | null | undefined): string {
  if (!seconds || !Number.isFinite(seconds) || seconds < 0) return '0:00'
  const whole = Math.floor(seconds)
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

export interface AudioPlayerProps {
  src: string
  /** What's playing, for the control names: "Play Aurora · Morning voiceover". */
  label: string
  /** Shown before the file's metadata loads (preload="none"), e.g. the generation's duration. */
  durationHint?: number | null
  active?: boolean
  surface?: 'stage' | 'panel'
  onError?: () => void
  className?: string
}

export function AudioPlayer({ src, label, durationHint, active = true, surface = 'stage', onError, className }: AudioPlayerProps) {
  const audioRef = useRef<HTMLAudioElement>(null)
  const token = useId()
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(durationHint ?? 0)
  const [muted, setMuted] = useState(false)

  useEffect(() => {
    if (!active) audioRef.current?.pause()
  }, [active])

  useEffect(() => {
    const audio = audioRef.current
    // Set here as well as in JSX: the previous cleanup removes `src` after React has written the new one
    // (same as SoundSceneHistoryList's ScenePlayback).
    audio?.setAttribute('src', src)
    setTime(0)
    setPlaying(false)
    return () => releaseAudioPreview(audio)
  }, [src])

  useEffect(() => {
    const pauseOthers = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== token) audioRef.current?.pause()
    }
    window.addEventListener(PLAY_EVENT, pauseOthers)
    return () => window.removeEventListener(PLAY_EVENT, pauseOthers)
  }, [token])

  const toggle = async () => {
    const audio = audioRef.current
    if (!audio) return
    if (!audio.paused) {
      audio.pause()
      return
    }
    window.dispatchEvent(new CustomEvent(PLAY_EVENT, { detail: token }))
    try {
      await audio.play()
    } catch {
      // Autoplay rules or a dead link: the element's own error event reports the link.
    }
  }

  const stage = surface === 'stage'
  const focus = stage
    ? 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stage-accent focus-visible:ring-offset-2 focus-visible:ring-offset-stage-card'
    : 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card'
  const total = duration || durationHint || 0

  return (
    <div className={cn('flex min-w-0 items-center gap-3', className)}>
      <audio
        ref={audioRef}
        src={src}
        preload="none"
        aria-label={label}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
        onLoadedMetadata={(event) => {
          if (Number.isFinite(event.currentTarget.duration)) setDuration(event.currentTarget.duration)
        }}
        onError={onError}
      />
      <PlainButton
        data-audio-play
        aria-label={`${playing ? 'Pause' : 'Play'} ${label}`}
        onClick={() => void toggle()}
        className={cn(
          'a47-press-icon flex size-10 shrink-0 items-center justify-center rounded-pill',
          stage ? 'bg-stage-control text-stage-foreground' : 'bg-muted text-foreground',
          focus,
        )}
      >
        {playing ? <Pause aria-hidden="true" className="size-4" strokeWidth={1.75} /> : <Play aria-hidden="true" className="size-4" strokeWidth={1.75} />}
      </PlainButton>
      <span className={cn('type-caption shrink-0 tabular-nums', stage ? 'text-stage-muted' : 'text-muted-foreground')}>
        {formatAudioTime(time)} / {formatAudioTime(total)}
      </span>
      <input
        type="range"
        min={0}
        max={total || 1}
        step={0.1}
        value={Math.min(time, total || 1)}
        disabled={!total}
        aria-label={`Seek ${label}`}
        aria-valuetext={`${formatAudioTime(time)} of ${formatAudioTime(total)}`}
        onChange={(event) => {
          const audio = audioRef.current
          if (!audio) return
          audio.currentTime = Number(event.target.value)
          setTime(audio.currentTime)
        }}
        className={cn('h-11 min-w-0 flex-1 cursor-pointer disabled:cursor-default', stage ? 'accent-stage-foreground' : 'accent-primary', focus)}
      />
      <PlainButton
        aria-label={muted ? `Unmute ${label}` : `Mute ${label}`}
        aria-pressed={muted}
        onClick={() => {
          const audio = audioRef.current
          if (!audio) return
          audio.muted = !audio.muted
          setMuted(audio.muted)
        }}
        className={cn(
          'a47-press-icon flex size-10 shrink-0 items-center justify-center rounded-control',
          stage ? 'text-stage-muted hover-fine:bg-stage-control' : 'text-muted-foreground hover-fine:bg-muted',
          focus,
        )}
      >
        {muted ? <VolumeX aria-hidden="true" className="size-[18px]" strokeWidth={1.75} /> : <Volume2 aria-hidden="true" className="size-[18px]" strokeWidth={1.75} />}
      </PlainButton>
    </div>
  )
}
