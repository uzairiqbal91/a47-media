'use client'

import { useEffect, useRef, useState } from 'react'
import { Download, Loader2, Trash2 } from 'lucide-react'
import type { AudioSceneStatus, PublicAudioScene } from '@/lib/ai/audio-scene-model'
import { releaseAudioPreview } from './AudioClipSelector'
import { formatUsageDollars } from '@/lib/usage/prices'

const statusLabels: Record<AudioSceneStatus, string> = {
  queued: 'Queued',
  generating: 'Generating',
  completed: 'Ready',
  indeterminate: 'Checking generation',
  failed: 'Failed',
  cancelled: 'Cancelled',
}

function ScenePlayback({ url, onError }: { url: string; onError(): void }) {
  const audio = useRef<HTMLAudioElement>(null)
  useEffect(() => {
    const element = audio.current
    element?.setAttribute('src', url)
    return () => releaseAudioPreview(element)
  }, [url])
  return <audio ref={audio} controls preload="none" aria-label="Sound scene playback" src={url} onError={onError} className="h-9 min-w-0 flex-1" />
}

function SceneDownload({ url, id }: { url: string; id: string }) {
  const [downloading, setDownloading] = useState(false)
  const [error, setError] = useState('')
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])
  const download = async () => {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setDownloading(true); setError('')
    let blobUrl: string | null = null
    let anchor: HTMLAnchorElement | null = null
    try {
      const response = await fetch(url, { credentials: 'omit', cache: 'no-store', signal: controller.signal })
      if (!response.ok) throw new Error('Download failed')
      const blob = await response.blob()
      if (controller.signal.aborted) return
      blobUrl = URL.createObjectURL(blob)
      anchor = document.createElement('a')
      anchor.href = blobUrl
      anchor.download = `sound-scene-${id.slice(0, 8)}.mp3`
      document.body.appendChild(anchor)
      anchor.click()
    } catch {
      if (!controller.signal.aborted) setError('Could not download this audio. Refresh the page for a fresh link and try again.')
    } finally {
      anchor?.remove()
      if (blobUrl) {
        const downloadUrl = blobUrl
        // Firefox can start fetching the download after click() returns.
        setTimeout(() => URL.revokeObjectURL(downloadUrl), 10_000)
      }
      request.current = null
      if (!controller.signal.aborted) setDownloading(false)
    }
  }
  return <>
    <button type="button" aria-label="Download MP3" disabled={downloading} onClick={() => void download()} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted disabled:opacity-50">
      {downloading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
    </button>
    {error && <p role="alert" className="w-full text-xs text-destructive">{error}</p>}
  </>
}

export function SoundSceneHistoryList({ generations, onDelete, onOpen, deletingId, active = true, showHeading = true }: {
  generations: PublicAudioScene[]
  onDelete(id: string): void
  onOpen?(scene: PublicAudioScene): void
  deletingId?: string | null
  active?: boolean
  showHeading?: boolean
}) {
  const [expired, setExpired] = useState<Record<string, boolean>>({})
  return <section aria-label="Sound scene library" className="space-y-3">
    {showHeading && <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Library</h2>}
    {!generations.length && <p className="text-sm text-muted-foreground">Your generated sound scenes appear here.</p>}
    <ul className="space-y-3">{generations.map(scene => {
      const pending = ['queued', 'generating', 'indeterminate'].includes(scene.status)
      const deletable = scene.status === 'completed' || (scene.status === 'failed' && scene.creditsRefunded)
      return <li key={scene.id} className="rounded-xl border border-border bg-card p-4 shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <button type="button" data-media-key={`voice:sound-scene:${scene.id}`} onClick={() => onOpen?.(scene)} className="min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`Open sound scene: ${scene.prompt}`}>
            <p className="line-clamp-2 text-sm" title={scene.prompt}>{scene.prompt}</p>
          </button>
          {deletable && <button type="button" aria-label="Delete sound scene" disabled={!!deletingId} onClick={() => onDelete(scene.id)} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-destructive/10 hover:text-destructive disabled:opacity-50">
            {deletingId === scene.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
          </button>}
        </div>
        <button type="button" onClick={() => onOpen?.(scene)} className="mt-1 block text-left text-xs text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{scene.outputDurationSeconds ? `${Math.round(scene.outputDurationSeconds)}s` : `${scene.requestedDurationSeconds}s requested`} · {formatUsageDollars(scene.creditsCharged)} · {new Date(scene.createdAt).toLocaleString()}</button>
        <p role={pending ? 'status' : undefined} className="mt-3 flex items-center gap-2 text-sm">{pending && <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />}{statusLabels[scene.status]}</p>
        {scene.status === 'indeterminate' && <p className="mt-1 text-xs text-muted-foreground">We’re checking whether your audio finished. Your request is saved. Check back later; do not submit it again.</p>}
        {scene.status === 'failed' && <p className="mt-1 text-xs text-destructive">{scene.errorMessage ?? 'Audio generation failed.'} {scene.creditsRefunded ? `${formatUsageDollars(scene.creditsCharged)} returned.` : 'Your refund is being checked.'}</p>}
        {scene.status === 'cancelled' && scene.creditsRefunded && <p className="mt-1 text-xs text-muted-foreground">{formatUsageDollars(scene.creditsCharged)} returned.</p>}
        {scene.status === 'completed' && scene.outputUrl && active && <div className="mt-3 flex min-w-0 flex-wrap items-center gap-2">
          <ScenePlayback url={scene.outputUrl} onError={() => setExpired(value => ({ ...value, [scene.id]: true }))} />
          <SceneDownload url={scene.outputUrl} id={scene.id} />
        </div>}
        {scene.status === 'completed' && (!scene.outputUrl || expired[scene.id]) && <p className="mt-2 text-xs text-muted-foreground">This playback link has expired. Refresh the page to get a fresh one.</p>}
      </li>
    })}</ul>
  </section>
}
