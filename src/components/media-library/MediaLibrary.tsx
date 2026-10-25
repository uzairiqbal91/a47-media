'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { isCreatorSocialPostingEnabled, type CreatorVideoSocialResponse } from '@/lib/social/creator-video-contract'
import { normalizeVideo } from '@/lib/media-library/normalize'
import { useRouter } from 'next/navigation'
import type { MediaLibraryItem } from '@/lib/media-library/types'
import { LibraryGrid } from './LibraryGrid'
import { LibraryToolbar, type LibraryFilters } from './LibraryToolbar'
import { MediaDetailDialog } from './MediaDetailDialog'
import { savedRecreationUrl } from '@/lib/dashboard/saved-recreation'
import { animateImageToVideoPrefill, saveCreationPrefill } from '@/lib/dashboard/creation-prefill'
import { CreatorEmptyState } from '@/components/shared/CreatorEmptyState'
import { CreatorPageHeader } from '@/components/dashboard/CreatorPageHeader'
import { NewDirectionLibraryView } from './NewDirectionLibrary'
import { useLibraryLiveStatus } from './use-library-live-status'
import { useAnnouncer } from '@/components/creation/creation-card'
import { categorizeVideoError } from '@/lib/ai/video-error-categories'
import { formatUsageDollars } from '@/lib/usage/prices'
import { toast } from 'sonner'

const initialFilters: LibraryFilters = { type: 'all', favorite: false, query: '', sort: 'newest' }
const MAX_EMPTY_LIBRARY_PAGES = 8
const LINKED_ITEM_MESSAGES = {
  not_found: 'That item isn’t in your library. It may have been deleted, or it belongs to another account.',
  not_ready: 'This is still being made. Check back in a minute.',
  failed: 'This one didn’t finish, so there’s nothing to open.',
} as const
const LINKED_ITEM_FAILED = 'That item could not be opened. Try the link again.'
type LinkedItemMissing = keyof typeof LINKED_ITEM_MESSAGES
const linkedItemMissing = (value: unknown): LinkedItemMissing => value === 'not_ready' || value === 'failed' ? value : 'not_found'

/** ENG-1639 — the `item` link has done its job once its item is open: polling must not reopen it. */
function dropItemParam() {
  const url = new URL(window.location.href)
  if (!url.searchParams.has('item')) return
  url.searchParams.delete('item')
  window.history.replaceState(null, '', url.pathname + url.search + url.hash)
}
type LibraryResponse = { items: MediaLibraryItem[]; nextCursor: string | null }

function requestUrl(filters: LibraryFilters, cursor?: string | null) {
  const params = new URLSearchParams({ type: filters.type, favorite: String(filters.favorite), query: filters.query, sort: filters.sort })
  if (filters.social && filters.social !== 'all') params.set('social', filters.social)
  if (cursor) params.set('cursor', cursor)
  return `/api/media-library?${params.toString()}`
}
async function readResponse(response: Response): Promise<LibraryResponse> {
  const body = await response.json().catch(() => ({})) as Partial<LibraryResponse> & { error?: string }
  if (!response.ok) throw new Error(body.error || 'The library could not be loaded.')
  if (!Array.isArray(body.items)) throw new Error('The library response was invalid.')
  return { items: body.items, nextCursor: typeof body.nextCursor === 'string' ? body.nextCursor : null }
}

export function MediaLibrary({
  newDirection = false,
  initialItems,
  initialNextCursor = null,
}: {
  newDirection?: boolean
  initialItems?: MediaLibraryItem[]
  initialNextCursor?: string | null
} = {}) {
  const router = useRouter()
  const hasInitialPage = initialItems !== undefined
  const [filters, setFilters] = useState(initialFilters)
  const [view, setView] = useState<'grid' | 'list'>('grid')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [items, setItems] = useState<MediaLibraryItem[]>(initialItems ?? [])
  const itemsRef = useRef(items)
  itemsRef.current = items
  const [nextCursor, setNextCursor] = useState<string | null>(hasInitialPage ? initialNextCursor : null)
  const [state, setState] = useState<'loading' | 'ready' | 'error'>(hasInitialPage ? 'ready' : 'loading')
  const skipInitialLoadRef = useRef(hasInitialPage)
  const [error, setError] = useState<string | null>(null)
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [openKey, setOpenKey] = useState<string | null>(null)
  const controllerRef = useRef<AbortController | null>(null)
  const sequenceRef = useRef(0)
  const requestFilters = useMemo(() => ({ type: filters.type, favorite: filters.favorite, query: debouncedQuery, sort: filters.sort, social: filters.social }), [filters.type, filters.favorite, filters.sort, filters.social, debouncedQuery])

  useEffect(() => { const timer = window.setTimeout(() => setDebouncedQuery(filters.query), 250); return () => window.clearTimeout(timer) }, [filters.query])
  const load = useCallback(async (activeFilters: LibraryFilters, cursor: string | null = null) => {
    controllerRef.current?.abort()
    const controller = new AbortController(); controllerRef.current = controller
    const sequence = ++sequenceRef.current
    if (cursor) { setLoadingMore(true); setLoadMoreError(null) } else { setState('loading'); setError(null); setLoadMoreError(null) }
    try {
      let pageCursor = cursor
      const collected: MediaLibraryItem[] = []
      let lastNext: string | null = null
      for (let page = 0; page < MAX_EMPTY_LIBRARY_PAGES; page += 1) {
        const result = await readResponse(await fetch(requestUrl(activeFilters, pageCursor), { signal: controller.signal }))
        if (sequence !== sequenceRef.current) return
        for (const item of result.items) {
          if (!collected.some(existing => existing.key === item.key)) collected.push(item)
        }
        lastNext = result.nextCursor
        if (collected.length > 0 || !result.nextCursor || result.nextCursor === pageCursor) break
        pageCursor = result.nextCursor
      }
      if (sequence !== sequenceRef.current) return
      setItems(previous => {
        const base = cursor ? previous : []
        return [...base, ...collected.filter(item => !base.some(existing => existing.key === item.key))]
      })
      setNextCursor(lastNext); setState('ready')
    } catch (reason) {
      if (controller.signal.aborted || sequence !== sequenceRef.current) return
      const message = reason instanceof Error ? reason.message : 'The library could not be loaded.'
      if (cursor) setLoadMoreError(message); else { setError(message); setState('error') }
    } finally { if (sequence === sequenceRef.current) setLoadingMore(false) }
  }, [])

  useEffect(() => {
    const isDefaultQuery = requestFilters.type === initialFilters.type
      && requestFilters.favorite === initialFilters.favorite
      && requestFilters.query === initialFilters.query
      && requestFilters.sort === initialFilters.sort
      && (!requestFilters.social || requestFilters.social === 'all')
    if (skipInitialLoadRef.current && isDefaultQuery) return () => controllerRef.current?.abort()
    skipInitialLoadRef.current = false
    void load(requestFilters)
    return () => controllerRef.current?.abort()
  }, [load, requestFilters])
  const linkedItemTriedRef = useRef<string | null>(null)
  const linkedItemControllerRef = useRef<AbortController | null>(null)
  const linkedItemErrorRef = useRef<string | null>(null)
  useEffect(() => () => { linkedItemControllerRef.current?.abort(); linkedItemTriedRef.current = null }, [])
  // A read for a linked item stops when the view changes: the item may not belong in the new one.
  useEffect(() => () => linkedItemControllerRef.current?.abort(), [requestFilters])
  useEffect(() => {
    if (state !== 'ready') return
    const params = new URLSearchParams(window.location.search)
    const linkedId = params.get('item')?.toLowerCase() ?? null
    const itemId = linkedId ?? (isCreatorSocialPostingEnabled() ? params.get('postVideo') : null)
    if (!itemId) return
    const match = items.find((item) => item.id.toLowerCase() === itemId.toLowerCase())
    if (match) {
      setOpenKey(match.key)
      if (linkedId) {
        dropItemParam()
        // Opened from a later page after an earlier read failed: that message is out of date.
        const stale = linkedItemErrorRef.current
        if (stale) { linkedItemErrorRef.current = null; setError(current => current === stale ? null : current) }
      }
    }
    else if (linkedId === itemId) {
      // ENG-1639 — a link to an item past the first page (Settings → Usage "Open result", the A47
      // connector's Check link) reads it by id, once, then opens it. When it can't be opened, the
      // reason is said plainly: still being made, didn't finish, or not this person's / gone.
      // Read once per link, and not cut short when the list changes meanwhile (live status, a page).
      if (linkedItemTriedRef.current === itemId) return
      linkedItemTriedRef.current = itemId
      const controller = new AbortController(); linkedItemControllerRef.current = controller
      const showProblem = (message: string) => { linkedItemErrorRef.current = message; setError(message) }
      void fetch(`/api/media-library?item=${encodeURIComponent(itemId)}`, { signal: controller.signal })
        .then(async response => {
          const body = await response.json().catch(() => ({})) as { items?: MediaLibraryItem[]; missing?: unknown; error?: string }
          if (controller.signal.aborted) return
          if (response.status === 400) return showProblem(LINKED_ITEM_MESSAGES.not_found)
          if (!response.ok || !Array.isArray(body.items)) return showProblem(LINKED_ITEM_FAILED)
          const item = body.items.find(entry => entry.id.toLowerCase() === itemId)
          if (!item) return showProblem(LINKED_ITEM_MESSAGES[linkedItemMissing(body.missing)])
          setItems(current => current.some(entry => entry.key === item.key) ? current : [item, ...current])
          setOpenKey(item.key)
          dropItemParam()
        })
        .catch(() => { if (!controller.signal.aborted) showProblem(LINKED_ITEM_FAILED) })
      return
    }
    else if (isCreatorSocialPostingEnabled() && params.get('postVideo') === itemId) {
      const controller = new AbortController()
      void fetch(`/api/ai-videos/${encodeURIComponent(itemId)}`, { signal: controller.signal })
        .then(async response => { if (!response.ok) throw new Error('This video is unavailable.'); return response.json() })
        .then(row => { const item = normalizeVideo(row, null); if (!item.socialEligible) throw new Error('This video cannot be posted.'); setItems(current => current.some(entry => entry.id === item.id) ? current : [item, ...current]); setOpenKey(item.key) })
        .catch(reason => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Could not restore post.') })
      return () => controller.abort()
    }
  }, [items, state])
  useEffect(() => {
    if (!isCreatorSocialPostingEnabled()) return
    const controller = new AbortController()
    const pending = new Set<string>()
    const refresh = async (generationId: string) => {
      if (pending.has(generationId)) return
      pending.add(generationId)
      try {
        const response = await fetch(`/api/ai-videos/${encodeURIComponent(generationId)}/social`, { signal: controller.signal })
        if (!response.ok) return
        const result = await response.json() as CreatorVideoSocialResponse
        if (controller.signal.aborted) return
        setItems(current => current.map(item => item.socialEligible && item.id === generationId
          ? { ...item, social: { hasDraft: Boolean(result.draft), posts: result.posts } } : item).filter(item => {
          if (item.id !== generationId || !requestFilters.social || requestFilters.social === 'all') return true
          const posted = item.social?.posts.some(post => post.status === 'completed')
          return requestFilters.social === 'drafts' ? item.social?.hasDraft : requestFilters.social === 'posted' ? posted : !posted
        }))
      } catch { /* A failed observation keeps the last known posting status. */ }
      finally { pending.delete(generationId) }
    }
    const onUpdate = (event: Event) => {
      const id = (event as CustomEvent<{ generationId?: string }>).detail?.generationId
      if (id && itemsRef.current.some(item => item.socialEligible && item.id === id)) void refresh(id)
    }
    window.addEventListener('creator-video-social-updated', onUpdate)
    const timer = window.setInterval(() => {
      for (const item of itemsRef.current) if (item.social?.posts.some(post => post.status === 'uploading')) void refresh(item.id)
    }, 8000)
    return () => { controller.abort(); window.removeEventListener('creator-video-social-updated', onUpdate); window.clearInterval(timer) }
  }, [requestFilters.social])
  const { message: liveMessage, announce } = useAnnouncer()
  useLibraryLiveStatus(items, setItems, (item) => {
    if (item.type !== 'video') {
      announce(`${item.title} didn’t work.${item.refunded ? ' Credits returned.' : ''}`)
      return
    }
    // The row leaves the Library (ENG-1308). The reason is the same approved wording as AI Videos,
    // never the stored provider text.
    const error = categorizeVideoError(item.errorMessage)
    const refund = item.refunded && (item.creditsCharged ?? 0) > 0
      ? ` Your ${formatUsageDollars(item.creditsCharged ?? 0)} of usage was returned.`
      : ''
    announce(`${error.label}. ${error.suggestion}${refund}`)
    toast.error(error.label, { description: `${error.suggestion}${refund}` })
  })
  const changeFilters = (next: LibraryFilters) => { setFilters(next); if (next.query === filters.query) setDebouncedQuery(next.query) }
  const retry = () => void load(requestFilters)
  const toggleFavorite = async (item: MediaLibraryItem) => {
    const original = item.isFavorite; setItems(previous => previous.map(candidate => candidate.key === item.key ? { ...candidate, isFavorite: !original } : candidate)); setError(null)
    try {
      const response = await fetch(`/api/media-library/${item.type}/${item.id}/metadata`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ isFavorite: !original, audioSourceKind: item.audioSourceKind }) })
      if (!response.ok) { const body = await response.json().catch(() => ({})); throw new Error(typeof body.error === 'string' ? body.error : 'Could not save favourite.') }
    } catch (reason) { setItems(previous => previous.map(candidate => candidate.key === item.key ? { ...candidate, isFavorite: original } : candidate)); setError(reason instanceof Error ? reason.message : 'Could not save favourite.') }
  }
  const clearFilters = () => { setDebouncedQuery(''); setFilters(initialFilters) }
  const updateMetadata = async (item: MediaLibraryItem, update: { title?: string; isFavorite?: boolean }) => {
    const response = await fetch(`/api/media-library/${item.type}/${item.id}/metadata`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ displayName: update.title, isFavorite: update.isFavorite, audioSourceKind: item.audioSourceKind }) })
    const body = await response.json().catch(() => ({})) as { error?: string; metadata?: { displayName?: string; isFavorite?: boolean } }
    if (!response.ok) throw new Error(body.error || 'Could not save metadata.')
    setItems(previous => previous.map(candidate => candidate.key === item.key ? { ...candidate, title: body.metadata?.displayName ?? update.title ?? candidate.title, isFavorite: body.metadata?.isFavorite ?? update.isFavorite ?? candidate.isFavorite } : candidate))
  }
  const deleteItem = async (item: MediaLibraryItem) => {
    const endpoint = item.audioSourceKind === 'music' ? '/api/v1/music' : item.audioSourceKind === 'sound-scene' ? '/api/audio-scenes' : `/api/v1/ai-${item.type === 'voice' ? 'voice' : `${item.type}s`}`
    const response = await fetch(`${endpoint}/${item.id}`, { method: 'DELETE' })
    if (!response.ok) { const body = await response.json().catch(() => ({})) as { error?: string }; throw new Error(body.error || 'Could not delete creation.') }
    setItems(previous => previous.filter(candidate => candidate.key !== item.key)); setOpenKey(null)
  }
  const cancelVideo = async (item: MediaLibraryItem) => {
    const response = await fetch(`/api/v1/ai-videos/${item.id}`, { method: 'DELETE' })
    if (!response.ok) { const body = await response.json().catch(() => ({})) as { error?: string }; throw new Error(body.error || 'Could not cancel generation.') }
    // ENG-1308: the DELETE succeeds even when the refund fails, so draw the tile from the re-read row.
    const row = await fetch(`/api/v1/ai-videos/${item.id}`).then(r => r.ok ? r.json() as Promise<{ status?: string; credits_refunded?: boolean }> : null).catch(() => null)
    setItems(previous => previous.map(candidate => candidate.key === item.key ? { ...candidate, status: row?.status ?? 'cancelled', refunded: row?.credits_refunded === true, mediaUrl: null } : candidate))
  }
  const createWith = (item: MediaLibraryItem, mode: MediaLibraryItem['type'] = item.type) => {
    if (mode === 'voice') {
      if (item.audioSourceKind === 'music') {
        saveCreationPrefill({ mode: 'music', brief: item.prompt ?? '', trackType: item.musicTrackType ?? 'background',
          length: item.musicLength ?? 'clip', lyricMode: item.musicLyricMode ?? null,
          providedLyrics: item.musicLyricMode === 'provided' ? item.musicLyrics ?? null : null })
        router.push('/dashboard/ai-audio?mode=music')
        return
      }
      const scene = item.audioSourceKind === 'sound-scene'
      saveCreationPrefill(scene ? { mode: 'sound-scene', prompt: item.prompt ?? '' } : { mode: 'voice', script: item.prompt ?? '' })
      router.push(`/dashboard/ai-audio?mode=${scene ? 'sound-scene' : 'voiceover'}`)
    }
    else if (mode === 'video') {
      if (item.type === 'image') saveCreationPrefill(animateImageToVideoPrefill(item.id))
      else saveCreationPrefill({
        mode,
        prompt: item.prompt ?? '',
        model: item.model ?? undefined,
        negativePrompt: item.negativePrompt ?? undefined,
        options: item.videoOptions ?? undefined,
      }, item.ownerId)
      router.push('/dashboard/ai-videos')
    } else { saveCreationPrefill({ mode, prompt: item.prompt ?? '', sourceImageId: item.id }); router.push('/dashboard/ai-images') }
  }
  const recreate = (item: MediaLibraryItem) => {
    if (item.type === 'voice' && item.audioSourceKind && !['music', 'sound-scene', 'voiceover'].includes(item.audioSourceKind)) {
      setError('Original settings are unavailable for this archived audio. You can still open or download it.')
      return
    }
    const kind = item.type === 'voice' ? item.audioSourceKind === 'music' ? 'music' : item.audioSourceKind === 'sound-scene' ? 'sound-scene' : 'voiceover' : item.type
    router.push(savedRecreationUrl(kind, item.id))
  }
  // ENG-1351: a 1080p, extended or upscaled video started from the preview joins the list straight
  // away, so the live-status check watches it. On staging that check is also what sends it.
  // The job has already started by now, so a failed read here must not reach the dialog as a failed start.
  // A view the new row does not belong in (other type, favourites, social filter, oldest first, a search
  // it does not match) leaves it out; the promote route sends the job either way.
  const promoted = async (videoId: string) => {
    try {
      const response = await fetch(`/api/v1/ai-videos/${encodeURIComponent(videoId)}`)
      if (!response.ok) return
      const row = await response.json() as Record<string, unknown>
      if (typeof row.id !== 'string') return
      const item = normalizeVideo(row, null)
      const query = requestFilters.query.toLowerCase()
      const fitsView = (requestFilters.type === 'all' || requestFilters.type === 'video')
        && !requestFilters.favorite
        && (!requestFilters.social || requestFilters.social === 'all')
        && requestFilters.sort === 'newest'
        && (!query || `${item.title} ${item.prompt ?? ''}`.toLowerCase().includes(query))
      if (!fitsView) return
      setItems(current => current.some(entry => entry.key === item.key) ? current : [item, ...current])
    } catch (reason) {
      console.error('[media-library] could not load the new video', reason)
    }
  }
  const openItem = items.find(item => item.key === openKey) ?? null
  const closeDetail = (open: boolean) => {
    if (open) return
    setOpenKey(null)
    const url = new URL(window.location.href)
    url.searchParams.delete('item')
    url.searchParams.delete('postVideo')
    window.history.replaceState(null, '', url.pathname + url.search + url.hash)
  }
  const filtered = Boolean(requestFilters.query || requestFilters.favorite || requestFilters.type !== 'all' || (requestFilters.social && requestFilters.social !== 'all'))

  if (newDirection) {
    return <NewDirectionLibraryView
      filters={filters} onFiltersChange={changeFilters} view={view} onViewChange={setView}
      state={state} error={error} loadMoreError={loadMoreError} loadingMore={loadingMore}
      items={items} hasMore={Boolean(nextCursor)} filtered={filtered}
      onRetry={retry} onLoadMore={() => void load(requestFilters, nextCursor)} onClearFilters={clearFilters}
      onStartCreating={() => router.push('/dashboard/create')}
      previewOpen={Boolean(openItem)} openKey={openKey} liveMessage={liveMessage} announce={announce}
      onFavorite={toggleFavorite} onOpen={(item) => setOpenKey(item.key)}
      dialog={<MediaDetailDialog appearance="new-direction" open={Boolean(openItem)} item={openItem} items={items} onOpenChange={closeDetail} onOpenItem={(item) => setOpenKey(item.key)} onUpdate={updateMetadata} onDelete={deleteItem} onCancelVideo={cancelVideo} onCreate={createWith} onRecreate={recreate} onPromoted={promoted} />}
    />
  }

  return <div className="mx-auto w-full max-w-[1600px] pb-[calc(5.5rem+env(safe-area-inset-bottom))] lg:pb-10">
    <CreatorPageHeader title="Library">
      <LibraryToolbar filters={filters} onChange={changeFilters} view={view} onViewChange={setView} />
    </CreatorPageHeader>
    {state !== 'error' && error && <div role="alert" className="mt-5 border border-destructive/20 bg-destructive/5 p-4 text-sm text-destructive">{error}</div>}
    <div className="mt-1">
      {state === 'loading' && <LoadingGrid />}
      {state === 'error' && <div role="alert" className="border border-destructive/20 bg-destructive/5 p-5"><p className="text-sm text-destructive">{error}</p><button type="button" onClick={retry} className="mt-3 min-h-10 rounded-sm border border-destructive/20 px-4 text-sm font-medium text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Retry</button></div>}
      {state === 'ready' && items.length === 0 && !nextCursor && <CreatorEmptyState kind={Boolean(requestFilters.query || requestFilters.favorite || requestFilters.type !== 'all') ? 'no-results' : 'empty'} onAction={Boolean(requestFilters.query || requestFilters.favorite || requestFilters.type !== 'all') ? clearFilters : () => router.push('/dashboard/create')} />}
      {state === 'ready' && (items.length > 0 || nextCursor) && <>{items.length > 0 && <LibraryGrid items={items} view={view} onFavorite={toggleFavorite} onOpen={(item) => setOpenKey(item.key)} />}{loadMoreError && nextCursor && <div role="alert" className="mt-5 flex flex-wrap items-center justify-between gap-3 border border-destructive/20 bg-destructive/5 p-4"><p className="text-sm text-destructive">{loadMoreError}</p><button type="button" onClick={() => void load(requestFilters, nextCursor)} className="min-h-10 rounded-sm border border-destructive/20 px-4 text-sm font-medium text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Retry load more</button></div>}{nextCursor && <div className="mt-7 text-center"><button type="button" disabled={loadingMore} onClick={() => void load(requestFilters, nextCursor)} className="min-h-11 rounded-sm border border-border bg-card px-5 text-sm font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60">{loadingMore ? 'Loading…' : 'Load more'}</button></div>}</>}
    </div>
    <MediaDetailDialog open={Boolean(openItem)} item={openItem} items={items} onOpenChange={closeDetail} onOpenItem={(item) => setOpenKey(item.key)} onUpdate={updateMetadata} onDelete={deleteItem} onCancelVideo={cancelVideo} onCreate={createWith} onPromoted={promoted} />
  </div>
}

function LoadingGrid() { return <div role="status" aria-live="polite" aria-label="Loading library" className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">{Array.from({ length: 8 }, (_, index) => <div key={index} className="aspect-[4/3] animate-pulse rounded-[18px] bg-muted" />)}</div> }
