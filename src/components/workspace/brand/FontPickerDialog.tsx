'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Chip } from '@/components/ui/chip'
import { Dialog, DialogContent, DialogFooter, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import type { FontSuggestionsView } from '@/lib/brand/font-suggestions'

type SuggestedRole = 'heading' | 'body'
type RoleView = NonNullable<FontSuggestionsView['roles'][SuggestedRole]>
type Match = RoleView['matches'][number]

const ROLES: SuggestedRole[] = ['heading', 'body']
const ROLE_LABELS: Record<SuggestedRole, string> = { heading: 'Heading', body: 'Body' }
const CLOSENESS: Record<Match['closeness'], string> = { closest: 'Closest', similar: 'Similar', loose: 'Loose match' }
const POLL_MS = 3000

/** A font the brand book names for a role (ENG-1551), offered under that role's suggestions. */
export type BookFont = { readingId: string; valueId: string; role: SuggestedRole; family: string; page: number; fileUrl: string | null; usable: boolean }

/** Where a pick for a role comes from: one of the run's matches, or the brand book's font. */
type Pick = { kind: 'match'; index: number } | { kind: 'book' }

const fromLine = (sample: RoleView['samples'][number] | undefined) => {
  if (!sample) return null
  if (sample.from.kind === 'reference') return `From your references · ${sample.from.label}`
  const date = sample.from.postedAt ? new Date(sample.from.postedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : null
  return date ? `From your post · ${date}` : 'From your post'
}

/**
 * ENG-1567 — Fonts › Change: the fonts the finder (ENG-1552) matched to the brand's own posts, one
 * at a time (Fish's pick A2, 28 Oct). For heading and body: the crop of their post on the left, one
 * big preview of their words in a suggested font on the right; ‹ › and the names step through the
 * three. Nothing is saved until "Save fonts". The full list stays one click away.
 */
export function FontPickerDialog({
  workspaceId,
  open,
  onOpenChange,
  onSaved,
  onFullList,
  bookFonts = [],
}: {
  workspaceId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  /** After a save: the tile reloads its fonts. */
  onSaved: () => void
  /** "Pick from the full list": the tile's own pickers and upload. Also where a non-staff user lands (`refused`). */
  onFullList: (refused?: boolean) => void
  bookFonts?: BookFont[]
}) {
  const [view, setView] = useState<FontSuggestionsView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [at, setAt] = useState<Record<SuggestedRole, number>>({ heading: 0, body: 0 })
  const [picks, setPicks] = useState<Partial<Record<SuggestedRole, Pick>>>({})
  const poll = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Held in a ref: the tile passes a new function each render, and `load` must not change with it.
  const fullList = useRef(onFullList)
  fullList.current = onFullList

  const load = useCallback(async () => {
    const response = await fetch(`/api/w/${workspaceId}/brand-kit/fonts/suggestions`).catch(() => null)
    if (!response) { setError('The suggestions could not be read. Check your connection and try again.'); return }
    // Only staff can run the finder: anyone else goes straight to the list they could use before.
    if (response.status === 403) { fullList.current(true); return }
    const payload = await response.json().catch(() => null)
    if (!response.ok || !payload) { setError(payload?.error ?? 'The suggestions could not be read.'); return }
    setError(null)
    setView(payload as FontSuggestionsView)
  }, [workspaceId])

  useEffect(() => {
    if (!open) return
    setPicks({})
    setAt({ heading: 0, body: 0 })
    void load()
  }, [open, load])

  useEffect(() => {
    if (!open || view?.status !== 'running') return
    poll.current = setTimeout(() => void load(), POLL_MS)
    return () => { if (poll.current) clearTimeout(poll.current) }
  }, [open, view, load])

  async function start() {
    setStarting(true)
    const response = await fetch(`/api/w/${workspaceId}/brand-kit/fonts/suggestions`, { method: 'POST' }).catch(() => null)
    setStarting(false)
    if (!response) { toast.error('Could not start finding fonts. Check your connection and try again.'); return }
    if (!response.ok && response.status !== 409) {
      toast.error((await response.json().catch(() => null))?.error ?? 'Could not start finding fonts')
      return
    }
    await load()
  }

  async function save() {
    const roles = ROLES.filter((role) => picks[role])
    if (roles.length === 0) { onOpenChange(false); return }
    setSaving(true)
    let saved = 0
    try {
      for (const role of roles) {
        const pick = picks[role]!
        const response = pick.kind === 'book'
          ? await fetch(`/api/w/${workspaceId}/brand-kit/brand-book/${bookFor(role)!.readingId}/values/${bookFor(role)!.valueId}`, {
              method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'accept' }),
            })
          : await fetch(`/api/w/${workspaceId}/brand-kit/fonts`, {
              method: 'PUT', headers: { 'content-type': 'application/json' },
              body: JSON.stringify(pickBody(role, view!.roles[role]!.matches[pick.index]!)),
            })
        if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? `The ${role} font could not be saved`)
        saved += 1
      }
      toast.success(roles.length === 2 ? 'Heading and body fonts saved' : `${ROLE_LABELS[roles[0]!]} font saved`)
      onSaved()
      onOpenChange(false)
    } catch (e) {
      toast.error(e instanceof TypeError ? 'The fonts could not be saved. Check your connection and try again.' : (e as Error).message)
      // A heading saved before the body failed is saved: the tile must show it.
      if (saved > 0) onSaved()
    } finally {
      setSaving(false)
    }
  }

  const bookFor = (role: SuggestedRole) => bookFonts.find((font) => font.role === role && font.usable)
  const step = (role: SuggestedRole, by: number) => {
    const count = view?.roles[role]?.matches.length ?? 0
    if (count > 0) setAt((now) => ({ ...now, [role]: (now[role] + by + count) % count }))
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent kind="form" className="theme-a47 max-h-[92vh] overflow-y-auto sm:max-w-[1080px]" data-testid="font-picker">
        <DialogTitle className="font-display text-2xl font-medium">Fonts from your posts</DialogTitle>

        {error ? (
          <Blank text={error} action={<Button kind="secondary" onClick={() => void load()}>Try again</Button>} />
        ) : !view ? (
          <Blank text="Loading…" spinner />
        ) : view.status === 'none' ? (
          <Blank
            text="We read your latest posts and match their type to our fonts."
            action={<Button kind="primary" disabled={starting} onClick={() => void start()}>{starting && <Loader2 className="animate-spin" aria-hidden="true" />}Find my fonts</Button>}
          />
        ) : view.status === 'running' ? (
          <Blank spinner text={view.picturesRead > 0 ? `Reading your posts · ${view.picturesRead} read` : 'Reading your posts…'} />
        ) : view.status === 'failed' ? (
          <Blank text={view.error ?? 'Finding fonts stopped.'} action={<Button kind="secondary" disabled={starting} onClick={() => void start()}>Try again</Button>} />
        ) : (
          <div className="flex flex-col gap-6">
            {ROLES.map((role, i) => (
              <div key={role} className="flex flex-col gap-6">
                {i > 0 && <span className="h-px bg-border" aria-hidden="true" />}
                <RolePicker
                  role={role}
                  suggestion={view.roles[role]}
                  at={at[role]}
                  pick={picks[role] ?? null}
                  book={bookFor(role) ?? null}
                  onStep={(by) => step(role, by)}
                  onGo={(index) => setAt((now) => ({ ...now, [role]: index }))}
                  onPick={(pick) => setPicks((now) => ({ ...now, [role]: pick }))}
                />
              </div>
            ))}
          </div>
        )}

        <DialogFooter className="items-center gap-2 border-t border-border pt-4 sm:justify-between sm:space-x-0">
          <Button kind="ghost" onClick={() => onFullList()}>Pick from the full list</Button>
          <div className="flex gap-2">
            <Button kind="secondary" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button kind="primary" disabled={saving || Object.keys(picks).length === 0} onClick={() => void save()} data-testid="font-picker-save">
              {saving && <Loader2 className="animate-spin" aria-hidden="true" />}Save fonts
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function pickBody(role: SuggestedRole, match: Match) {
  return { role, ...(match.kind === 'catalog' ? { systemFontId: match.fontId } : { uploadedFontId: match.fontId }), fromSuggestion: true }
}

function Blank({ text, action, spinner = false }: { text: string; action?: React.ReactNode; spinner?: boolean }) {
  return (
    <div className="flex min-h-48 flex-col items-center justify-center gap-4 rounded-card bg-muted/50 p-6 text-center" role={spinner ? 'status' : undefined}>
      <p className="flex items-center gap-2 font-sans text-sm text-muted-foreground">{spinner && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}{text}</p>
      {action}
    </div>
  )
}

function RolePicker({
  role, suggestion, at, pick, book, onStep, onGo, onPick,
}: {
  role: SuggestedRole
  suggestion: RoleView | null
  at: number
  pick: Pick | null
  book: BookFont | null
  onStep: (by: number) => void
  onGo: (index: number) => void
  onPick: (pick: Pick) => void
}) {
  const label = ROLE_LABELS[role]
  const matches = suggestion?.matches ?? []
  const sample = suggestion?.samples[0]
  const match = matches[at]
  const next = matches.length > 1 ? matches[(at + 1) % matches.length] : null
  const picked = pick?.kind === 'match' && pick.index === at
  const current = suggestion?.current?.family

  return (
    <section className="flex flex-col gap-3" aria-label={`${label} font`} data-testid={`font-picker-${role}`}>
      <h3 className="font-sans text-base font-semibold text-foreground">
        {label}
        {current && <span className="ml-2 font-normal text-muted-foreground">now {current}</span>}
      </h3>
      {!suggestion || matches.length === 0 ? (
        <p className="rounded-card bg-muted/50 px-4 py-3 font-sans text-sm text-muted-foreground">
          We couldn&apos;t read {role === 'heading' ? 'a heading' : 'body text'} in your posts.
        </p>
      ) : (
        <div className="grid gap-6 md:grid-cols-[260px_minmax(0,1fr)] md:items-start">
          <figure className="flex flex-col gap-2">
            {sample && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={sample.imageUrl} alt={`"${sample.text}" in your post`} className="w-full rounded-control border border-border bg-card object-contain" />
            )}
            <figcaption className="font-sans text-xs text-muted-foreground">{fromLine(sample)}</figcaption>
          </figure>

          <div className="flex min-w-0 flex-col gap-3">
            <div className="relative grid grid-cols-[minmax(0,1fr)_72px] gap-3">
              <div className={cn('flex flex-col gap-3 rounded-card bg-card p-3.5', picked ? 'border-2 border-primary' : 'border border-border')} aria-live="polite">
                <div className="flex min-h-24 items-center overflow-hidden rounded-control bg-muted/60 px-4 py-3">
                  {match?.previewUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={match.previewUrl} alt={`Your words in ${match.family}`} className="max-h-24 w-full object-contain object-left mix-blend-multiply" />
                  ) : (
                    <span className="font-sans text-sm text-muted-foreground">No preview for {match?.family}</span>
                  )}
                </div>
                <div className="flex items-center gap-3 px-1.5">
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <b className="truncate font-sans text-base font-semibold text-foreground">{match?.family}</b>
                    <span className={cn('font-sans text-sm font-semibold', match?.closeness === 'closest' ? 'text-success' : 'text-muted-foreground')}>
                      {match && CLOSENESS[match.closeness]} · {at + 1} of {matches.length}
                    </span>
                  </span>
                  {picked
                    ? <span className="rounded-pill bg-success/10 px-3 py-1 font-sans text-sm font-semibold text-success" data-testid="font-picked">Picked</span>
                    : <Button kind="primary" className="h-9" onClick={() => onPick({ kind: 'match', index: at })}>Use this font</Button>}
                </div>
              </div>
              <div className="overflow-hidden rounded-card border border-border bg-card py-3.5 pl-3.5 opacity-60" aria-hidden="true">
                {next?.previewUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={next.previewUrl} alt="" className="h-16 max-w-none object-cover object-left mix-blend-multiply" />
                )}
              </div>
              {matches.length > 1 && (
                <>
                  <Button kind="icon-light" className="absolute -left-[18px] top-1/2 size-10 -translate-y-1/2 border border-input shadow-overlay" aria-label="Previous font" onClick={() => onStep(-1)}><ChevronLeft /></Button>
                  <Button kind="icon-light" className="absolute right-[54px] top-1/2 size-10 -translate-y-1/2 border border-input shadow-overlay" aria-label="Next font" onClick={() => onStep(1)}><ChevronRight /></Button>
                </>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label={`${label} suggestions`}>
              {matches.map((m, i) => {
                const chosen = pick?.kind === 'match' && pick.index === i
                return (
                  <Chip key={m.fontId} kind="option" selected={i === at} aria-pressed={i === at} className="h-8 px-3 text-xs" onClick={() => onGo(i)}>
                    {m.family}{chosen && <span className="ml-1 text-success" data-testid={`font-picked-chip-${i}`}>· Picked</span>}
                  </Chip>
                )
              })}
            </div>
          </div>
        </div>
      )}
      {book && (
        <div className="flex flex-wrap items-center gap-3 rounded-card bg-muted/60 px-3 py-2.5 font-sans text-sm" data-testid={`font-picker-${role}-book`}>
          <span className="flex-1">
            Your brand book asks for <b className="font-semibold">{book.family}</b>{' '}
            <PageChip page={book.page} fileUrl={book.fileUrl} />
          </span>
          {pick?.kind === 'book'
            ? <span className="rounded-pill bg-success/10 px-3 py-1 font-semibold text-success">Picked</span>
            : <Button kind="secondary" className="h-9" onClick={() => onPick({ kind: 'book' })}>Use {book.family}</Button>}
        </div>
      )}
    </section>
  )
}

/** A brand book page number; opens the PDF at that page when the file can be read. */
export function PageChip({ page, fileUrl, className }: { page: number; fileUrl: string | null; className?: string }) {
  const look = cn('inline-flex h-6 items-center rounded-pill border border-input bg-card px-2 font-sans text-xs font-semibold text-foreground', className)
  return fileUrl
    ? <a href={`${fileUrl}#page=${page}`} target="_blank" rel="noreferrer" className={cn(look, 'hover:border-primary hover:text-primary')} aria-label={`Open page ${page} of the brand book`}>p. {page}</a>
    : <span className={look}>p. {page}</span>
}
