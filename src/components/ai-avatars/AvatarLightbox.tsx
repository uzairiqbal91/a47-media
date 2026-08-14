'use client'

import { useEffect, useCallback, useState } from 'react'
import { X, ChevronLeft, ChevronRight, Download, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { AiAvatarGeneration } from '@/lib/ai/ai-avatar-models'

interface Props {
  avatars: AiAvatarGeneration[]
  currentIndex: number
  onClose: () => void
  onDelete: (id: string) => void
}

export function AvatarLightbox({ avatars, currentIndex, onClose, onDelete }: Props) {
  const [index, setIndex] = useState(currentIndex)
  const avatar = avatars[index]
  const hasPrev = index > 0
  const hasNext = index < avatars.length - 1

  // Pin the playing media per avatar id so a background reupload URL swap (HeyGen CDN →
  // Supabase) for the SAME row doesn't reload the <video> mid-playback. Re-pin only when
  // the selected id changes (arrow nav) or when the URL was not yet available.
  const [pinned, setPinned] = useState<{ id: string; url: string | null }>(
    () => ({ id: avatar?.id ?? '', url: avatar?.video_url ?? null }),
  )
  useEffect(() => {
    if (!avatar) return
    setPinned(prev => {
      if (prev.id !== avatar.id) return { id: avatar.id, url: avatar.video_url ?? null }
      if (prev.url == null && avatar.video_url) return { id: avatar.id, url: avatar.video_url }
      return prev
    })
  }, [avatar?.id, avatar?.video_url, avatar])

  const goPrev = useCallback(() => setIndex(i => Math.max(0, i - 1)), [])
  const goNext = useCallback(() => setIndex(i => Math.min(avatars.length - 1, i + 1)), [avatars.length])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      if (e.key === 'ArrowLeft') goPrev()
      if (e.key === 'ArrowRight') goNext()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, goPrev, goNext])

  if (!avatar) return null

  const playUrl = pinned.id === avatar.id ? pinned.url : avatar.video_url

  return (
    // R11 — on a phone this scrolls instead of clipping its script and actions, and the
    // 9:16 video is capped in `dvh` so a collapsing URL bar cannot push the controls off.
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/80 p-4"
      onClick={onClose}
    >
      {/* R4 — 44px hit areas on touch; `fixed` so they stay reachable while the
          overlay scrolls. Desktop keeps the original absolutely-placed icon boxes. */}
      <button
        onClick={onClose}
        className="fixed right-4 top-4 flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 lg:absolute lg:h-auto lg:w-auto lg:p-2"
        aria-label="Close avatar viewer"
      >
        <X className="h-5 w-5" aria-hidden="true" />
      </button>

      {hasPrev && (
        <button
          onClick={e => { e.stopPropagation(); goPrev() }}
          className="fixed left-2 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 lg:absolute lg:left-4 lg:h-auto lg:w-auto lg:translate-y-0 lg:p-2"
          aria-label="Previous"
        >
          <ChevronLeft className="h-6 w-6" aria-hidden="true" />
        </button>
      )}
      {hasNext && (
        <button
          onClick={e => { e.stopPropagation(); goNext() }}
          className="fixed right-2 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 lg:absolute lg:right-4 lg:h-auto lg:w-auto lg:translate-y-0 lg:p-2"
          aria-label="Next"
        >
          <ChevronRight className="h-6 w-6" aria-hidden="true" />
        </button>
      )}

      <div
        className="my-auto flex w-full max-w-md flex-col items-center gap-3"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex max-h-[55dvh] w-full items-center justify-center overflow-hidden rounded-lg bg-black lg:max-h-[78vh]">
          {playUrl ? (
            <video
              key={avatar.id}
              src={playUrl}
              controls
              autoPlay
              playsInline
              className="max-h-[55dvh] w-auto max-w-full lg:max-h-[78vh]"
            />
          ) : (
            <div className="flex aspect-[9/16] w-full max-w-72 items-center justify-center text-white/60">
              Not available
            </div>
          )}
        </div>

        <div className="w-full rounded-lg bg-white p-4">
          <p className="text-sm text-foreground">{avatar.script}</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {playUrl && (
              <a href={playUrl} download target="_blank" rel="noopener noreferrer">
                <Button variant="outline" size="sm" className="min-h-[44px] lg:min-h-0">
                  <Download className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" /> Download
                </Button>
              </a>
            )}
            <Button
              variant="ghost"
              size="sm"
              className="min-h-[44px] text-red-700 hover:text-red-800 lg:min-h-0"
              onClick={() => { onDelete(avatar.id); onClose() }}
            >
              <Trash2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" /> Delete
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
