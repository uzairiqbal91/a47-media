'use client'

import { useState } from 'react'
import { Trash2, Play } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { AvatarLightbox } from './AvatarLightbox'
import type { AiAvatarGeneration } from '@/lib/ai/ai-avatar-models'

interface Props {
  avatars: AiAvatarGeneration[]
  onDelete: (id: string) => void
}

function StatusBadge({ status }: { status: AiAvatarGeneration['status'] }) {
  const map: Record<string, string> = {
    pending: 'bg-muted text-muted-foreground',
    processing: 'bg-amber-100 text-amber-800',
    downloading: 'bg-amber-100 text-amber-800',
    completed: 'bg-emerald-100 text-emerald-800',
    failed: 'bg-red-100 text-red-800',
    cancelled: 'bg-muted text-muted-foreground',
  }
  const label = status === 'downloading' ? 'processing' : status
  return <span className={`rounded px-2 py-0.5 text-xs capitalize ${map[status] ?? ''}`}>{label}</span>
}

export function AvatarHistoryList({ avatars, onDelete }: Props) {
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null)

  if (avatars.length === 0) {
    return (
      <div className="text-muted-foreground flex h-full items-center justify-center text-sm">
        Your avatar videos will appear here.
      </div>
    )
  }

  return (
    <>
      {/* R12 — one column at 320px. Two 9:16 portraits across a 320px screen left each
          about 140px wide with a status badge and a delete control underneath. */}
      <div className="grid grid-cols-1 min-[420px]:grid-cols-2 gap-4 lg:grid-cols-3">
        {avatars.map((a, i) => {
          const inProgress = ['pending', 'processing', 'downloading'].includes(a.status)
          const playable = a.status === 'completed' && !!a.video_url
          return (
            <div key={a.id} className="border-editorial-rule overflow-hidden rounded-md border">
              <button
                type="button"
                disabled={!playable}
                onClick={() => playable && setLightboxIndex(i)}
                aria-label={playable ? 'Play avatar video' : 'Avatar video not ready'}
                className="group relative block aspect-[9/16] w-full bg-muted"
              >
                {a.thumbnail_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={a.thumbnail_url} alt="" className="h-full w-full object-cover" />
                ) : (
                  <div className="h-full w-full" />
                )}
                {inProgress && (
                  <div className="absolute inset-0 flex items-center justify-center bg-black/30">
                    <span className="animate-pulse text-xs font-medium text-white">Generating…</span>
                  </div>
                )}
                {playable && (
                  <div className="absolute inset-0 flex items-center justify-center bg-black/0 transition group-hover:bg-black/20">
                    {/* Already visible without hover — the hover only deepens it — so
                        R3 needs nothing here beyond the button's accessible name. */}
                    <span className="rounded-full bg-white/90 p-3 opacity-80 transition group-hover:opacity-100">
                      <Play className="h-5 w-5 fill-black text-black" aria-hidden="true" />
                    </span>
                  </div>
                )}
              </button>
              <div className="space-y-2 p-3">
                <div className="flex items-center justify-between">
                  <StatusBadge status={a.status} />
                  {/* R4 — 44px on touch, the original 28px icon button from `lg` up. */}
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Delete avatar video"
                    className="h-11 w-11 lg:h-7 lg:w-7"
                    onClick={() => onDelete(a.id)}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                </div>
                <p className="text-muted-foreground line-clamp-2 text-xs">{a.script}</p>
                {a.status === 'failed' && a.error_message && (
                  <p className="text-xs text-red-700">{a.error_message}</p>
                )}
              </div>
            </div>
          )
        })}
      </div>

      {lightboxIndex !== null && avatars[lightboxIndex] && (
        <AvatarLightbox
          avatars={avatars}
          currentIndex={lightboxIndex}
          onClose={() => setLightboxIndex(null)}
          onDelete={onDelete}
        />
      )}
    </>
  )
}
