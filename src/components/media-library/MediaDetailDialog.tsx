'use client'

import { isCreatorSocialPostingEnabled } from '@/lib/social/creator-video-contract'
import { useEffect, useMemo, useRef, useState } from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { ChevronLeft, ChevronRight, Download, Heart, Pencil, Trash2, X } from 'lucide-react'
import type { MediaLibraryItem } from '@/lib/media-library/types'
import { cn } from '@/lib/utils'
import { LibraryImagePreview } from './LibraryImagePreview'
import { AudioDetailView, AudioDetailMetadata } from './AudioDetailView'
import { downloadFile } from '@/components/ai-videos/utils'
import { VideoPreviewDialog, type VideoPreviewItem } from '@/components/shared/VideoPreviewDialog'
import { NewDirectionAudioPreview, NewDirectionImagePreview } from './NewDirectionMediaPreview'
import { canRecreateLibraryItem } from '@/lib/dashboard/saved-recreation'

type Metadata = Pick<MediaLibraryItem, 'title' | 'isFavorite'>
type Props = { open: boolean; item: MediaLibraryItem | null; items: MediaLibraryItem[]; onOpenChange: (open: boolean) => void; onOpenItem?: (item: MediaLibraryItem) => void; onUpdate: (item: MediaLibraryItem, update: Partial<Metadata>) => Promise<void>; onDelete: (item: MediaLibraryItem) => Promise<void>; onCancelVideo?: (item: MediaLibraryItem) => Promise<void>; onCreate: (item: MediaLibraryItem, mode?: MediaLibraryItem['type']) => void; onRecreate?: (item: MediaLibraryItem) => void; onPromoted?: (videoId: string) => void | Promise<void>; appearance?: 'live' | 'new-direction' }
function filename(item: MediaLibraryItem) { return `${item.audioSourceKind === 'music' ? 'music' : item.type}-${item.id.slice(0, 8)}.${item.type === 'video' ? 'mp4' : 'mp3'}` }

export function MediaDetailDialog(props: Props) {
  const item = props.item
  const focusReturnKeyRef = useRef<string | null>(item?.key ?? null)
  useEffect(() => {
    if (props.open && !focusReturnKeyRef.current && item) focusReturnKeyRef.current = item.key
    if (!props.open) focusReturnKeyRef.current = null
  }, [props.open, item])
  // Creator New Direction: images and audio open in the batch 1 PreviewDialog (08 / AU11). Video is unchanged.
  if (props.appearance === 'new-direction' && item && (item.type === 'image' || item.type === 'voice')) {
    const Preview = item.type === 'image' ? NewDirectionImagePreview : NewDirectionAudioPreview
    return <Preview open={props.open} item={item} items={props.items} onOpenChange={props.onOpenChange} onOpenItem={props.onOpenItem} onUpdate={props.onUpdate} onDelete={props.onDelete} onCreate={props.onCreate} onRecreate={props.onRecreate} />
  }
  if (item?.type === 'image') return <LibraryImagePreview {...props} item={item} focusReturnKey={focusReturnKeyRef.current} />
  if (item?.type === 'video') {
    const videoItem = item as VideoPreviewItem
    const index = props.items.findIndex(candidate => candidate.key === item.key)
    const previous = index > 0 ? props.items[index - 1] : null
    const next = index >= 0 && index < props.items.length - 1 ? props.items[index + 1] : null
    return <VideoPreviewDialog
      open={props.open}
      initialPostOpen={isCreatorSocialPostingEnabled() && typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('postVideo') === item.id}
      appearance={props.appearance}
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
      onCloseAutoFocus={(event) => {
        const origin = document.querySelector<HTMLButtonElement>(`[data-media-key="${focusReturnKeyRef.current}"]`)
        if (origin) { event.preventDefault(); origin.focus() }
      }}
    />
  }
  return <LegacyMediaDetailDialog {...props} focusReturnKey={focusReturnKeyRef.current} />
}

function LegacyMediaDetailDialog({ open, item, items, onOpenChange, onOpenItem, onUpdate, onDelete, onCreate, focusReturnKey }: Props & { focusReturnKey: string | null }) {
  const [editing, setEditing] = useState(false), [title, setTitle] = useState(''), [titleError, setTitleError] = useState<string | null>(null), [favorite, setFavorite] = useState(false), [error, setError] = useState<string | null>(null), [confirmDelete, setConfirmDelete] = useState(false), [deleting, setDeleting] = useState(false)
  useEffect(() => { if (item) { setTitle(item.title); setFavorite(item.isFavorite); setEditing(false); setTitleError(null); setError(null); setConfirmDelete(false) } }, [item?.key])
  const index = useMemo(() => item ? items.findIndex(candidate => candidate.key === item.key) : -1, [item, items]); const previous = index > 0 ? items[index - 1] : null; const next = index >= 0 && index < items.length - 1 ? items[index + 1] : null
  if (!item) return null
  const saveTitle = async () => { const trimmed = title.trim(); if (!trimmed) { setTitleError('A title is required.'); return } if (trimmed.length > 120) { setTitleError('Titles can be up to 120 characters.'); return } if (trimmed === item.title) { setEditing(false); return } try { await onUpdate(item, { title: trimmed }); setEditing(false); setTitleError(null) } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not save title.'); setTitle(item.title) } }
  const toggleFavorite = async () => { const previousFavorite = favorite; setFavorite(!previousFavorite); setError(null); try { await onUpdate(item, { isFavorite: !previousFavorite }) } catch (reason) { setFavorite(previousFavorite); setError(reason instanceof Error ? reason.message : 'Could not save favourite.') } }
  const choose = (candidate: MediaLibraryItem | null) => { if (candidate) onOpenItem?.(candidate) }
  const action = item.audioSourceKind === 'music' ? 'Make another' : item.audioSourceKind === 'sound-scene' ? 'Edit scene' : 'Edit script'
  return <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}><DialogPrimitive.Portal><DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-foreground/30 backdrop-blur-sm" /><DialogPrimitive.Content aria-describedby={undefined} onCloseAutoFocus={(event) => { const origin = document.querySelector<HTMLButtonElement>(`[data-media-key="${focusReturnKey}"]`); if (origin) { event.preventDefault(); origin.focus() } }} onEscapeKeyDown={(event) => { if (editing) { event.preventDefault(); setEditing(false); setTitle(item.title); setTitleError(null) } }} className="theme-creator fixed inset-0 z-50 flex min-h-dvh flex-col overflow-hidden bg-background text-foreground outline-none lg:inset-[3vh] lg:min-h-0 lg:flex-row lg:rounded-[28px] lg:border lg:border-border/70 lg:shadow-[0_24px_80px_rgba(20,20,20,0.18)]">
    <header className="flex min-h-14 shrink-0 items-center justify-between px-3 lg:hidden"><DialogPrimitive.Close aria-label="Back to library" className="inline-flex h-11 w-11 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><ChevronLeft className="h-5 w-5" /></DialogPrimitive.Close><DialogPrimitive.Title className="line-clamp-1 !font-sans text-lg font-semibold">{item.title}</DialogPrimitive.Title><DialogPrimitive.Close aria-label="Close detail" className="inline-flex h-11 w-11 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><X className="h-5 w-5" /></DialogPrimitive.Close></header>
    <main role="region" aria-label="Media viewer" className="relative flex min-h-0 flex-1 items-center justify-center overflow-auto bg-muted/25 p-4 lg:p-8"><AudioDetailView item={item} /><button type="button" aria-label="Previous creation" disabled={!previous} onClick={() => choose(previous)} className="absolute left-3 top-1/2 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-card text-foreground shadow-sm disabled:opacity-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><ChevronLeft className="h-5 w-5" /></button><button type="button" aria-label="Next creation" disabled={!next} onClick={() => choose(next)} className="absolute right-3 top-1/2 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-card text-foreground shadow-sm disabled:opacity-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><ChevronRight className="h-5 w-5" /></button></main>
    <aside aria-label="Creation details" className="shrink-0 overflow-y-auto bg-card p-5 lg:w-[23rem] lg:border-l lg:border-border/70 lg:p-6"><div className="hidden items-start justify-between gap-3 lg:flex"><div className="min-w-0">{editing ? <DialogPrimitive.Title className="!font-sans text-2xl font-semibold tracking-[-0.02em]">Rename creation</DialogPrimitive.Title> : <div className="flex min-w-0 items-center gap-1"><DialogPrimitive.Title className="min-w-0 truncate !font-sans text-2xl font-semibold tracking-[-0.02em]">{item.title}</DialogPrimitive.Title>{item.type === 'voice' && <button type="button" aria-label="Rename creation" onClick={() => setEditing(true)} className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><Pencil className="h-4 w-4" /></button>}</div>}<p className="mt-1 text-sm text-muted-foreground capitalize">{item.type === 'voice' ? 'Audio' : item.type} · {new Date(item.createdAt).toLocaleDateString()}</p></div><div className="flex shrink-0 items-center">{item.type === 'voice' && <button type="button" aria-label={`Favourite ${item.title}`} aria-pressed={favorite} onClick={() => void toggleFavorite()} className={cn('inline-flex h-11 w-11 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', favorite && 'text-primary')}><Heart className={cn('h-5 w-5', favorite && 'fill-current')} /></button>}<DialogPrimitive.Close aria-label="Close detail" className="inline-flex h-11 w-11 items-center justify-center rounded-full hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><X className="h-5 w-5" /></DialogPrimitive.Close></div></div>{editing ? <div className="mt-4"><label className="sr-only" htmlFor="creation-title">Creation title</label><input id="creation-title" aria-label="Creation title" value={title} autoFocus onChange={(event) => { setTitle(event.target.value); setTitleError(null) }} onBlur={() => void saveTitle()} onKeyDown={(event) => { if (event.key === 'Enter') void saveTitle(); if (event.key === 'Escape') { setEditing(false); setTitle(item.title); setTitleError(null) } }} className="min-h-11 w-full rounded-[14px] border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />{titleError && <p className="mt-2 text-sm text-destructive">{titleError}</p>}</div> : item.type !== 'voice' && <button type="button" aria-label="Rename creation" onClick={() => setEditing(true)} className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm font-medium text-foreground hover:bg-muted hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><Pencil className="h-4 w-4" /> Rename</button>}{item.type !== 'voice' && <div data-testid="creation-prompt" className="mt-5 rounded-2xl bg-muted/55 p-4"><p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Prompt</p><p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-foreground">{item.prompt ?? 'No prompt available.'}</p>{item.model && <p className="mt-3 text-sm text-muted-foreground">{item.model}</p>}</div>}{item.type === 'voice' && <AudioDetailMetadata item={item} />}{error && <p role="alert" className="mt-4 rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}<div className={cn('mt-5 grid gap-2', item.type === 'voice' ? 'grid-cols-1' : 'grid-cols-2')}>{item.type !== 'voice' && <button type="button" aria-label={`Favourite ${item.title}`} aria-pressed={favorite} onClick={() => void toggleFavorite()} className={cn('inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', favorite && 'border-primary text-primary')}><Heart className={cn('h-4 w-4', favorite && 'fill-current')} /> Favourite</button>}{item.mediaUrl ? <button type="button" aria-label="Download creation" onClick={() => void downloadFile(item.mediaUrl!, filename(item))} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-[14px] border border-border text-sm font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><Download className="h-4 w-4" /> Download</button> : <span className="inline-flex min-h-11 items-center justify-center rounded-[14px] border border-border text-sm text-muted-foreground">Unavailable</span>}<button type="button" aria-label={action} onClick={() => onCreate(item)} className={cn('min-h-11 rounded-[14px] bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', item.type !== 'voice' && 'col-span-2')}>{action}</button><div className={cn('mt-4 border-t border-border/70 pt-4', item.type !== 'voice' && 'col-span-2')}><button type="button" aria-label={confirmDelete ? 'Confirm delete' : 'Delete creation'} disabled={deleting} onClick={async () => { if (!confirmDelete) { setConfirmDelete(true); return } setDeleting(true); try { await onDelete(item); onOpenChange(false) } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not delete creation.'); setConfirmDelete(false) } finally { setDeleting(false) } }} className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-[14px] text-sm font-medium text-destructive hover:bg-destructive/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"><Trash2 className="h-4 w-4" />{confirmDelete ? 'Confirm delete' : 'Delete'}</button></div></div></aside>
  </DialogPrimitive.Content></DialogPrimitive.Portal></DialogPrimitive.Root>
}
