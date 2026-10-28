'use client'

/**
 * ENG-1312 · Sound scene, Voiceover and Music Creations on the same card as Image and Video. A completed item is
 * a CreationCard (kind `audio`) with the waveform cover, one short detail line and one action, Download.
 * Playback, Delete and Recreate live in the preview. Running items use the ENG-1307 generating tile; failed
 * Sound scene and Music items use the shared "Didn't work" tile. List view is the ENG-1311 row.
 */

import { CreationCard } from './creation-card'
import { CreationRow, StageList } from './creation-row'
import { StageGrid } from '@/components/patterns/StudioHeader'
import { formatAudioTime } from './audio-player'
import { useBlobDownload } from './use-blob-download'
import type { CreationResultSort, CreationResultView } from './CreationResultsToolbar'
import { estimateGenerationSeconds } from '@/lib/studio/generation-estimate'

export const AUDIO_COVER = '/studio/voice-cover.jpg'

export interface AudioCreation {
  id: string
  /** The media key the preview returns focus to (`voice:sound-scene:<id>`). */
  key: string
  title: string
  /** "Seed Audio 1.0 · 0:03 · MP3" */
  detail: string
  createdAt: string
  state: 'ready' | 'generating' | 'failed'
  /** Leads a running tile's time line, e.g. "Checking whether it finished". */
  lead?: string
  /** A failed tile's line: "Usage returned". */
  failedMeta?: string
  url: string | null
  filename: string
  format: 'MP3' | 'WAV'
}

/** "Seed Audio 1.0 · 0:03 · MP3": the model or voice, the length when known, the format. */
export function audioDetail(source: string, seconds: number | null | undefined, format: 'MP3' | 'WAV'): string {
  return [source, seconds ? formatAudioTime(seconds) : null, format].filter(Boolean).join(' · ')
}

export function sortAudioCreations<T extends { createdAt: string }>(items: readonly T[], sort: CreationResultSort): T[] {
  const direction = sort === 'newest' ? -1 : 1
  return [...items].sort((a, b) => direction * (Date.parse(a.createdAt) - Date.parse(b.createdAt)))
}

export interface AudioCreationsProps {
  items: AudioCreation[]
  view: CreationResultView
  sort: CreationResultSort
  label: string
  selectedKey?: string | null
  onOpen: (item: AudioCreation) => void
  /** "Try again" on a failed tile: refills the panel with its settings. */
  onRetry?: (item: AudioCreation) => void
}

export function AudioCreations({ items, view, sort, label, selectedKey, onOpen, onRetry }: AudioCreationsProps) {
  const { download, busyKeys } = useBlobDownload()
  const sorted = sortAudioCreations(items, sort)
  const downloadFor = (item: AudioCreation) => item.state === 'ready' && item.url ? {
    busy: busyKeys.has(item.key),
    format: item.format,
    onDownload: () => void download(item.key, item.url!, item.filename),
  } : undefined
  const estimate = estimateGenerationSeconds({ kind: 'audio' })

  if (view === 'list') return (
    <StageList label={label}>
      {sorted.filter(item => item.state !== 'failed').map(item => (
        <CreationRow key={item.key} id={item.key} kind="audio" title={item.title} detail={item.detail} createdAt={item.createdAt}
          selected={item.key === selectedKey} onOpen={() => onOpen(item)} download={downloadFor(item)}
          generating={item.state === 'generating' ? { startedAt: item.createdAt, estimateSeconds: estimate } : undefined} />
      ))}
    </StageList>
  )

  return (
    <StageGrid compact label={label}>
      {sorted.map(item => (
        <CreationCard
          key={item.key}
          id={item.key}
          kind="audio"
          state={item.state === 'ready' ? (item.key === selectedKey ? 'selected' : 'default') : item.state}
          title={item.title}
          meta={item.state === 'failed' ? item.failedMeta ?? 'Didn’t work' : item.detail}
          src={AUDIO_COVER}
          startedAt={item.createdAt}
          estimateSeconds={estimate}
          lead={item.lead}
          onOpen={() => onOpen(item)}
          onRetry={onRetry ? () => onRetry(item) : undefined}
          download={downloadFor(item)}
        />
      ))}
    </StageGrid>
  )
}
