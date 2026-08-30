'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import type { MediaLibraryItem } from '@/lib/media-library/types'
import { LibraryMasonry } from './LibraryMasonry'
import { LibraryToolbar, type LibraryFilters } from './LibraryToolbar'
import { MediaDetailDialog } from './MediaDetailDialog'
import { saveCreationPrefill } from '@/lib/dashboard/creation-prefill'

const initialFilters: LibraryFilters = { type: 'all', favorite: false, query: '', sort: 'newest' }
type LibraryResponse = { items: MediaLibraryItem[]; nextCursor: string | null }

function requestUrl(filters: LibraryFilters, cursor?: string | null) {
  const params = new URLSearchParams({ type: filters.type, favorite: String(filters.favorite), query: filters.query, sort: filters.sort })
  if (cursor) params.set('cursor', cursor)
  return `/api/media-library?${params.toString()}`
}
async function readResponse(response: Response): Promise<LibraryResponse> {
  const body = await response.json().catch(() => ({})) as Partial<LibraryResponse> & { error?: string }
  if (!response.ok) throw new Error(body.error || 'The library could not be loaded.')
  if (!Array.isArray(body.items)) throw new Error('The library response was invalid.')
  return { items: body.items, nextCursor: typeof body.nextCursor === 'string' ? body.nextCursor : null }
}

export function MediaLibrary() {
  const router = useRouter()
  const [filters, setFilters] = useState(initialFilters)
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [items, setItems] = useState<MediaLibraryItem[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [error, setError] = useState<string | null>(null)
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [selecting, setSelecting] = useState(false)
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set())
  const [openKey, setOpenKey] = useState<string | null>(null)
  const controllerRef = useRef<AbortController | null>(null)
  const sequenceRef = useRef(0)
  const requestFilters = useMemo(() => ({ type: filters.type, favorite: filters.favorite, query: debouncedQuery, sort: filters.sort }), [filters.type, filters.favorite, filters.sort, debouncedQuery])

  useEffect(() => { const timer = window.setTimeout(() => setDebouncedQuery(filters.query), 250); return () => window.clearTimeout(timer) }, [filters.query])
  const load = useCallback(async (activeFilters: LibraryFilters, cursor: string | null = null) => {
    controllerRef.current?.abort()
    const controller = new AbortController(); controllerRef.current = controller
    const sequence = ++sequenceRef.current
    if (cursor) { setLoadingMore(true); setLoadMoreError(null) } else { setState('loading'); setError(null); setLoadMoreError(null); setSelectedKeys(new Set()) }
    try {
      const result = await readResponse(await fetch(requestUrl(activeFilters, cursor), { signal: controller.signal }))
      if (sequence !== sequenceRef.current) return
      setItems(previous => cursor ? [...previous, ...result.items.filter(item => !previous.some(existing => existing.key === item.key))] : result.items)
      setNextCursor(result.nextCursor); setState('ready')
    } catch (reason) {
      if (controller.signal.aborted || sequence !== sequenceRef.current) return
      const message = reason instanceof Error ? reason.message : 'The library could not be loaded.'
      if (cursor) setLoadMoreError(message); else { setError(message); setState('error') }
    } finally { if (sequence === sequenceRef.current) setLoadingMore(false) }
  }, [])

  useEffect(() => { void load(requestFilters); return () => controllerRef.current?.abort() }, [load, requestFilters])
  const changeFilters = (next: LibraryFilters) => { setFilters(next); if (next.query === filters.query) setDebouncedQuery(next.query) }
  const retry = () => void load(requestFilters)
  const toggleSelected = (item: MediaLibraryItem) => setSelectedKeys(previous => { const next = new Set(previous); next.has(item.key) ? next.delete(item.key) : next.add(item.key); return next })
  const toggleFavorite = async (item: MediaLibraryItem) => {
    const original = item.isFavorite; setItems(previous => previous.map(candidate => candidate.key === item.key ? { ...candidate, isFavorite: !original } : candidate)); setError(null)
    try {
      const response = await fetch(`/api/media-library/${item.type}/${item.id}/metadata`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ isFavorite: !original }) })
      if (!response.ok) { const body = await response.json().catch(() => ({})); throw new Error(typeof body.error === 'string' ? body.error : 'Could not save favourite.') }
    } catch (reason) { setItems(previous => previous.map(candidate => candidate.key === item.key ? { ...candidate, isFavorite: original } : candidate)); setError(reason instanceof Error ? reason.message : 'Could not save favourite.') }
  }
  const clearFilters = () => { setDebouncedQuery(''); setFilters(initialFilters) }
  const updateMetadata = async (item: MediaLibraryItem, update: { title?: string; isFavorite?: boolean }) => {
    const response = await fetch(`/api/media-library/${item.type}/${item.id}/metadata`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ displayName: update.title, isFavorite: update.isFavorite }) })
    const body = await response.json().catch(() => ({})) as { error?: string; metadata?: { displayName?: string; isFavorite?: boolean } }
    if (!response.ok) throw new Error(body.error || 'Could not save metadata.')
    setItems(previous => previous.map(candidate => candidate.key === item.key ? { ...candidate, title: body.metadata?.displayName ?? update.title ?? candidate.title, isFavorite: body.metadata?.isFavorite ?? update.isFavorite ?? candidate.isFavorite } : candidate))
  }
  const deleteItem = async (item: MediaLibraryItem) => {
    const response = await fetch(`/api/ai-${item.type === 'voice' ? 'voice' : `${item.type}s`}/${item.id}`, { method: 'DELETE' })
    if (!response.ok) { const body = await response.json().catch(() => ({})) as { error?: string }; throw new Error(body.error || 'Could not delete creation.') }
    setItems(previous => previous.filter(candidate => candidate.key !== item.key)); setOpenKey(null)
  }
  const createWith = (item: MediaLibraryItem, mode: MediaLibraryItem['type'] = item.type) => {
    if (mode === 'voice') { saveCreationPrefill({ mode: 'voice', script: item.prompt ?? '' }); router.push('/dashboard/ai-voice') }
    else if (mode === 'video') {
      saveCreationPrefill({ mode, prompt: item.prompt ?? '', ...(item.type === 'video' && { model: item.model ?? undefined, negativePrompt: item.negativePrompt ?? undefined, options: item.videoOptions ?? undefined }) })
      router.push('/dashboard/ai-videos')
    } else { saveCreationPrefill({ mode, prompt: item.prompt ?? '' }); router.push('/dashboard/ai-images') }
  }
  const openItem = items.find(item => item.key === openKey) ?? null

  return <div className="mx-auto w-full max-w-7xl pb-[calc(5.5rem+env(safe-area-inset-bottom))] lg:pb-10">
    <div className="mb-6 flex items-start justify-between gap-4"><div><p className="mb-2 text-xs font-semibold uppercase tracking-[0.2em] text-primary">Creative archive</p><h1 className="font-display text-3xl font-semibold text-foreground lg:text-5xl">Library</h1></div><button type="button" onClick={() => { setSelecting(value => !value); setSelectedKeys(new Set()) }} className="min-h-11 text-base font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{selecting ? 'Done' : 'Select'}</button></div>
    <LibraryToolbar filters={filters} onChange={changeFilters} />
    {selecting && <p className="mt-4 text-sm font-medium text-muted-foreground">{selectedKeys.size} selected</p>}
    {state !== 'error' && error && <div role="alert" className="mt-5 border border-destructive/20 bg-destructive/5 p-4 text-sm text-destructive">{error}</div>}
    <div className="mt-7">
      {state === 'loading' && <LoadingMasonry />}
      {state === 'error' && <div role="alert" className="border border-destructive/20 bg-destructive/5 p-5"><p className="text-sm text-destructive">{error}</p><button type="button" onClick={retry} className="mt-3 min-h-10 rounded-sm border border-destructive/20 px-4 text-sm font-medium text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Retry</button></div>}
      {state === 'ready' && items.length === 0 && <EmptyState filtered={Boolean(requestFilters.query || requestFilters.favorite || requestFilters.type !== 'all')} onClear={clearFilters} onCreate={() => router.push('/dashboard/create')} />}
      {state === 'ready' && items.length > 0 && <><LibraryMasonry items={items} selecting={selecting} selectedKeys={selectedKeys} onSelect={toggleSelected} onFavorite={toggleFavorite} onOpen={(item) => setOpenKey(item.key)} />{loadMoreError && nextCursor && <div role="alert" className="mt-5 flex flex-wrap items-center justify-between gap-3 border border-destructive/20 bg-destructive/5 p-4"><p className="text-sm text-destructive">{loadMoreError}</p><button type="button" onClick={() => void load(requestFilters, nextCursor)} className="min-h-10 rounded-sm border border-destructive/20 px-4 text-sm font-medium text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Retry load more</button></div>}{nextCursor && <div className="mt-7 text-center"><button type="button" disabled={loadingMore} onClick={() => void load(requestFilters, nextCursor)} className="min-h-11 rounded-sm border border-border bg-card px-5 text-sm font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60">{loadingMore ? 'Loading…' : 'Load more'}</button></div>}</>}
    </div>
    <MediaDetailDialog open={Boolean(openItem)} item={openItem} items={items} onOpenChange={(open) => { if (!open) setOpenKey(null) }} onOpenItem={(item) => setOpenKey(item.key)} onUpdate={updateMetadata} onDelete={deleteItem} onCreate={createWith} />
  </div>
}

function LoadingMasonry() { return <div role="status" aria-live="polite" aria-label="Loading library" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">{Array.from({ length: 6 }, (_, index) => <div key={index} className="aspect-[4/5] animate-pulse rounded-lg border border-border bg-muted" />)}</div> }
function EmptyState({ filtered, onClear, onCreate }: { filtered: boolean; onClear: () => void; onCreate: () => void }) { return <div className="border border-border bg-card px-5 py-16 text-center"><p className="text-base text-muted-foreground">{filtered ? 'No creations match these filters.' : 'Your library is ready for its first creation.'}</p>{filtered ? <button type="button" onClick={onClear} className="mt-4 min-h-11 rounded-sm border border-border px-4 text-sm font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Clear filters</button> : <button type="button" onClick={onCreate} className="mt-4 min-h-11 rounded-sm bg-primary px-4 text-sm font-semibold text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Create something</button>}</div> }
