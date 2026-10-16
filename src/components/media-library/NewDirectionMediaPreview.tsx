'use client'

/**
 * A47 New Direction · Library / audio previews on the batch 1 PreviewDialog (Figma 08 image, AU11 audio).
 * Goes to: src/components/media-library/NewDirectionMediaPreview.tsx
 * Wired by: MediaDetailDialog with appearance="new-direction" (Library, and the Audio studio's rows).
 *   Video keeps VideoPreviewDialog (its redesign is the Video PR).
 *
 * Same behaviour as today's LibraryImagePreview / LegacyMediaDetailDialog: rename (1–120 characters,
 * Enter / blur saves, Esc cancels), favourite (optimistic, rolls back on error), download, the create
 * action (Create variation · Animate in Video · Edit script · Edit scene · Make another), delete that asks
 * first. Audio: the cover + script sit in the media pane with the player under them (AU11); Download
 * uses the file's real format (a WAV voiceover saves as .wav, not .mp3 as today's audio dialog does).
 * Music lyrics keep today's Copy lyrics action (clipboard write of musicLyrics).
 */

import { useEffect, useState } from 'react'
import { Download, FileAudio, Pencil, RotateCcw, Sparkles, Video, WandSparkles } from 'lucide-react'
import { PreviewDialog, type PreviewSetting } from '@/components/creation/preview-dialog'
import { RecipePrompt } from '@/components/creation/recipe-panel'
import { AudioPlayer, formatAudioTime } from '@/components/creation/audio-player'
import { downloadFile } from '@/components/ai-videos/utils'
import type { MediaLibraryItem } from '@/lib/media-library/types'
import { canRecreateLibraryItem } from '@/lib/dashboard/saved-recreation'
import { imageModelDisplay } from '@/lib/ai/ai-image-models'
import { formatUsageDollars } from '@/lib/usage/prices'

type Metadata = Pick<MediaLibraryItem, 'title' | 'isFavorite'>

export interface NewDirectionPreviewProps {
  open: boolean
  item: MediaLibraryItem
  items: MediaLibraryItem[]
  onOpenChange: (open: boolean) => void
  onOpenItem?: (item: MediaLibraryItem) => void
  onUpdate: (item: MediaLibraryItem, update: Partial<Metadata>) => Promise<void>
  onDelete: (item: MediaLibraryItem) => Promise<void>
  onCreate: (item: MediaLibraryItem, mode?: MediaLibraryItem['type']) => void
  /** Opens the studio with this item's saved settings (ENG-1309: Recreate moved here from the card). */
  onRecreate?: (item: MediaLibraryItem) => void
}

/** Rename + favourite state shared by both previews (the same rules as LibraryImagePreview). */
function usePreviewMetadata(item: MediaLibraryItem, onUpdate: NewDirectionPreviewProps['onUpdate']) {
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState(item.title)
  const [titleError, setTitleError] = useState<string | null>(null)
  const [favorite, setFavorite] = useState(item.isFavorite)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setTitle(item.title)
    setFavorite(item.isFavorite)
    setEditing(false)
    setTitleError(null)
    setError(null)
  }, [item.key, item.isFavorite, item.title])

  const cancelEditing = () => {
    setEditing(false)
    setTitle(item.title)
    setTitleError(null)
  }

  const saveTitle = async () => {
    const trimmed = title.trim()
    if (!trimmed) { setTitleError('A title is required.'); return }
    if (trimmed.length > 120) { setTitleError('Titles can be up to 120 characters.'); return }
    if (trimmed === item.title) { setEditing(false); return }
    try {
      await onUpdate(item, { title: trimmed })
      setEditing(false)
      setTitleError(null)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save title.')
      setTitle(item.title)
    }
  }

  const setFavourite = async (next: boolean) => {
    const previous = favorite
    setFavorite(next)
    setError(null)
    try {
      await onUpdate(item, { isFavorite: next })
    } catch (reason) {
      setFavorite(previous)
      setError(reason instanceof Error ? reason.message : 'Could not save favourite.')
    }
  }

  const titleContent = editing ? (
    <div>
      <label className="sr-only" htmlFor="creation-title">Creation title</label>
      <input
        id="creation-title"
        aria-label="Creation title"
        value={title}
        autoFocus
        onChange={(event) => { setTitle(event.target.value); setTitleError(null) }}
        onBlur={() => void saveTitle()}
        onKeyDown={(event) => {
          if (event.key === 'Enter') void saveTitle()
          if (event.key === 'Escape') { event.stopPropagation(); cancelEditing() }
        }}
        className="type-body-md h-10 w-full rounded-control bg-stage-foreground/[0.06] px-3 text-stage-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stage-accent"
      />
      {titleError && <p className="type-body-sm mt-2 text-[#F97066]">{titleError}</p>}
    </div>
  ) : undefined

  return {
    favorite,
    setFavourite,
    error,
    setError,
    titleContent,
    startRename: () => setEditing(true),
    onEscapeKeyDown: (event: KeyboardEvent) => {
      if (editing) { event.preventDefault(); cancelEditing() }
    },
  }
}

function neighbours(item: MediaLibraryItem, items: MediaLibraryItem[]) {
  const index = items.findIndex((candidate) => candidate.key === item.key)
  return {
    index: Math.max(index, 0),
    previous: index > 0 ? items[index - 1] : null,
    next: index >= 0 && index < items.length - 1 ? items[index + 1] : null,
  }
}

const capitalise = (value: string) => (value ? value.charAt(0).toUpperCase() + value.slice(1) : value)

export function NewDirectionImagePreview({ open, item, items, onOpenChange, onOpenItem, onUpdate, onDelete, onCreate, onRecreate }: NewDirectionPreviewProps) {
  const meta = usePreviewMetadata(item, onUpdate)
  const { index, previous, next } = neighbours(item, items)
  return (
    <PreviewDialog
      open={open}
      onOpenChange={onOpenChange}
      itemKey={item.key}
      noun="image"
      title={item.title}
      status={`Image · ${capitalise(item.status)}`}
      src={item.mediaUrl}
      alt={item.title}
      mediaFallback={<p className="type-body-sm text-stage-muted">{item.status === 'failed' ? 'This image didn’t work.' : capitalise(item.status)}</p>}
      index={index}
      total={items.length}
      onPrevious={previous && onOpenItem ? () => onOpenItem(previous) : undefined}
      onNext={next && onOpenItem ? () => onOpenItem(next) : undefined}
      prompt={item.prompt ?? 'No prompt available.'}
      settings={item.model ? [{ label: 'Model', value: imageModelDisplay(item.model)?.label ?? item.model }] : []}
      primaryAction={{ label: 'Create variation', icon: WandSparkles, onSelect: () => onCreate(item) }}
      secondaryActions={[
        { label: 'Regenerate', icon: RotateCcw, onSelect: () => onCreate(item) },
        {
          label: 'Download',
          icon: Download,
          disabled: !item.mediaUrl,
          onSelect: () => { if (item.mediaUrl) void downloadFile(item.mediaUrl, `image-${item.id.slice(0, 8)}.png`) },
        },
        { label: 'Animate in Video', icon: Video, onSelect: () => onCreate(item, 'video') },
        ...recreateAction(item, onRecreate),
      ]}
      favourite={meta.favorite}
      onFavouriteChange={(next) => void meta.setFavourite(next)}
      onRename={meta.startRename}
      titleContent={meta.titleContent}
      error={meta.error}
      onDelete={async () => {
        meta.setError(null)
        await onDelete(item)
        onOpenChange(false)
      }}
      onEscapeKeyDown={meta.onEscapeKeyDown}
    />
  )
}

const AUDIO_KIND: Record<NonNullable<MediaLibraryItem['audioSourceKind']>, string> = {
  'sound-scene': 'Sound scene', music: 'Music', voiceover: 'Voiceover', 'story-voice': 'Voiceover', 'reel-voice': 'Voiceover',
}

/** WAV voiceovers (DashScope) are stored as .wav; everything else in audio is MP3. */
export function audioFormat(item: MediaLibraryItem): 'WAV' | 'MP3' {
  if (item.audioSourceKind === 'sound-scene' || item.audioSourceKind === 'music' || !item.mediaUrl) return 'MP3'
  try {
    return new URL(item.mediaUrl, 'https://a47.invalid').pathname.toLowerCase().endsWith('.wav') ? 'WAV' : 'MP3'
  } catch {
    return 'MP3'
  }
}

export function NewDirectionAudioPreview({ open, item, items, onOpenChange, onOpenItem, onUpdate, onDelete, onCreate, onRecreate }: NewDirectionPreviewProps) {
  const meta = usePreviewMetadata(item, onUpdate)
  const { index, previous, next } = neighbours(item, items)
  const [expired, setExpired] = useState(false)
  useEffect(() => setExpired(false), [item.key])

  const kind = AUDIO_KIND[item.audioSourceKind ?? 'voiceover']
  const format = audioFormat(item)
  const scene = item.audioSourceKind === 'sound-scene'
  const music = item.audioSourceKind === 'music'
  const action = music ? 'Make another' : scene ? 'Edit scene' : 'Edit script'
  const statusLabel = item.status === 'indeterminate' ? 'Checking generation' : capitalise(item.status)
  const length = item.durationSeconds != null ? formatAudioTime(item.durationSeconds) : null

  const settings: PreviewSetting[] = [
    ...(!scene && !music ? [{ label: 'Voice', value: item.voiceLabel ?? 'Legacy voice' }] : []),
    { label: 'Model', value: item.modelLabel ?? (scene ? 'Seed Audio 1.0' : 'Voice model') },
    ...(music ? [{ label: 'Track', value: item.musicTrackType === 'song' ? 'Song' : 'Background music' }] : []),
    ...(scene && item.requestedDurationSeconds != null ? [{ label: 'Requested', value: `${item.requestedDurationSeconds} s` }] : []),
    { label: 'Length', value: length ?? '—' },
    { label: 'Format', value: format },
    ...(!scene && !music && item.prompt ? [{ label: 'Characters', value: Array.from(item.prompt.trim()).length.toLocaleString() }] : []),
    // ENG-1142: amounts are usage in US cents, shown as dollars.
    ...(item.creditsCharged != null ? [{ label: 'Usage', value: `${formatUsageDollars(item.creditsCharged)}${item.refunded ? ' · Returned' : ''}` }] : []),
  ]

  const media = (
    <div className="flex size-full items-center justify-center">
      <div className="flex aspect-[4/5] max-h-full w-full max-w-[520px] flex-col gap-4">
        <div className="relative min-h-0 flex-1 overflow-hidden rounded-card bg-stage">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/studio/voice-cover.jpg" alt="" className="absolute inset-0 size-full object-cover" />
          <div className="absolute inset-x-0 bottom-0 flex flex-col gap-2 bg-gradient-to-t from-stage-card via-stage-card/80 to-transparent px-6 pb-6 pt-16">
            <p className="type-eyebrow text-stage-muted">{kind}{item.voiceLabel && !scene && !music ? ` · ${item.voiceLabel}` : ''}</p>
          </div>
        </div>
        {item.mediaUrl && !expired ? (
          <AudioPlayer src={item.mediaUrl} label={item.title} durationHint={item.durationSeconds} active={open} onError={() => setExpired(true)} />
        ) : (
          <p className="type-body-sm text-stage-muted">
            {item.status === 'failed'
              ? `${item.errorMessage ?? 'This audio didn’t work.'}${item.refunded ? ' Usage returned.' : ''}`
              : expired ? 'This playback link has expired. Refresh the page to get a fresh one.' : 'Audio unavailable'}
          </p>
        )}
      </div>
    </div>
  )

  return (
    <PreviewDialog
      open={open}
      onOpenChange={onOpenChange}
      itemKey={item.key}
      noun="audio"
      title={item.title}
      status={`${kind} · ${statusLabel}`}
      media={media}
      backdropSrc="/studio/voice-cover.jpg"
      initialFocus="[data-audio-play]"
      index={index}
      total={items.length}
      onPrevious={previous && onOpenItem ? () => onOpenItem(previous) : undefined}
      onNext={next && onOpenItem ? () => onOpenItem(next) : undefined}
      prompt={item.prompt ?? null}
      promptLabel={!scene && !music ? 'Script' : 'Prompt'}
      details={music && item.musicLyrics ? <RecipePrompt prompt={item.musicLyrics} label={item.musicLyricsLabel ?? 'Lyrics'} tone="stage" /> : null}
      settings={settings}
      primaryAction={{ label: action, icon: Pencil, onSelect: () => onCreate(item) }}
      secondaryActions={[{
        label: `Download ${format}`,
        icon: FileAudio,
        disabled: !item.mediaUrl,
        onSelect: () => {
          if (item.mediaUrl) void downloadFile(item.mediaUrl, `${music ? 'music' : scene ? 'sound-scene' : 'voiceover'}-${item.id.slice(0, 8)}.${format.toLowerCase()}`)
        },
      }, ...recreateAction(item, onRecreate)]}
      favourite={meta.favorite}
      onFavouriteChange={(next) => void meta.setFavourite(next)}
      onRename={meta.startRename}
      titleContent={meta.titleContent}
      error={meta.error}
      // ENG-1312: cards open the preview while audio is still running; Delete waits until it has settled.
      onDelete={item.status === 'completed' || (item.status === 'failed' && item.refunded) ? async () => {
        meta.setError(null)
        await onDelete(item)
        onOpenChange(false)
      } : undefined}
      onEscapeKeyDown={meta.onEscapeKeyDown}
    />
  )
}

function recreateAction(item: MediaLibraryItem, onRecreate?: (item: MediaLibraryItem) => void) {
  return onRecreate && item.status === 'completed' && canRecreateLibraryItem(item)
    ? [{ label: 'Recreate', icon: Sparkles, onSelect: () => onRecreate(item) }]
    : []
}
