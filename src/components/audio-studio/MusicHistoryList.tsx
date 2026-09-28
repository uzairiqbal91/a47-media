'use client'

import { useEffect, useRef } from 'react'
import { Download, Loader2, Trash2 } from 'lucide-react'
import { downloadFile } from '@/components/ai-videos/utils'
import type { PublicMusicGeneration } from '@/lib/ai/music-model'

const statusLabels = {
  queued: 'Queued', generating: 'Generating', completed: 'Ready',
  indeterminate: 'Needs review', failed: 'Failed',
} as const

function MusicPlayback({ url }: { url: string }) {
  const element = useRef<HTMLAudioElement>(null)
  useEffect(() => {
    const audio = element.current
    return () => { audio?.pause(); audio?.removeAttribute('src') }
  }, [url])
  return <audio ref={element} src={url} controls preload="none" aria-label="Music playback" className="h-9 min-w-0 flex-1" />
}

export function MusicHistoryList({ generations, active, onOpen, onDelete, deletingId }: {
  generations: PublicMusicGeneration[]
  active: boolean
  onOpen(generation: PublicMusicGeneration): void
  onDelete(id: string): void
  deletingId?: string | null
}) {
  return <section aria-label="Music creations" className="space-y-3">
    {!generations.length && <p className="text-sm text-muted-foreground">Your songs and background music appear here.</p>}
    <ul className="space-y-3">{generations.map(generation => {
      const checkingSubmission = generation.status === 'indeterminate' && generation.submissionUnconfirmed
      const pending = ['queued', 'generating'].includes(generation.status) || checkingSubmission
      const deletable = generation.status === 'completed' || (generation.status === 'failed' && generation.creditsRefunded)
      return <li key={generation.id} className="rounded-xl border border-border bg-card p-4 shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <button type="button" data-media-key={`voice:music:${generation.id}`} onClick={() => onOpen(generation)} className="min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`Open music: ${generation.brief}`}>
            <p className="line-clamp-2 text-sm" title={generation.brief}>{generation.brief}</p>
          </button>
          {deletable && <button type="button" aria-label="Delete music" disabled={!!deletingId} onClick={() => onDelete(generation.id)} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-destructive/10 hover:text-destructive disabled:opacity-50">
            {deletingId === generation.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
          </button>}
        </div>
        <button type="button" onClick={() => onOpen(generation)} className="mt-1 block text-left text-xs text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{generation.trackType === 'song' ? 'Song' : 'Background music'} · {generation.outputDurationSeconds ? `${Math.round(generation.outputDurationSeconds)}s` : generation.length === 'clip' ? '30-second clip' : 'Longer track'} · {generation.creditsCharged} credit{generation.creditsCharged === 1 ? '' : 's'} · {new Date(generation.createdAt).toLocaleString()}</button>
        <p role={pending ? 'status' : undefined} className="mt-3 flex items-center gap-2 text-sm">{pending && <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />}{checkingSubmission ? 'Checking submission' : statusLabels[generation.status]}</p>
        {checkingSubmission && <p className="mt-1 text-xs text-muted-foreground">We’re confirming whether the request was saved. Refresh before trying again.</p>}
        {generation.status === 'indeterminate' && !checkingSubmission && <p className="mt-1 text-xs text-muted-foreground">This track needs manual review. Your request and credits are saved; the outcome will update here.</p>}
        {generation.status === 'failed' && <p className="mt-1 text-xs text-destructive">{generation.errorMessage ?? 'Music generation failed. Please try again.'} {generation.creditsRefunded ? `${generation.creditsCharged} credit${generation.creditsCharged === 1 ? '' : 's'} refunded.` : 'Your refund is being checked.'}</p>}
        {generation.status === 'completed' && generation.outputUrl && active && <div className="mt-3 flex min-w-0 items-center gap-2">
          <MusicPlayback url={generation.outputUrl} />
          <button type="button" aria-label="Download MP3" onClick={() => void downloadFile(generation.outputUrl!, `music-${generation.id.slice(0, 8)}.mp3`)} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted"><Download className="h-4 w-4" /></button>
        </div>}
        {generation.status === 'completed' && !generation.outputUrl && <p className="mt-2 text-xs text-muted-foreground">Playback link unavailable. Refresh for a new link.</p>}
      </li>
    })}</ul>
  </section>
}
