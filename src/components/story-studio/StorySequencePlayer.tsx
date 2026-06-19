'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Pause, Play, Volume2, VolumeX, X } from 'lucide-react'
import { aspectBoxClass } from '@/lib/story-studio/aspect'

export interface SequenceClip {
  id: string
  url: string
  sceneNumber: number
  shotNumber: number
}

// Watch the finished shots play back-to-back in narrative order (scene → shot)
// so a multi-shot scene reads as one continuous flow. NOT a download — this is
// an in-place preview that auto-advances clip to clip.
export function StorySequencePlayer({
  clips, aspectRatio, onClose,
}: {
  clips: SequenceClip[]
  aspectRatio: string | null
  onClose: () => void
}) {
  const [index, setIndex] = useState(0)
  const [playing, setPlaying] = useState(true)
  // sound on by default (the player opens from a user click, so unmuted autoplay
  // is permitted); a toggle lets the user mute or recover if the browser's
  // autoplay policy force-muted the element.
  const [muted, setMuted] = useState(false)
  const videoRef = useRef<HTMLVideoElement>(null)
  const current = clips[index]

  const go = useCallback((next: number) => {
    if (next < 0 || next >= clips.length) return
    setIndex(next)
    setPlaying(true)
  }, [clips.length])

  // `clips` is the live polled array — it can shrink while the player is open
  // (e.g. a shot transiently leaves the completed set). Keep `index` in range so
  // playback never drops to an undefined clip.
  useEffect(() => {
    if (index > clips.length - 1) setIndex(Math.max(0, clips.length - 1))
  }, [clips.length, index])

  // auto-advance: when a clip ends, roll to the next; stop (pause) after the last
  const handleEnded = useCallback(() => {
    if (index + 1 < clips.length) go(index + 1)
    else setPlaying(false)
  }, [index, clips.length, go])

  // reflect play/pause + mute state onto the element when clip/intent changes.
  // muted is set imperatively (React's `muted` prop doesn't reliably reflect to
  // the DOM property). If unmuted autoplay is blocked, retry muted so playback
  // still starts and the user can unmute via the toggle.
  useEffect(() => {
    const v = videoRef.current
    if (!v) return
    v.muted = muted
    if (playing) {
      v.play().catch(() => {
        if (!v.muted) { v.muted = true; setMuted(true); v.play().catch(() => setPlaying(false)) }
        else setPlaying(false)
      })
    } else v.pause()
  }, [playing, index, muted])

  // keyboard: Esc closes, Space toggles, ←/→ navigate
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === ' ') { e.preventDefault(); setPlaying(p => !p) }
      else if (e.key === 'ArrowLeft') go(index - 1)
      else if (e.key === 'ArrowRight') go(index + 1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [index, go, onClose])

  if (!current) return null

  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/85 p-4" role="dialog" aria-modal="true">
      <button
        onClick={onClose}
        className="absolute right-4 top-4 rounded-full bg-white/10 p-2 text-white hover:bg-white/20"
        aria-label="Close sequence preview"
      >
        <X className="h-5 w-5" />
      </button>

      <div className="flex w-full max-w-md flex-col items-center gap-3">
        <p className="text-sm font-medium text-white/90">
          Scene {current.sceneNumber} · Shot {current.shotNumber}
          <span className="ml-2 text-white/50">({index + 1}/{clips.length})</span>
        </p>

        <div className={`${aspectBoxClass(aspectRatio)} w-full overflow-hidden rounded-lg border border-white/10 bg-black`}>
          <video
            ref={videoRef}
            key={current.id}
            src={current.url}
            autoPlay
            playsInline
            muted={muted}
            onEnded={handleEnded}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            className="h-full w-full object-contain"
          />
        </div>

        <div className="flex items-center gap-4">
          <button
            onClick={() => go(index - 1)} disabled={index === 0}
            className="rounded-full bg-white/10 p-2 text-white hover:bg-white/20 disabled:opacity-30"
            aria-label="Previous shot"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <button
            onClick={() => {
              // replay the whole sequence if we've stopped on the last clip
              if (!playing && index === clips.length - 1) { go(0); return }
              setPlaying(p => !p)
            }}
            className="rounded-full bg-white p-3 text-black hover:bg-white/90"
            aria-label={playing ? 'Pause' : 'Play'}
          >
            {playing ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5" />}
          </button>
          <button
            onClick={() => go(index + 1)} disabled={index === clips.length - 1}
            className="rounded-full bg-white/10 p-2 text-white hover:bg-white/20 disabled:opacity-30"
            aria-label="Next shot"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
          <button
            onClick={() => setMuted(m => !m)}
            className="rounded-full bg-white/10 p-2 text-white hover:bg-white/20"
            aria-label={muted ? 'Unmute' : 'Mute'}
            title={muted ? 'Unmute' : 'Mute'}
          >
            {muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
          </button>
        </div>

        {/* clip rail — current highlighted, click to jump */}
        <div className="flex max-w-full flex-wrap justify-center gap-1.5">
          {clips.map((c, i) => (
            <button
              key={c.id}
              onClick={() => go(i)}
              title={`Scene ${c.sceneNumber} · Shot ${c.shotNumber}`}
              className={`h-1.5 w-6 rounded-full transition-colors ${i === index ? 'bg-white' : 'bg-white/30 hover:bg-white/50'}`}
            />
          ))}
        </div>
      </div>
    </div>
  )
}
