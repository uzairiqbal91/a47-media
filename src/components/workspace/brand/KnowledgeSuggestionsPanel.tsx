'use client'

import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Check, Loader2, Pencil, Search, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import type { KnowledgeSuggestion } from '@/lib/knowledge/knowledge-suggestions'

/**
 * ENG-1526 (part B) — suggested Voice and Rules updates from the knowledge shelf, under the brief on
 * Brand Setup › Knowledge. Staff run the check and decide each card; nothing changes until they
 * accept one. The client's owner sees the cards but not the buttons: Voice and Rules are edited by
 * their account manager, as everywhere else in Brand Setup.
 */

export function KnowledgeSuggestionsPanel({ workspaceId, isStaff }: { workspaceId: string; isStaff: boolean }) {
  const base = `/api/w/${workspaceId}/knowledge/suggestions`
  const [suggestions, setSuggestions] = useState<KnowledgeSuggestion[] | null>(null)
  const [checking, setChecking] = useState(false)

  const load = useCallback(async () => {
    const res = await fetch(base).catch(() => null)
    const data = (await res?.json().catch(() => null)) as { suggestions?: KnowledgeSuggestion[] } | null
    if (res?.ok && data?.suggestions) setSuggestions(data.suggestions)
  }, [base])

  useEffect(() => {
    void load()
  }, [load])

  async function check() {
    setChecking(true)
    const res = await fetch(base, { method: 'POST' }).catch(() => null)
    const data = (await res?.json().catch(() => null)) as { suggestions?: KnowledgeSuggestion[]; added?: number; error?: string } | null
    setChecking(false)
    if (!res?.ok || !data?.suggestions) {
      toast.error(data?.error ?? 'The check could not run just now. Try again.')
      return
    }
    setSuggestions(data.suggestions)
    toast.message(data.added ? `${data.added} suggestion${data.added === 1 ? '' : 's'} to review.` : 'Nothing to change: Voice and Rules already match the shelf.')
  }

  async function decide(suggestion: KnowledgeSuggestion, decision: 'accept' | 'dismiss', edited?: string) {
    const res = await fetch(`${base}/${suggestion.id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision, ...(edited ? { edited } : {}) }),
    }).catch(() => null)
    const data = (await res?.json().catch(() => null)) as { suggestion?: KnowledgeSuggestion; error?: string } | null
    if (!res?.ok || !data?.suggestion) {
      toast.error(data?.error ?? 'That suggestion could not be updated. Try again.')
      void load()
      return false
    }
    setSuggestions((current) => current?.map((s) => (s.id === suggestion.id ? data.suggestion! : s)) ?? null)
    if (decision === 'accept') {
      toast.success(
        suggestion.target === 'voice'
          ? 'Saved to Voice. On a live client it waits for the Voice review before writers use it.'
          : `Added to Rules › ${suggestion.fieldLabel}. The writer uses it from the next piece. A later Voice change rebuilds the Rules and may reword it.`,
      )
    }
    return true
  }

  if (!suggestions) return null
  const open = suggestions.filter((s) => s.status === 'open')
  const decided = suggestions.filter((s) => s.status === 'accepted' || s.status === 'dismissed').length
  if (!isStaff && open.length === 0) return null

  return (
    <section className="space-y-3 rounded-lg border border-border bg-card p-4" data-testid="knowledge-suggestions">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-0.5">
          <h2 className="font-display text-lg font-semibold text-foreground">Suggested updates to Voice and Rules</h2>
          <p className="font-sans text-xs text-muted-foreground">
            {isStaff
              ? 'Where the shelf shows Voice or Rules are wrong or missing something. Nothing changes until you accept it.'
              : 'Your account manager decides these. Nothing changes until they accept one.'}
            {decided > 0 ? ` ${decided} decided earlier.` : ''}
          </p>
        </div>
        {isStaff && (
          <Button variant="outline" className="h-11 gap-1.5 lg:h-9" disabled={checking} onClick={() => void check()} title="One AI pass, about 5–20¢" data-testid="knowledge-suggestions-check">
            {checking ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Search className="h-4 w-4" aria-hidden="true" />}
            {checking ? 'Checking… up to two minutes' : 'Check Voice and Rules'}
          </Button>
        )}
      </header>
      {open.length > 0 && (
        <ul className="space-y-3">
          {open.map((suggestion) => (
            <SuggestionCard key={suggestion.id} suggestion={suggestion} isStaff={isStaff} onDecide={decide} />
          ))}
        </ul>
      )}
    </section>
  )
}

function SuggestionCard({
  suggestion,
  isStaff,
  onDecide,
}: {
  suggestion: KnowledgeSuggestion
  isStaff: boolean
  onDecide: (s: KnowledgeSuggestion, decision: 'accept' | 'dismiss', edited?: string) => Promise<boolean>
}) {
  const proposedText = Array.isArray(suggestion.proposed) ? suggestion.proposed.join('\n') : suggestion.proposed
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(proposedText)
  const [busy, setBusy] = useState(false)
  const run = async (decision: 'accept' | 'dismiss', edited?: string) => {
    setBusy(true)
    await onDecide(suggestion, decision, edited)
    setBusy(false)
  }

  return (
    <li className="space-y-2 rounded-md border border-border px-3 py-3" data-testid="knowledge-suggestion">
      <p className="font-sans text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
        {suggestion.target === 'voice' ? 'Voice · change a passage' : `Rules · add to ${suggestion.fieldLabel}`}
      </p>
      <p className="font-sans text-sm text-foreground">{suggestion.reason}</p>
      {suggestion.target === 'voice' && suggestion.voicePassage && (
        <div className="space-y-1">
          <p className="font-sans text-xs font-medium text-muted-foreground">Now</p>
          <p className="whitespace-pre-wrap rounded bg-muted px-2 py-1.5 font-sans text-xs text-muted-foreground line-through decoration-muted-foreground/40">{suggestion.voicePassage}</p>
        </div>
      )}
      <div className="space-y-1">
        <p className="font-sans text-xs font-medium text-muted-foreground">{suggestion.target === 'voice' ? 'Suggested' : 'Add'}</p>
        {editing ? (
          <Textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={suggestion.target === 'voice' ? 8 : 3} aria-label="Your wording" />
        ) : (
          <p className="whitespace-pre-wrap rounded bg-emerald-50 px-2 py-1.5 font-sans text-xs text-emerald-950">{proposedText}</p>
        )}
      </div>
      <p className="font-sans text-xs text-muted-foreground">
        From {suggestion.evidenceItemTitle}: &ldquo;{suggestion.evidenceQuote}&rdquo;
      </p>
      {isStaff && (
        <div className="flex flex-wrap gap-2 pt-1">
          {editing ? (
            <>
              <Button size="sm" className="h-9 gap-1" disabled={busy || !draft.trim()} onClick={() => void run('accept', draft)} data-testid="knowledge-suggestion-accept-edited">
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                Accept my wording
              </Button>
              <Button size="sm" variant="outline" className="h-9" onClick={() => { setDraft(proposedText); setEditing(false) }}>Cancel</Button>
            </>
          ) : (
            <>
              <Button size="sm" className="h-9 gap-1" disabled={busy} onClick={() => void run('accept')} data-testid="knowledge-suggestion-accept">
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                Accept
              </Button>
              <Button size="sm" variant="outline" className="h-9 gap-1" disabled={busy} onClick={() => setEditing(true)}>
                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                Edit first
              </Button>
              <Button size="sm" variant="outline" className="h-9 gap-1" disabled={busy} onClick={() => void run('dismiss')} data-testid="knowledge-suggestion-dismiss">
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                Dismiss
              </Button>
            </>
          )}
        </div>
      )}
    </li>
  )
}
