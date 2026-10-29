'use client'

import { isCreatorSocialPostingEnabled } from '@/lib/social/creator-video-contract'
import { useEffect, useRef } from 'react'
import type { MediaLibraryItem } from '@/lib/media-library/types'
import { VideoPreviewDialog, type VideoPreviewItem } from '@/components/shared/VideoPreviewDialog'
import { NewDirectionAudioPreview, NewDirectionImagePreview } from './NewDirectionMediaPreview'
import { canRecreateLibraryItem } from '@/lib/dashboard/saved-recreation'

type Metadata = Pick<MediaLibraryItem, 'title' | 'isFavorite'>
type Props = { open: boolean; item: MediaLibraryItem | null; items: MediaLibraryItem[]; onOpenChange: (open: boolean) => void; onOpenItem?: (item: MediaLibraryItem) => void; onUpdate: (item: MediaLibraryItem, update: Partial<Metadata>) => Promise<void>; onDelete: (item: MediaLibraryItem) => Promise<void>; onCancelVideo?: (item: MediaLibraryItem) => Promise<void>; onCreate: (item: MediaLibraryItem, mode?: MediaLibraryItem['type']) => void; onRecreate?: (item: MediaLibraryItem) => void; onPromoted?: (videoId: string) => void | Promise<void>; onOpenVideo?: (videoId: string) => void }

export function MediaDetailDialog(props: Props) {
  const item = props.item
  const focusReturnKeyRef = useRef<string | null>(item?.key ?? null)
  useEffect(() => {
    if (props.open && !focusReturnKeyRef.current && item) focusReturnKeyRef.current = item.key
    if (!props.open) focusReturnKeyRef.current = null
  }, [props.open, item])
  // Images and audio open in the batch 1 PreviewDialog (08 / AU11); video in the shared VideoPreviewDialog.
  if (item && (item.type === 'image' || item.type === 'voice')) {
    const Preview = item.type === 'image' ? NewDirectionImagePreview : NewDirectionAudioPreview
    return <Preview open={props.open} item={item} items={props.items} onOpenChange={props.onOpenChange} onOpenItem={props.onOpenItem} onUpdate={props.onUpdate} onDelete={props.onDelete} onCreate={props.onCreate} onRecreate={props.onRecreate} />
  }
  if (item?.type === 'video') {
    const videoItem = item as VideoPreviewItem
    const index = props.items.findIndex(candidate => candidate.key === item.key)
    const previous = index > 0 ? props.items[index - 1] : null
    const next = index >= 0 && index < props.items.length - 1 ? props.items[index + 1] : null
    return <VideoPreviewDialog
      open={props.open}
      initialPostOpen={isCreatorSocialPostingEnabled() && typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('postVideo') === item.id}
      appearance="new-direction"
      item={videoItem}
      onOpenChange={props.onOpenChange}
      onPrevious={previous ? () => props.onOpenItem?.(previous) : undefined}
      onNext={next ? () => props.onOpenItem?.(next) : undefined}
      onUpdate={props.onUpdate}
      onDelete={props.onDelete}
      onCancel={props.onCancelVideo ?? props.onDelete}
      onPrefill={(item) => props.onCreate(item, 'video')}
      onRecreate={props.onRecreate && canRecreateLibraryItem(item) ? props.onRecreate : undefined}
      onPromoted={props.onPromoted}
      onOpenVideo={props.onOpenVideo}
      onCloseAutoFocus={(event) => {
        const origin = document.querySelector<HTMLButtonElement>(`[data-media-key="${focusReturnKeyRef.current}"]`)
        if (origin) { event.preventDefault(); origin.focus() }
      }}
    />
  }
  return null
}
