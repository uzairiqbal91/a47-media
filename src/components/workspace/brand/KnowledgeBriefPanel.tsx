'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Check, Loader2, Pencil, RefreshCw, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { RichText } from '@/components/content-display/RichText'
import type { BriefFact } from '@/lib/knowledge/knowledge-brief-prompt'
import { cn } from '@/lib/utils'

/**
 * ENG-1526 — the knowledge brief, at the top of Brand Setup › Knowledge: the one page an AI writes
 * from everything switched on, the facts it found for a person to confirm, and every earlier version.
 *
 * It rebuilds itself after the shelf changes (`schedule-brief-rebuild.ts`), so this polls while a
 * build is running or due. A brief a person edited is never replaced on its own: the panel says the
 * shelf has moved on and offers Rebuild.
 */

interface VersionSummary {
  id: string
  versionNumber: number
  origin: 'generated' | 'edited'
  createdAt: string
  itemCount: number
}

interface BriefView {
  current: (VersionSummary & { bodyMd: string; facts: BriefFact[] }) | null
  versions: VersionSummary[]
  building: boolean
  outOfDate: boolean
  error: string | null
}

/** How often to look again while a build is running or about to start. */
const POLL_MS = 5_000
/** Long enough for the 20 s settle and a slow build; past this, stop and let a reload pick it up. */
const POLL_FOR_MS = 4 * 60 * 1000
/** The brief folds past this many characters until "Show all". */
const FOLDED_CHARS = 1_400

function when(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

export function KnowledgeBriefPanel({
  workspaceId,
  isStaff,
  shelfVersion,
  shelfItems = 0,
}: {
  workspaceId: string
  isStaff: boolean
  /** Bumped by the shelf list on every change, so the panel looks again. */
  shelfVersion: number
  /** How many items the shelf holds, so an empty brief over a full shelf offers Rebuild. */
  shelfItems?: number
}) {
  const base = `/api/w/${workspaceId}/knowledge/brief`
  const [view, setView] = useState<BriefView | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [asking, setAsking] = useState(false)
  const [showAll, setShowAll] = useState(false)
  const [oldVersion, setOldVersion] = useState<{ versionNumber: number; bodyMd: string } | null>(null)
  const pollUntil = useRef(0)

  const load = useCallback(async () => {
    try {
      const res = await fetch(base)
      if (!res.ok) throw new Error(String(res.status))
      setView((await res.json()) as BriefView)
      setLoadFailed(false)
    } catch {
      setLoadFailed(true)
    }
  }, [base])

  // Every shelf change starts a fresh polling window.
  useEffect(() => {
    pollUntil.current = Date.now() + POLL_FOR_MS
    void load()
  }, [load, shelfVersion])

  const due = Boolean(view && (view.building || (view.outOfDate && view.current?.origin !== 'edited' && !view.error)))
  useEffect(() => {
    if (!due || editing) return
    const timer = setInterval(() => {
      if (Date.now() > pollUntil.current) return
      void load()
    }, POLL_MS)
    return () => clearInterval(timer)
  }, [due, editing, load])

  async function rebuild() {
    setAsking(true)
    const res = await fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'rebuild' }) }).catch(() => null)
    setAsking(false)
    if (!res || (res.status !== 202 && !res.ok)) {
      const data = (await res?.json().catch(() => null)) as { error?: string } | null
      toast.error(data?.error ?? 'The brief could not be rebuilt just now. Try again.')
      return
    }
    pollUntil.current = Date.now() + POLL_FOR_MS
    setView((current) => (current ? { ...current, building: true, error: null } : current))
  }

  async function saveEdit() {
    if (!view?.current) return
    setSaving(true)
    const res = await fetch(base, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bodyMd: draft, basedOnVersion: view.current.versionNumber }),
    }).catch(() => null)
    const data = (await res?.json().catch(() => null)) as { view?: BriefView; error?: string } | null
    setSaving(false)
    if (!res?.ok || !data?.view) {
      toast.error(data?.error ?? 'Your edit could not be saved. Try again.')
      return
    }
    setView(data.view)
    setEditing(false)
    toast.success('Saved. Your wording stays until someone presses Rebuild.')
  }

  async function decide(fact: BriefFact, decision: 'confirm' | 'dismiss') {
    const res = await fetch(`${base}/facts/${fact.id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision }),
    }).catch(() => null)
    const data = (await res?.json().catch(() => null)) as { fact?: BriefFact; error?: string } | null
    if (!res?.ok || !data?.fact) {
      toast.error(data?.error ?? 'That fact could not be updated. Try again.')
      return
    }
    setView((current) =>
      current?.current
        ? { ...current, current: { ...current.current, facts: current.current.facts.map((f) => (f.id === fact.id ? data.fact! : f)) } }
        : current,
    )
    if (decision === 'confirm') toast.success('Added to Confirmed facts. The writers may now state it.')
  }

  async function openVersion(id: string) {
    const res = await fetch(`${base}?version=${id}`).catch(() => null)
    const data = (await res?.json().catch(() => null)) as { version?: { versionNumber: number; bodyMd: string } } | null
    if (data?.version) setOldVersion(data.version)
    else toast.error('That version could not be opened.')
  }

  if (loadFailed && !view) {
    return (
      <section className="flex items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 font-sans text-sm text-amber-900">
        The knowledge brief could not be loaded.
        <Button variant="outline" size="sm" onClick={() => void load()}>Try again</Button>
      </section>
    )
  }
  if (!view) return null

  const current = view.current
  const body = current?.bodyMd ?? ''
  const openFacts = current?.facts.filter((f) => f.status === 'open') ?? []
  const added = current?.facts.filter((f) => f.status === 'added').length ?? 0
  const folded = !showAll && body.length > FOLDED_CHARS

  let status: string
  if (view.building) status = 'Rebuilding from everything switched on… this takes up to two minutes.'
  else if (view.error) status = view.error
  else if (!current) status = view.outOfDate ? 'Writing the first brief in a moment…' : shelfItems > 0 ? 'No brief yet. Press Rebuild to write one from what is on the shelf.' : 'Add something to the shelf and the brief writes itself.'
  else if (view.outOfDate && current.origin === 'edited') status = 'The shelf changed since this was edited. Rebuild to include the new material; your edit stays in the history.'
  else if (view.outOfDate) status = 'The shelf changed. Rebuilding in a moment…'
  else status = `Version ${current.versionNumber} · ${current.origin === 'edited' ? 'edited by a person' : `written from ${current.itemCount} item${current.itemCount === 1 ? '' : 's'}`} · ${when(current.createdAt)}`

  return (
    <section className="space-y-3 rounded-lg border border-border bg-card p-4" data-testid="knowledge-brief">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-0.5">
          <h2 className="font-display text-lg font-semibold text-foreground">Knowledge brief</h2>
          <p className={cn('font-sans text-xs', view.error ? 'text-amber-900' : 'text-muted-foreground')} data-testid="knowledge-brief-status" role="status">
            {(view.building || (view.outOfDate && current?.origin !== 'edited' && !view.error)) && (
              <Loader2 className="mr-1 inline h-3 w-3 animate-spin" aria-hidden="true" />
            )}
            {status}
          </p>
        </div>
        {!editing && (
          <div className="flex flex-wrap gap-2">
            {current && body && (
              <Button variant="outline" className="h-11 gap-1.5 lg:h-9" disabled={view.building} onClick={() => { setDraft(body); setEditing(true) }} data-testid="knowledge-brief-edit">
                <Pencil className="h-4 w-4" aria-hidden="true" />
                Edit
              </Button>
            )}
            <Button
              variant="outline"
              className="h-11 gap-1.5 lg:h-9"
              disabled={asking || view.building}
              onClick={() => void rebuild()}
              title="One AI pass over everything switched on, about 5–20¢"
              data-testid="knowledge-brief-rebuild"
            >
              <RefreshCw className={cn('h-4 w-4', view.building && 'animate-spin')} aria-hidden="true" />
              Rebuild
            </Button>
          </div>
        )}
      </header>

      {editing ? (
        <div className="space-y-2">
          <Textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={18} aria-label="Knowledge brief" className="font-mono text-[13px]" />
          <p className="font-sans text-xs text-muted-foreground">
            Markdown. Write what the client knows, not how they sound (that is Voice) or what they must not do (that is Rules).
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" className="h-11 lg:h-9" onClick={() => setEditing(false)}>Cancel</Button>
            <Button className="h-11 lg:h-9" disabled={saving || !draft.trim()} onClick={() => void saveEdit()} data-testid="knowledge-brief-save">
              {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" />}
              Save as a new version
            </Button>
          </div>
        </div>
      ) : body ? (
        <div className="relative">
          <div className={cn('overflow-hidden font-sans text-sm', folded && 'max-h-72')} data-testid="knowledge-brief-body">
            <RichText>{body}</RichText>
          </div>
          {body.length > FOLDED_CHARS && (
            <button type="button" className="mt-2 font-sans text-sm font-semibold text-primary" onClick={() => setShowAll((v) => !v)}>
              {showAll ? 'Show less' : 'Show all'}
            </button>
          )}
        </div>
      ) : null}

      {current && (openFacts.length > 0 || added > 0) && (
        <div className="space-y-2 border-t border-border pt-3" data-testid="knowledge-facts">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="font-display text-base font-semibold text-foreground">Facts to confirm</h3>
            <span className="font-sans text-xs text-muted-foreground">
              Background until confirmed — the writers do not state them.{added > 0 ? ` ${added} added to Confirmed facts.` : ''}
            </span>
          </div>
          {!isStaff && openFacts.length > 0 && (
            <p className="font-sans text-xs text-muted-foreground">Your account manager confirms facts.</p>
          )}
          <ul className="divide-y divide-border rounded-md border border-border">
            {openFacts.map((fact) => (
              <li key={fact.id} className="space-y-1.5 px-3 py-2.5" data-testid="knowledge-fact">
                <p className="font-sans text-sm text-foreground">{fact.claim}</p>
                <p className="font-sans text-xs text-muted-foreground">
                  From {fact.itemTitle}: &ldquo;{fact.quote}&rdquo;
                </p>
                <div className="flex flex-wrap gap-2">
                  {isStaff && (
                    <Button size="sm" className="h-9 gap-1" onClick={() => void decide(fact, 'confirm')} data-testid="knowledge-fact-confirm">
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      Add to Confirmed facts
                    </Button>
                  )}
                  <Button size="sm" variant="outline" className="h-9 gap-1" onClick={() => void decide(fact, 'dismiss')} data-testid="knowledge-fact-dismiss">
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                    Not a fact
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {view.versions.length > 1 && (
        <details className="border-t border-border pt-3" data-testid="knowledge-brief-history">
          <summary className="cursor-pointer font-sans text-sm font-medium text-foreground">Earlier versions ({view.versions.length - 1})</summary>
          <ul className="mt-2 space-y-1">
            {view.versions.slice(1).map((version) => (
              <li key={version.id}>
                <button type="button" className="font-sans text-sm text-primary hover:underline" onClick={() => void openVersion(version.id)}>
                  Version {version.versionNumber} · {version.origin === 'edited' ? 'edited by a person' : `from ${version.itemCount} items`} · {when(version.createdAt)}
                </button>
              </li>
            ))}
          </ul>
          {oldVersion && (
            <div className="mt-3 space-y-2 rounded-md border border-dashed border-border p-3">
              <div className="flex items-center justify-between">
                <p className="font-sans text-xs font-semibold text-muted-foreground">Version {oldVersion.versionNumber} (read only)</p>
                <button type="button" className="font-sans text-xs text-primary" onClick={() => setOldVersion(null)}>Close</button>
              </div>
              <div className="font-sans text-sm"><RichText>{oldVersion.bodyMd || '_Empty: nothing was switched on._'}</RichText></div>
            </div>
          )}
        </details>
      )}
    </section>
  )
}
