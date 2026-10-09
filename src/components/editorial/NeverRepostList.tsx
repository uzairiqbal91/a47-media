'use client'

import { useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

/**
 * ENG-1172 — "Never repost from": accounts whose videos are never used for a morning video, from the
 * watch list, X or anywhere else (a takedown, a bad experience). Saved at once, one account at a
 * time — not with the rest of the routine form, so a stale form can never wipe it.
 */
type Platform = 'instagram' | 'tiktok' | 'x'
interface Entry { id: string; platform: Platform; handle: string; reason: string | null }

const LABEL: Record<Platform, string> = { instagram: 'Instagram', tiktok: 'TikTok', x: 'X' }

export function NeverRepostList({ workspaceId }: { workspaceId: string }) {
  const [entries, setEntries] = useState<Entry[] | null>(null)
  const [handle, setHandle] = useState('')
  // X first: the top-ups search X and TikTok, so that is where an unwanted account turns up.
  const [platform, setPlatform] = useState<Platform>('x')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Kept apart from `error`: a list that never loaded must not later read as complete.
  const [loadFailed, setLoadFailed] = useState(false)
  const url = `/api/w/${workspaceId}/routine/never-repost`

  useEffect(() => {
    let live = true
    fetch(url)
      .then(async (res) => (res.ok ? ((await res.json()) as { entries: Entry[] }).entries : Promise.reject(new Error('read'))))
      .then((list) => { if (live) setEntries(list) })
      .catch(() => { if (live) setLoadFailed(true) })
    return () => { live = false }
  }, [url])

  const add = async () => {
    if (!handle.trim() || busy || loadFailed) return
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ platform, handle }) })
      const body = (await res.json().catch(() => ({}))) as { entry?: Entry; error?: string }
      if (!res.ok || !body.entry) return setError(body.error ?? 'That account could not be added. Try again.')
      setEntries((list) => [body.entry!, ...(list ?? []).filter((e) => e.id !== body.entry!.id)])
      setHandle('')
    } catch {
      setError('That account could not be added. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  const remove = async (id: string) => {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(url, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) })
      if (!res.ok) return setError('That account could not be removed. Try again.')
      setEntries((list) => (list ?? []).filter((e) => e.id !== id))
    } catch {
      setError('That account could not be removed. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-2 rounded-md border border-black/10 p-3">
      <p className="text-sm font-semibold text-foreground">Never repost from</p>
      <p className="text-xs leading-relaxed text-muted-foreground">
        Videos from these accounts are never used, from your watch list, X or anywhere else. Saved straight away.
      </p>
      {loadFailed && <p className="text-xs text-destructive" role="alert">The list could not be loaded. Reload the page to see or change it.</p>}
      {entries && entries.length > 0 && (
        <ul className="space-y-1">
          {entries.map((entry) => (
            <li key={entry.id} className="flex items-center justify-between gap-2 text-sm">
              <span>{entry.handle} <span className="text-xs text-muted-foreground">on {LABEL[entry.platform]}</span></span>
              <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void remove(entry.id)}>Remove</Button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Platform"
          className="h-9 rounded-md border border-input bg-background px-2 text-sm"
          value={platform}
          onChange={(event) => setPlatform(event.target.value as Platform)}
        >
          <option value="x">X</option>
          <option value="tiktok">TikTok</option>
          <option value="instagram">Instagram</option>
        </select>
        <Input
          className="h-9 min-w-0 flex-1"
          placeholder="@account"
          value={handle}
          onChange={(event) => setHandle(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void add() } }}
        />
        <Button type="button" size="sm" disabled={busy || loadFailed || !handle.trim()} onClick={() => void add()}>Add</Button>
      </div>
      {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
    </div>
  )
}
