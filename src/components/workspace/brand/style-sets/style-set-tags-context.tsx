'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { STYLE_SET_TOPIC_TAGS } from '@/lib/brand/style-set-tags'

/**
 * ENG-1560 — the tags of every style set on the Styles board, read once from the gallery contract
 * (ENG-1546, `GET /brand-kit/style-sets`) and shared with the gallery, its filter and the set
 * modal. Tags save one set at a time (`PATCH …/style-sets/{id}`); the screen shows the new list
 * at once and puts the old one back when the save fails.
 *
 * Staff only on the server: for anyone else the read is refused and the board simply shows no
 * tags, the same as a brand that has none.
 */

export interface StyleSetTagEntry {
  tags: string[]
  /** Offered by the generator, never saved until someone taps them. */
  suggestedTags: string[]
}

export interface StyleSetTagsValue {
  status: 'loading' | 'ready' | 'off'
  fixedTags: readonly string[]
  tagsFor: (setId: string) => StyleSetTagEntry | null
  save: (setId: string, tags: string[]) => Promise<boolean>
  savingId: string | null
  errorFor: (setId: string) => string | null
  /** The gallery filter: one tag, or null for All. */
  filter: string | null
  setFilter: (tag: string | null) => void
  /** ENG-1564 — a generated carousel set's matching video cover (ENG-1549); null when it can't have one. */
  videoCoverFor: (setId: string) => boolean | null
  /** Saves the switch (`POST …/style-sets/{id}` `video_cover`); the screen moves first and moves back on a failure. */
  saveVideoCover: (setId: string, on: boolean) => Promise<boolean>
  /** True while that set's video cover switch is being saved: the switch waits, so two taps can't race. */
  videoCoverSaving: (setId: string) => boolean
}

const StyleSetTagsContext = createContext<StyleSetTagsValue | null>(null)

export function useStyleSetTags(): StyleSetTagsValue | null {
  return useContext(StyleSetTagsContext)
}

type GalleryResponse = {
  sets?: Array<{ id: string; tags?: string[]; suggestedTags?: string[]; videoCover?: boolean | null }>
  fixedTags?: string[]
}

export function StyleSetTagsProvider({ workspaceId, enabled, children }: { workspaceId: string; enabled: boolean; children: ReactNode }) {
  const [status, setStatus] = useState<StyleSetTagsValue['status']>(enabled ? 'loading' : 'off')
  const [byId, setById] = useState<Map<string, StyleSetTagEntry>>(new Map())
  const [fixedTags, setFixedTags] = useState<readonly string[]>(STYLE_SET_TOPIC_TAGS)
  const [savingId, setSavingId] = useState<string | null>(null)
  const [errors, setErrors] = useState<Map<string, string>>(new Map())
  const [filter, setFilter] = useState<string | null>(null)
  const [covers, setCovers] = useState<Map<string, boolean>>(new Map())
  const [coverSaving, setCoverSaving] = useState<ReadonlySet<string>>(new Set())
  const coverInFlight = useRef<Set<string>>(new Set())
  const byIdRef = useRef(byId)
  byIdRef.current = byId

  useEffect(() => {
    if (!enabled) { setStatus('off'); return }
    let cancelled = false
    setStatus('loading')
    fetch(`/api/w/${workspaceId}/brand-kit/style-sets`)
      .then(async (res) => (res.ok ? ((await res.json()) as GalleryResponse) : null))
      .then((data) => {
        if (cancelled) return
        if (!data) { setStatus('off'); return }
        setById(new Map((data.sets ?? []).map((set) => [set.id, { tags: set.tags ?? [], suggestedTags: set.suggestedTags ?? [] }])))
        setCovers(new Map((data.sets ?? []).flatMap((set) => (typeof set.videoCover === 'boolean' ? [[set.id, set.videoCover] as const] : []))))
        if (Array.isArray(data.fixedTags) && data.fixedTags.length > 0) setFixedTags(data.fixedTags)
        setStatus('ready')
      })
      .catch(() => { if (!cancelled) setStatus('off') })
    return () => { cancelled = true }
  }, [workspaceId, enabled])

  // Each PATCH replaces the whole list, so saves on one set run one after another (the server keeps
  // the last tap), and only the newest save may change the screen. An older answer only moves the
  // list a failed newer save falls back to.
  const chains = useRef(new Map<string, Promise<unknown>>())
  const latest = useRef(new Map<string, number>())
  const confirmed = useRef(new Map<string, StyleSetTagEntry>())

  const save = useCallback(async (setId: string, tags: string[]) => {
    const before = byIdRef.current.get(setId) ?? { tags: [], suggestedTags: [] }
    if (!confirmed.current.has(setId)) confirmed.current.set(setId, before)
    const seq = (latest.current.get(setId) ?? 0) + 1
    latest.current.set(setId, seq)
    const isLatest = () => latest.current.get(setId) === seq
    setById((prev) => new Map(prev).set(setId, { ...before, tags }))
    setErrors((prev) => { const next = new Map(prev); next.delete(setId); return next })
    setSavingId(setId)
    const run = async () => {
      try {
        const res = await fetch(`/api/w/${workspaceId}/brand-kit/style-sets/${setId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ tags }),
        })
        const data = await res.json().catch(() => ({})) as { tags?: string[]; error?: string }
        if (!res.ok) throw new Error(data.error || "Couldn't save the tags. Try again.")
        // The server stores fixed tags in their own spelling: show what it kept.
        const kept = { ...before, tags: Array.isArray(data.tags) ? data.tags : tags }
        confirmed.current.set(setId, kept)
        if (isLatest()) setById((prev) => new Map(prev).set(setId, kept))
        return true
      } catch (error) {
        if (isLatest()) {
          const fallback = confirmed.current.get(setId) ?? before
          setById((prev) => new Map(prev).set(setId, fallback))
          setErrors((prev) => new Map(prev).set(setId, error instanceof Error ? error.message : "Couldn't save the tags. Try again."))
        }
        return false
      } finally {
        if (isLatest()) setSavingId((current) => (current === setId ? null : current))
      }
    }
    const next = (chains.current.get(setId) ?? Promise.resolve()).then(run, run)
    chains.current.set(setId, next)
    return next
  }, [workspaceId])

  const saveVideoCover = useCallback(async (setId: string, on: boolean) => {
    // One save at a time per set: two quick taps could otherwise land in either order on the server.
    if (coverInFlight.current.has(setId)) return false
    coverInFlight.current.add(setId)
    setCoverSaving(new Set(coverInFlight.current))
    setCovers((prev) => new Map(prev).set(setId, on))
    try {
      const res = await fetch(`/api/w/${workspaceId}/brand-kit/style-sets/${setId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'video_cover', on }),
      })
      if (!res.ok) throw new Error('video cover not saved')
      return true
    } catch {
      // Saves never overlap, so the value before this tap is the other one.
      setCovers((prev) => new Map(prev).set(setId, !on))
      return false
    } finally {
      coverInFlight.current.delete(setId)
      setCoverSaving(new Set(coverInFlight.current))
    }
  }, [workspaceId])

  const value = useMemo<StyleSetTagsValue>(() => ({
    status,
    fixedTags,
    tagsFor: (setId) => byId.get(setId) ?? (status === 'ready' ? { tags: [], suggestedTags: [] } : null),
    save,
    savingId,
    errorFor: (setId) => errors.get(setId) ?? null,
    filter,
    setFilter,
    videoCoverFor: (setId) => covers.get(setId) ?? null,
    saveVideoCover,
    videoCoverSaving: (setId) => coverSaving.has(setId),
  }), [status, fixedTags, byId, save, savingId, errors, filter, covers, saveVideoCover, coverSaving])

  return <StyleSetTagsContext.Provider value={value}>{children}</StyleSetTagsContext.Provider>
}
