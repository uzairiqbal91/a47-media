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
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
      onClick={onClose}
    >
      <button
        onClick={onClose}
        className="absolute right-4 top-4 rounded-full bg-white/10 p-2 text-white hover:bg-white/20"
        aria-label="Close"
      >
        <X className="h-5 w-5" />
      </button>

      {hasPrev && (
        <button
          onClick={e => { e.stopPropagation(); goPrev() }}
          className="absolute left-4 rounded-full bg-white/10 p-2 text-white hover:bg-white/20"
          aria-label="Previous"
        >
          <ChevronLeft className="h-6 w-6" />
        </button>
      )}
      {hasNext && (
        <button
          onClick={e => { e.stopPropagation(); goNext() }}
          className="absolute right-4 top-1/2 rounded-full bg-white/10 p-2 text-white hover:bg-white/20"
          aria-label="Next"
        >
          <ChevronRight className="h-6 w-6" />
        </button>
      )}

      <div
        className="flex max-h-full w-full max-w-md flex-col items-center gap-3"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex max-h-[78vh] items-center justify-center overflow-hidden rounded-lg bg-black">
          {playUrl ? (
            <video
              key={avatar.id}
              src={playUrl}
              controls
              autoPlay
              playsInline
              className="max-h-[78vh] w-auto"
            />
          ) : (
            <div className="flex aspect-[9/16] w-72 items-center justify-center text-white/60">
              Not available
            </div>
          )}
        </div>

        <div className="w-full rounded-lg bg-white p-4">
          <p className="text-sm text-foreground">{avatar.script}</p>
          <div className="mt-3 flex items-center gap-2">
            {playUrl && (
              <a href={playUrl} download target="_blank" rel="noopener noreferrer">
                <Button variant="outline" size="sm">
                  <Download className="mr-1.5 h-3.5 w-3.5" /> Download
                </Button>
              </a>
            )}
            <Button
              variant="ghost"
              size="sm"
              className="text-red-700 hover:text-red-800"
              onClick={() => { onDelete(avatar.id); onClose() }}
            >
              <Trash2 className="mr-1.5 h-3.5 w-3.5" /> Delete
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
