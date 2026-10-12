'use client'

import { Download, Loader2, MoreHorizontal, Trash2 } from 'lucide-react'
import { AudioRow, type AudioRowProps } from './audio-row'
import { AudioPlayer } from './audio-player'
import { MediaCard } from './media-card'

export function SavedAudioCard({ onRecreate, ...props }: AudioRowProps & { onRecreate?: () => void }) {
  if (props.state !== 'ready') return <AudioRow {...props} extra={<>
    {props.extra}
    {props.state === 'failed' && onRecreate && <button type="button" aria-label={`Recreate ${props.title}`} onClick={onRecreate} className="mt-2 min-h-9 self-start rounded-pill bg-primary-dark px-3 py-2 text-sm text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stage-accent">Recreate</button>}
  </>} />
  return <MediaCard title={props.title} detail={[props.description, props.meta, props.note].filter(Boolean).join(' · ')}
    posterSrc="/studio/audio-thumb.jpg" kind="audio" aspectRatio={1} mediaKey={props.mediaKey}
    onOpen={props.onOpen} openLabel={props.openLabel} onRecreate={onRecreate} className="saved-audio-card"
    actions={<>
      {props.onOpen && <button type="button" aria-label={`More actions for ${props.title}`} onClick={props.onOpen} className="saved-card-more size-11 items-center justify-center rounded-pill bg-black/50 text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stage-accent"><MoreHorizontal aria-hidden="true" className="size-4" /></button>}
      {props.audioUrl && <div className="saved-card-audio-player absolute inset-x-1 top-12 rounded-control bg-black/50 px-2"><AudioPlayer src={props.audioUrl} label={props.title} durationHint={props.durationHint} active={props.active} onError={props.onAudioError} className="gap-1" /></div>}
      {props.download && <button type="button" data-card-secondary aria-label={props.download.label} onClick={props.download.onDownload} disabled={props.download.busy} className="flex size-9 items-center justify-center rounded-pill bg-black/50 text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stage-accent">{props.download.busy ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : <Download aria-hidden="true" className="size-4" />}</button>}
      {props.onDelete && <button type="button" data-card-secondary aria-label={props.deleteLabel ?? 'Delete'} onClick={props.onDelete} disabled={props.deleteDisabled} className="flex size-9 items-center justify-center rounded-pill bg-black/50 text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stage-accent">{props.deleting ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : <Trash2 aria-hidden="true" className="size-4" />}</button>}
      {props.download?.error && <p role="alert" className="absolute inset-x-0 top-24 rounded-control bg-black/80 p-2 text-xs text-white">{props.download.error}</p>}
      {props.extra && <div className="absolute inset-x-0 top-28 rounded-control bg-black/80 p-2 text-xs text-white">{props.extra}</div>}
    </>} />
}
