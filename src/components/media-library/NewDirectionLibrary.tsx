'use client'

/**
 * A47 New Direction · Library (Figma L12 list 103:2240, L12b grid 103:2515) + Library row (98:1373). Batch 2.
 * Goes to: src/components/media-library/NewDirectionLibrary.tsx
 * Wired by: MediaLibrary with `newDirection` (read from the flag by src/app/dashboard/library/page.tsx).
 *   MediaLibrary keeps every behaviour: fetch URLs, debounce, cursor paging, favourites, delete, create-with.
 *
 * The page is the charcoal stage (Sidebar Active = Library, CreatorNewDirectionFrame gives it bleed):
 *   "Library" (display/lg) + "Your creations, together." · the shared mesh layer (<StageMesh>)
 *   · toolbar: light search field, Newest / Oldest, grid / list
 *   · filter chips (the one that's on is solid rust, "Filter · on") · Today / Earlier labels · items.
 * List (L12): Library rows, hairline between. The row opens the preview; the heart is its own button.
 * Grid (L12b): square tiles, 4 columns at 1440. Audio uses the decorative wave cover; videos show a poster
 *   or their first frame. A first-frame tile gets a file address only when it is on screen, and only
 *   until that frame is painted (muted, never autoplay).
 * Not drawn, so left out: the "15 creations" count (the API returns no total; Build note).
 */

import { isCreatorSocialPostingEnabled } from '@/lib/social/creator-video-contract'
import { type ReactNode } from 'react'
import { AudioWaveform, ChevronRight, Heart, ImageIcon, Search, Video } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { a47Button } from '@/components/creation/button-types'
import { MediaCard, type MediaCardDownload } from '@/components/creation/media-card'
import { imageDownloadName, useBlobDownload, videoDownloadName } from '@/components/creation/use-blob-download'
import { audioFormat } from './NewDirectionMediaPreview'
import { StageGrid } from '@/components/creation/stage-header'
import { StageSortSelect, StageViewToggle } from '@/components/creation/stage-header'
import { formatAudioTime } from '@/components/creation/audio-player'
import { imageModelDisplay } from '@/lib/ai/ai-image-models'
import type { MediaLibraryItem } from '@/lib/media-library/types'
import { cn } from '@/lib/utils'
import { StageMesh } from '@/components/shell/stage-mesh'
import type { LibraryFilters } from './LibraryToolbar'
import { useLibraryVideoTile } from './use-library-video-tile'

const stageFocus =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stage-accent focus-visible:ring-offset-2 focus-visible:ring-offset-stage'

const TABS: Array<{ value: LibraryFilters['type']; label: string }> = [
  { value: 'all', label: 'All' }, { value: 'image', label: 'Images' },
  { value: 'video', label: 'Videos' }, { value: 'voice', label: 'Audio' },
]

const TYPE_LABEL: Record<MediaLibraryItem['type'], string> = { image: 'Image', video: 'Video', voice: 'Audio' } as Record<MediaLibraryItem['type'], string>

function groupLabel(date: string) {
  return new Date().toDateString() === new Date(date).toDateString() ? 'Today' : 'Earlier'
}

function itemMeta(item: MediaLibraryItem) {
  const model = item.type === 'image'
    ? imageModelDisplay(item.model)?.label ?? item.model
    : item.type === 'voice'
      ? item.audioSourceKind === 'sound-scene' ? 'Sound scene' : item.audioSourceKind === 'music' ? 'Music' : item.voiceLabel ?? item.modelLabel
      : item.modelLabel ?? item.model
  return [TYPE_LABEL[item.type] ?? item.type, model].filter(Boolean).join(' · ')
}

function itemSpec(item: MediaLibraryItem) {
  if (item.status !== 'completed') return item.status === 'failed' ? (item.refunded ? 'Didn’t work · refunded' : 'Didn’t work') : 'Generating…'
  if (item.type === 'image') return ''
  return item.durationSeconds ? formatAudioTime(item.durationSeconds) : ''
}

function socialLabel(item: MediaLibraryItem) {
  if (!isCreatorSocialPostingEnabled() || !item.socialEligible || !item.social) return null
  const posts = item.social.posts
  if (posts.some(post => post.status === 'uploading')) return 'Posting…'
  const completed = posts.filter(post => post.status === 'completed').length
  if (posts.some(post => post.status === 'failed')) return completed ? 'Partly posted' : 'Post failed'
  if (completed) return 'Posted'
  return item.social.hasDraft ? 'Draft' : null
}

function Thumb({ item, className }: { item: MediaLibraryItem; className?: string }) {
  const Icon = item.type === 'video' ? Video : item.type === 'voice' ? AudioWaveform : ImageIcon
  const showVideo = item.type === 'video' && Boolean(item.mediaUrl) && item.status === 'completed' && !item.posterUrl
  const videoTile = useLibraryVideoTile(showVideo ? item.mediaUrl : null)
  return (
    <span className={cn('relative block overflow-hidden bg-stage-card', className)}>
      {item.type === 'voice' ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src="/studio/voice-cover.jpg" alt="" className="absolute inset-0 size-full object-cover" />
      ) : item.type === 'image' && item.mediaUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={item.mediaUrl} alt="" loading="lazy" decoding="async" className="absolute inset-0 size-full object-cover" />
      ) : item.type === 'video' && item.posterUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={item.posterUrl} alt="" loading="lazy" decoding="async" className="absolute inset-0 size-full object-cover" />
      ) : videoTile.frame ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={videoTile.frame} alt="" className="absolute inset-0 size-full object-cover" />
      ) : showVideo ? (
        <video ref={videoTile.ref} crossOrigin="anonymous" src={videoTile.src} muted playsInline preload={videoTile.preload} aria-hidden="true" className="absolute inset-0 size-full object-cover" />
      ) : (
        <span className="absolute inset-0 flex items-center justify-center text-stage-muted">
          <Icon aria-hidden="true" className="size-6" strokeWidth={1.75} />
        </span>
      )}
      {socialLabel(item) && <span className="type-label-sm absolute bottom-2 left-2 max-w-[calc(100%-1rem)] truncate rounded-pill bg-stage/90 px-2.5 py-1 text-stage-foreground">{socialLabel(item)}</span>}
    </span>
  )
}

/** Library row (Figma 98:1373: Kind = Image / Video / Audio). */
export function LibraryRow({ item, onOpen, onFavorite }: { item: MediaLibraryItem; onOpen: () => void; onFavorite: () => void }) {
  const spec = itemSpec(item)
  return (
    <div className="flex items-center gap-4 border-b border-stage-border py-2">
      <button
        type="button"
        data-media-key={item.key}
        aria-label={`Open ${item.type}: ${item.title}`}
        onClick={onOpen}
        className={cn('a47-press flex min-w-0 flex-1 items-center gap-4 rounded-control text-left', stageFocus)}
      >
        <Thumb item={item} className="h-16 w-[88px] shrink-0 rounded-control" />
        <span className="min-w-0 flex-1">
          <span className="type-title-md block truncate text-stage-foreground">{item.title}</span>
          <span className="type-body-sm block truncate text-stage-muted">{itemMeta(item)}</span>
        </span>
        {spec && <span className="type-body-sm hidden w-32 shrink-0 sm:inline text-stage-muted">{spec}</span>}
        <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-stage-muted" strokeWidth={1.75} />
      </button>
      <button
        type="button"
        aria-label={`Favourite ${item.title}`}
        aria-pressed={item.isFavorite}
        onClick={onFavorite}
        className={cn(
          'a47-press-icon flex size-10 shrink-0 items-center justify-center rounded-control hover-fine:bg-stage-control',
          item.isFavorite ? 'text-stage-accent' : 'text-stage-foreground',
          stageFocus,
        )}
      >
        <Heart aria-hidden="true" className={cn('size-5', item.isFavorite && 'fill-current')} strokeWidth={1.75} />
      </button>
    </div>
  )
}

/** Filename and format for a completed item's card Download: the same names the previews use. */
function libraryDownload(item: MediaLibraryItem): { url: string; filename: string; format?: string } | null {
  if (item.status !== 'completed' || !item.mediaUrl) return null
  if (item.type === 'image') return { url: item.mediaUrl, filename: imageDownloadName(item.id, item.mediaUrl) }
  if (item.type === 'video') return { url: item.mediaUrl, filename: videoDownloadName(item.id) }
  const format = audioFormat(item)
  const kind = item.audioSourceKind === 'music' ? 'music' : item.audioSourceKind === 'sound-scene' ? 'sound-scene' : 'voiceover'
  return { url: item.mediaUrl, filename: `${kind}-${item.id.slice(0, 8)}.${format.toLowerCase()}`, format }
}

/** Grid tile (L12b): square media, title, meta, Download (ENG-1309) and the favourite heart. */
function LibraryTile({ item, onOpen, download, onFavorite, paused }: { item: MediaLibraryItem; onOpen: () => void; download?: MediaCardDownload; onFavorite: () => void; paused: boolean }) {
  return <MediaCard
    title={item.title}
    detail={[itemMeta(item), itemSpec(item)].filter(Boolean).join(' · ')}
    posterSrc={item.type === 'image' ? item.mediaUrl : item.type === 'voice' ? '/studio/voice-cover.jpg' : item.posterUrl}
    videoSrc={item.type === 'video' && item.status === 'completed' ? item.mediaUrl : null}
    kind={item.type === 'voice' ? 'audio' : item.type}
    aspectRatio={1}
    mediaKey={item.key}
    openLabel={`Open ${item.type}: ${item.title}`}
    onOpen={onOpen}
    download={download}
    paused={paused}
    actions={<button type="button" aria-label={`Favourite ${item.title}`} aria-pressed={item.isFavorite} onClick={onFavorite} className={cn('flex size-9 items-center justify-center rounded-full bg-black/30 text-white', stageFocus)}><Heart aria-hidden="true" className={cn('size-4', item.isFavorite && 'fill-current')} /></button>}
  />
}

function Toolbar({ filters, onChange, view, onViewChange }: {
  filters: LibraryFilters
  onChange: (next: LibraryFilters) => void
  view: 'grid' | 'list'
  onViewChange: (view: 'grid' | 'list') => void
}) {
  const chip = (on: boolean) => cn(
    'a47-press type-label-md inline-flex h-9 items-center gap-2 rounded-pill border px-4',
    on ? 'border-primary-dark bg-primary-dark text-primary-foreground' : 'border-stage-input text-stage-foreground hover-fine:bg-stage-control',
    stageFocus,
  )
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-4">
        <label className="relative block min-w-0 basis-full max-w-[720px] flex-1 sm:basis-0">
          <Search aria-hidden="true" className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" strokeWidth={1.75} />
          <span className="sr-only">Search creations</span>
          <input
            aria-label="Search creations"
            type="search"
            value={filters.query}
            onChange={(event) => onChange({ ...filters, query: event.target.value })}
            placeholder="Search your creations"
            className="type-body-md h-12 w-full rounded-control bg-muted pl-12 pr-4 text-foreground placeholder:text-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stage-accent focus-visible:ring-offset-2 focus-visible:ring-offset-stage"
          />
        </label>
        <div className="ml-auto flex shrink-0 items-center gap-4">
          <StageSortSelect sort={filters.sort} onSortChange={(sort) => onChange({ ...filters, sort })} label="Sort library" />
          <StageViewToggle view={view} onViewChange={onViewChange} />
        </div>
      </div>
      <div role="tablist" aria-label="Media type" className="flex flex-wrap gap-2">
        {TABS.map((tab) => {
          const on = !filters.favorite && filters.type === tab.value
          return (
            <button key={tab.value} type="button" role="tab" aria-selected={on} onClick={() => onChange({ ...filters, type: tab.value, favorite: false })} className={chip(on)}>
              {tab.label}
            </button>
          )
        })}
        <button type="button" role="tab" aria-selected={filters.favorite} onClick={() => onChange({ ...filters, type: 'all', favorite: true })} className={chip(filters.favorite)}>
          <Heart aria-hidden="true" className="size-4" strokeWidth={1.75} /> Favourites
        </button>
      </div>
      {isCreatorSocialPostingEnabled() && <div aria-label="Posting status" className="flex flex-wrap gap-2">
        {([['all', 'All posts'], ['posted', 'Posted'], ['not-posted', 'Not posted'], ['drafts', 'Drafts']] as const).map(([value, label]) => (
          <button key={value} type="button" aria-pressed={(filters.social ?? 'all') === value} onClick={() => onChange({ ...filters, social: value })} className={chip((filters.social ?? 'all') === value)}>{label}</button>
        ))}
      </div>}
    </div>
  )
}

export interface NewDirectionLibraryViewProps {
  filters: LibraryFilters
  onFiltersChange: (next: LibraryFilters) => void
  view: 'grid' | 'list'
  onViewChange: (view: 'grid' | 'list') => void
  state: 'loading' | 'ready' | 'error'
  error: string | null
  loadMoreError: string | null
  loadingMore: boolean
  items: MediaLibraryItem[]
  hasMore: boolean
  filtered: boolean
  onRetry: () => void
  onLoadMore: () => void
  onClearFilters: () => void
  onStartCreating: () => void
  onFavorite: (item: MediaLibraryItem) => void
  onOpen: (item: MediaLibraryItem) => void
  previewOpen?: boolean
  /** The preview (MediaDetailDialog with appearance="new-direction"). */
  dialog: ReactNode
}

export function NewDirectionLibraryView(props: NewDirectionLibraryViewProps) {
  const { filters, onFiltersChange, view, onViewChange, state, error, loadMoreError, loadingMore, items, hasMore, filtered } = props
  const { download, busyKeys } = useBlobDownload()
  const tileDownload = (item: MediaLibraryItem): MediaCardDownload | undefined => {
    const file = libraryDownload(item)
    return file ? { busy: busyKeys.has(item.key), format: file.format, onDownload: () => void download(item.key, file.url, file.filename) } : undefined
  }
  const groups = items.reduce<Array<[string, MediaLibraryItem[]]>>((all, item) => {
    const label = groupLabel(item.createdAt)
    const group = all.find(([name]) => name === label)
    if (group) group[1].push(item)
    else all.push([label, [item]])
    return all
  }, [])

  return (
    <div className="theme-creator theme-a47 stage-surface relative flex min-h-full flex-col gap-8 overflow-hidden px-6 pb-12 pt-12 lg:px-8">
      <StageMesh />
      <header className="relative flex flex-col gap-3">
        <h1 className="type-display-lg text-stage-foreground">Library</h1>
        <p className="type-body-lg text-stage-muted">Your creations, together.</p>
      </header>
      <div className="relative">
        <Toolbar filters={filters} onChange={onFiltersChange} view={view} onViewChange={onViewChange} />
      </div>

      {state !== 'error' && error && <p role="alert" className="type-body-sm relative text-stage-accent">{error}</p>}

      <div className="relative">
        {state === 'loading' && (
          <div role="status" aria-live="polite" aria-label="Loading library" className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-6">
            {Array.from({ length: 8 }, (_, index) => <div key={index} className="aspect-square rounded-card bg-stage-card" />)}
          </div>
        )}
        {state === 'error' && (
          <div role="alert" className="flex flex-col items-start gap-3">
            <p className="type-body-md text-stage-accent">{error}</p>
            <Button type="button" onClick={props.onRetry} className={a47Button({ type: 'outline' })}>Retry</Button>
          </div>
        )}
        {state === 'ready' && items.length === 0 && !hasMore && (
          <div className="flex flex-col items-center gap-4 py-16 text-center">
            <h2 className="type-heading-md text-stage-foreground">{filtered ? 'Nothing matches that' : 'Nothing here yet'}</h2>
            <p className="type-body-md text-stage-muted">{filtered ? 'Try another filter, or clear them all.' : 'Everything you make shows up here, in one place.'}</p>
            <Button type="button" onClick={filtered ? props.onClearFilters : props.onStartCreating} className={a47Button({ type: 'outlinePill' })}>
              {filtered ? 'Clear filters' : 'Start creating'}
            </Button>
          </div>
        )}
        {state === 'ready' && items.length > 0 && (
          <div className="flex flex-col gap-8">
            {groups.map(([label, group]) => (
              <section key={label} aria-labelledby={`library-${label.toLowerCase()}`} className="flex flex-col gap-3">
                <h2 id={`library-${label.toLowerCase()}`} className="type-eyebrow text-stage-muted">{label}</h2>
                {view === 'list' ? (
                  <ul role="list" aria-label="Library list" className="flex flex-col">
                    {group.map((item) => (
                      <li key={item.key}>
                        <LibraryRow item={item} onOpen={() => props.onOpen(item)} onFavorite={() => props.onFavorite(item)} />
                      </li>
                    ))}
                  </ul>
                ) : (
                  <StageGrid compact label="Library grid">
                    {group.map((item) => <LibraryTile key={item.key} item={item} onOpen={() => props.onOpen(item)} download={tileDownload(item)} onFavorite={() => props.onFavorite(item)} paused={props.previewOpen === true} />)}
                  </StageGrid>
                )}
              </section>
            ))}
          </div>
        )}
        {state === 'ready' && loadMoreError && hasMore && (
          <div role="alert" className="mt-6 flex flex-wrap items-center gap-3">
            <p className="type-body-sm text-stage-accent">{loadMoreError}</p>
            <Button type="button" onClick={props.onLoadMore} className={a47Button({ type: 'outline' })}>Retry load more</Button>
          </div>
        )}
        {state === 'ready' && hasMore && (
          <div className="mt-8 flex justify-center">
            <Button type="button" disabled={loadingMore} onClick={props.onLoadMore} className={a47Button({ type: 'outlinePill' })}>
              {loadingMore ? 'Loading…' : 'Load more'}
            </Button>
          </div>
        )}
      </div>
      {props.dialog}
    </div>
  )
}
