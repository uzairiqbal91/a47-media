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
import { Heart, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { a47Button } from '@/components/creation/button-types'
import { MediaCard, type MediaCardDownload } from '@/components/creation/media-card'
import { CreationRow, StageList } from '@/components/creation/creation-row'
import { imageDownloadName, useBlobDownload, videoDownloadName } from '@/components/creation/use-blob-download'
import { audioFormat } from './NewDirectionMediaPreview'
import { GeneratingTile, useGenerationFinish } from '@/components/creation/generating-tile'
import { CreationCard, LiveRegion } from '@/components/creation/creation-card'
import { estimateGenerationSeconds, videoClipSeconds } from '@/lib/studio/generation-estimate'
import { LIBRARY_GENERATING } from './use-library-live-status'
import { SAVED_GRID_CLASS, StageGrid } from '@/components/creation/stage-header'
import { StageSortSelect, StageViewToggle } from '@/components/creation/stage-header'
import { formatAudioTime } from '@/components/creation/audio-player'
import { imageModelDisplay } from '@/lib/ai/ai-image-models'
import { videoStillFromOptions } from '@/lib/ai/video-still'
import type { MediaLibraryItem } from '@/lib/media-library/types'
import { cn } from '@/lib/utils'
import { StageMesh } from '@/components/shell/stage-mesh'
import type { LibraryFilters } from './LibraryToolbar'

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

/** ENG-1308: every status says what it is. A status this doesn't know never reads "Generating…". */
function itemSpec(item: MediaLibraryItem) {
  if (item.status === 'completed') return item.type === 'image' || !item.durationSeconds ? '' : formatAudioTime(item.durationSeconds)
  if (item.status === 'cancelled') return item.refunded ? 'Cancelled · Credits returned' : 'Cancelled'
  if (item.status === 'failed') return item.refunded ? 'Didn’t work · refunded' : 'Didn’t work'
  if (LIBRARY_GENERATING.has(item.status)) return 'Generating…'
  return ''
}

const isGenerating = (item: MediaLibraryItem) => LIBRARY_GENERATING.has(item.status)
const isReady = (item: MediaLibraryItem) => item.status === 'completed'
const titleOf = (item: MediaLibraryItem) => item.title
const noAnnounce = () => {}

function itemEstimate(item: MediaLibraryItem): number {
  if (item.type === 'video') return estimateGenerationSeconds({ kind: 'video', model: item.model, clipSeconds: videoClipSeconds(item.videoOptions, item.durationSeconds) })
  return estimateGenerationSeconds({ kind: item.type === 'voice' ? 'audio' : 'image', model: item.model })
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


/** Library row (ENG-1311): the shared 64 px CreationRow. Duration and posting status join the second line; the
 *  heart follows Download. Generating rows show the bar; cancelled rows leave the slot empty. */
export function LibraryRow({ item, onOpen, onFavorite, download, selected, finishing = false }: { item: MediaLibraryItem; onOpen: () => void; onFavorite: () => void; download?: MediaCardDownload; selected?: boolean; finishing?: boolean }) {
  const settled = !isGenerating(item) && !finishing && item.status !== 'cancelled'
  // A status other than completed (Cancelled, Generating…) is part of the row's name, not only its second line.
  const status = item.status === 'completed' ? '' : itemSpec(item)
  return (
    <CreationRow
      id={item.key}
      kind={item.type === 'voice' ? 'audio' : item.type}
      title={item.title}
      detail={[itemMeta(item), itemSpec(item), socialLabel(item)].filter(Boolean).join(' · ')}
      createdAt={item.createdAt}
      selected={selected}
      onOpen={onOpen}
      openLabel={status ? `Open ${item.type}: ${item.title}, ${status}` : `Open ${item.type}: ${item.title}`}
      generating={isGenerating(item) || finishing ? { startedAt: item.createdAt, estimateSeconds: itemEstimate(item) } : undefined}
      finishing={finishing}
      download={download}
      extraAction={settled ? (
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
      ) : undefined}
    />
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
function LibraryTile({ item, onOpen, download, onFavorite, paused, finishing, selected }: { item: MediaLibraryItem; onOpen: () => void; download?: MediaCardDownload; onFavorite: () => void; paused: boolean; finishing: boolean; selected: boolean }) {
  if (item.status === 'cancelled') return <CreationCard id={item.key} state="cancelled" title={item.title} meta={itemSpec(item)}
    kind={item.type === 'voice' ? 'audio' : item.type} refunded={item.refunded} onOpen={onOpen} selected={selected} className="library-tile" />
  if (isGenerating(item) || finishing) return <GeneratingTile id={item.key} title={item.title} kind={item.type === 'voice' ? 'audio' : item.type}
    startedAt={item.createdAt} estimateSeconds={itemEstimate(item)} finishing={finishing} onOpen={onOpen} selected={selected} className="library-tile" />
  return <MediaCard
    title={item.title}
    detail={[itemMeta(item), itemSpec(item), socialLabel(item)].filter(Boolean).join(' · ')}
    posterSrc={item.type === 'image' ? item.posterUrl ?? item.mediaUrl : item.type === 'voice' ? '/studio/voice-cover.jpg' : item.posterUrl || videoStillFromOptions(item.videoOptions)}
    fallbackPosterSrc={item.type === 'image' ? item.mediaUrl : undefined}
    videoSrc={item.type === 'video' && item.status === 'completed' ? item.mediaUrl : null}
    kind={item.type === 'voice' ? 'audio' : item.type}
    aspectRatio={1}
    mediaKey={item.key}
    openLabel={`Open ${item.type}: ${item.title}`}
    onOpen={onOpen}
    download={download}
    paused={paused}
    selected={selected}
    className="library-tile"
    // ENG-1313: the favourite is a filled stage-accent heart, as in the list; 32 px beside Download from 700 px up.
    actions={<button type="button" aria-label={`Favourite ${item.title}`} aria-pressed={item.isFavorite} onClick={onFavorite}
      className={cn('a47-press-icon flex size-9 items-center justify-center rounded-full bg-black/30 min-[700px]:size-8', item.isFavorite ? 'text-stage-accent' : 'text-white', stageFocus)}>
      <Heart aria-hidden="true" className={cn('size-4', item.isFavorite && 'fill-current')} />
    </button>}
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
  /** The item open in the preview: its list row is marked selected (ENG-1311). */
  openKey?: string | null
  /** The page's polite live region: "… is ready", "… didn't work." (MediaLibrary owns it). */
  liveMessage?: string
  announce?: (message: string) => void
  /** The preview (MediaDetailDialog with appearance="new-direction"). */
  dialog: ReactNode
}

export function NewDirectionLibraryView(props: NewDirectionLibraryViewProps) {
  const { filters, onFiltersChange, view, onViewChange, state, error, loadMoreError, loadingMore, items, hasMore, filtered } = props
  const isFinishing = useGenerationFinish(items, isGenerating, isReady, titleOf, props.announce ?? noAnnounce)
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
          // ENG-1313: the skeleton matches the view it is loading (the compact grid, or 64 px rows). No shimmer.
          view === 'list' ? (
            <div role="status" aria-live="polite" aria-label="Loading library" className="flex flex-col">
              {Array.from({ length: 8 }, (_, index) => (
                <div key={index} className="flex h-16 items-center gap-4 border-b border-stage-border">
                  <span className="size-10 shrink-0 rounded-control bg-stage-control" />
                  <span className="flex min-w-0 flex-1 flex-col gap-2">
                    <span className="h-3 w-48 max-w-full rounded-pill bg-stage-card" />
                    <span className="h-3 w-32 max-w-full rounded-pill bg-stage-card" />
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div role="status" aria-live="polite" aria-label="Loading library" className={SAVED_GRID_CLASS}>
              {Array.from({ length: 8 }, (_, index) => <div key={index} className="aspect-square rounded-card bg-stage-card" />)}
            </div>
          )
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
                  <StageList label="Library list">
                    {group.map((item) => (
                      <LibraryRow key={item.key} item={item} onOpen={() => props.onOpen(item)} onFavorite={() => props.onFavorite(item)}
                        download={tileDownload(item)} selected={item.key === props.openKey} finishing={isFinishing(item.id)} />
                    ))}
                  </StageList>
                ) : (
                  <StageGrid compact label="Library grid">
                    {group.map((item) => <LibraryTile key={item.key} item={item} onOpen={() => props.onOpen(item)} download={tileDownload(item)} onFavorite={() => props.onFavorite(item)} paused={props.previewOpen === true} finishing={isFinishing(item.id)} selected={item.key === props.openKey} />)}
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
      <LiveRegion message={props.liveMessage ?? ''} />
      {props.dialog}
    </div>
  )
}
