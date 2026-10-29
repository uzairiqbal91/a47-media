'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { BookOpen, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { PlainButton } from '@/components/ui/plain-button'
import { cn } from '@/lib/utils'
import { uploadShelfFile } from '@/lib/knowledge/upload-shelf-file'
import type { BrandBookValue, BrandBookView } from '@/lib/brand/brand-book'
import type { BrandColorRole } from '@/lib/brand/brand-color-overrides'
import { BrandTile, TileAction } from './BrandTile'
import { PageChip, type BookFont } from './FontPickerDialog'

const POLL_MS = 3000
const SLOTS: BrandColorRole[] = ['primary', 'secondary', 'accent', 'background', 'text']
const SLOT_LABELS: Record<BrandColorRole, string> = { primary: 'Primary', secondary: 'Secondary', accent: 'Accent', background: 'Background', text: 'Text' }

type Decision = { action: 'accept' | 'ignore'; colourRole?: BrandColorRole }
type ShelfPdf = { id: string; title: string }

export type BrandBook = {
  /** Null while loading, and for anyone the brand book routes refuse (they are staff only). */
  view: BrandBookView | null
  busy: boolean
  start: (knowledgeItemId: string) => Promise<void>
  upload: (file: File) => Promise<void>
  /** Decides values one after another (a reading saves over the version it read), then reloads. */
  decide: (decisions: Array<{ valueId: string } & Decision>) => Promise<boolean>
  /** Reads the reading again, e.g. after the font picker accepted the book's font itself. */
  reload: () => Promise<void>
}

const isOpen = (value: BrandBookValue) => value.decision.state === 'open'

/**
 * ENG-1566 — the brand book reading (ENG-1551's routes) for the Identity screen. Fish's pick C
 * (29 Oct): no review screen; what the book says shows as a suggestion on the tile it changes.
 */
export function useBrandBook(workspaceId: string, enabled: boolean): BrandBook {
  const [view, setView] = useState<BrandBookView | null>(null)
  const [busy, setBusy] = useState(false)
  // Bumped when a read fails on the network: the poll below tries again instead of stopping.
  const [misses, setMisses] = useState(0)
  const poll = useRef<ReturnType<typeof setTimeout> | null>(null)

  const load = useCallback(async () => {
    const response = await fetch(`/api/w/${workspaceId}/brand-kit/brand-book`).catch(() => null)
    // A dropped connection keeps what is on screen; only the route's own answer hides it (staff only).
    if (!response || response.status >= 500) { setMisses((n) => n + 1); return }
    if (!response.ok) { setView(null); return }
    const payload = await response.json().catch(() => null) as BrandBookView | null
    // Anything that is not a reading (no `values` list) shows nothing rather than breaking the tiles.
    setView(payload && Array.isArray(payload.values) ? payload : null)
  }, [workspaceId])

  useEffect(() => { if (enabled) void load() }, [enabled, load])
  useEffect(() => {
    if (view?.status !== 'running') return
    poll.current = setTimeout(() => void load(), POLL_MS)
    return () => { if (poll.current) clearTimeout(poll.current) }
  }, [view, misses, load])

  const start = useCallback(async (knowledgeItemId: string) => {
    setBusy(true)
    try {
      const response = await fetch(`/api/w/${workspaceId}/brand-kit/brand-book`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ knowledgeItemId }),
      })
      if (!response.ok && response.status !== 409) toast.error((await response.json().catch(() => null))?.error ?? 'Could not start reading the brand book')
      await load()
    } catch {
      toast.error('Could not start reading the brand book. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }, [workspaceId, load])

  const upload = useCallback(async (file: File) => {
    setBusy(true)
    try {
      const added = await uploadShelfFile(workspaceId, file)
      if (!added.ok) { toast.error(added.error); return }
      await start(added.item.id)
    } catch {
      toast.error('The brand book could not be uploaded. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }, [workspaceId, start])

  const decide = useCallback(async (decisions: Array<{ valueId: string } & Decision>) => {
    if (!view?.readingId) return false
    setBusy(true)
    let ok = true
    try {
      for (const { valueId, ...body } of decisions) {
        const response = await fetch(`/api/w/${workspaceId}/brand-kit/brand-book/${view.readingId}/values/${valueId}`, {
          method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
        })
        if (!response.ok) {
          toast.error((await response.json().catch(() => null))?.error ?? 'That could not be saved')
          ok = false
          break
        }
      }
    } catch {
      toast.error('That could not be saved. Check your connection and try again.')
      ok = false
    } finally {
      // What did save shows either way.
      await load().catch(() => {})
      setBusy(false)
    }
    return ok
  }, [workspaceId, view?.readingId, load])

  return { view, busy, start, upload, decide, reload: load }
}

/** The brand book's heading and body fonts, for the font picker. */
export function bookFontsOf(view: BrandBookView | null): BookFont[] {
  if (!view?.readingId) return []
  return view.values.flatMap((value) => value.kind === 'font' && value.font && value.font.role !== 'other' && isOpen(value)
    ? [{ readingId: view.readingId!, valueId: value.id, role: value.font.role, family: value.font.family, page: value.page, fileUrl: view.document?.fileUrl ?? null, usable: value.font.match !== null }]
    : [])
}

/** Hexes the book names, upper case, so the tile can mark today's colours that are not in it. */
export function bookHexesOf(view: BrandBookView | null): Set<string> {
  return new Set((view?.values ?? []).flatMap((value) => value.colour?.hex ? [value.colour.hex.toUpperCase()] : []))
}

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}

/** A grey, or what the book calls neutral: only these go to background and text (a navy is a brand colour). */
const neutral = (value: BrandBookValue) => {
  if (value.colour!.role === 'neutral') return true
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(value.colour!.hex!.slice(i, i + 2), 16))
  return Math.max(r!, g!, b!) - Math.min(r!, g!, b!) <= 24
}

/**
 * The book's colours placed in the brand's five colour slots. The book usually names more than five,
 * and its roles are primary / secondary / accent / neutral, so: the lightest near-white grey is the
 * background, the darkest near-black grey the text, then primary, secondary and accent from the
 * book's own roles in its order. The rest are "also in the book".
 */
export function slotColours(values: BrandBookValue[]): Partial<Record<BrandColorRole, string>> {
  const colours = values.filter((value) => value.kind === 'colour' && value.colour?.hex)
  const slots: Partial<Record<BrandColorRole, string>> = {}
  const free = new Set(colours.map((value) => value.id))
  const take = (role: BrandColorRole, value: BrandBookValue | undefined) => { if (value) { slots[role] = value.id; free.delete(value.id) } }
  const byLight = [...colours].sort((a, b) => luminance(b.colour!.hex!) - luminance(a.colour!.hex!))
  take('background', byLight.find((value) => neutral(value) && luminance(value.colour!.hex!) > 0.85))
  take('text', [...byLight].reverse().find((value) => free.has(value.id) && neutral(value) && luminance(value.colour!.hex!) < 0.05))
  const ofRole = (role: string) => colours.filter((value) => free.has(value.id) && value.colour!.role === role)
  take('primary', ofRole('primary')[0] ?? ofRole('secondary')[0])
  take('secondary', ofRole('primary')[0] ?? ofRole('secondary')[0])
  take('accent', ofRole('accent')[0] ?? ofRole('secondary')[0] ?? ofRole('primary')[0])
  return slots
}

const pagesOf = (values: BrandBookValue[]) => [...new Set(values.map((value) => value.page))].sort((a, b) => a - b)

/** The dashed box a suggestion sits in (board C). */
function Suggestion({ head, actions, children, testId }: { head: React.ReactNode; actions: React.ReactNode; children: React.ReactNode; testId: string }) {
  return (
    <div className="flex flex-col gap-3 rounded-card border-[1.5px] border-dashed border-primary bg-primary/5 px-3.5 py-3" data-testid={testId}>
      <div className="flex flex-wrap items-center gap-2 font-sans text-sm font-semibold text-foreground">
        {head}
        <span className="flex-1" />
        <div className="flex items-center gap-1.5">{actions}</div>
      </div>
      {children}
    </div>
  )
}

function FromBook({ values, fileUrl }: { values: BrandBookValue[]; fileUrl: string | null }) {
  return <>From the brand book {pagesOf(values).map((page) => <PageChip key={page} page={page} fileUrl={fileUrl} />)}</>
}

const small = 'h-8 px-3 text-xs'

function SuggestedBadge() {
  return <span className="rounded-pill bg-muted px-2 py-0.5 font-sans text-xs font-semibold text-muted-foreground">Suggested</span>
}

/** The Brand book row above Logo and Fonts: upload, reading, read. */
export function BrandBookRow({ workspaceId, book }: { workspaceId: string; book: BrandBook }) {
  const { view, busy } = book
  const [shelf, setShelf] = useState<ShelfPdf[]>([])
  const input = useRef<HTMLInputElement>(null)
  const empty = view?.status === 'none'

  useEffect(() => {
    if (!empty) return
    void fetch(`/api/w/${workspaceId}/knowledge`).then(async (response) => {
      if (!response.ok) return
      const payload = await response.json() as { items?: Array<{ id: string; title: string; fileKind: string | null }> }
      setShelf((payload.items ?? []).filter((item) => item.fileKind === 'pdf').map(({ id, title }) => ({ id, title })))
    })
  }, [empty, workspaceId])

  if (!view) return null
  const file = (
    <input ref={input} type="file" accept="application/pdf,.pdf" hidden onChange={(event) => {
      const picked = event.target.files?.[0]
      if (picked) void book.upload(picked)
      event.target.value = ''
    }} />
  )
  const name = view.document && (
    <span className="flex min-w-0 items-center gap-2 font-sans text-sm">
      <BookOpen className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <b className="truncate font-semibold">{view.document.title}</b>
    </span>
  )

  if (view.status === 'none') {
    return (
      <BrandTile title="Brand book" className="border-dashed lg:col-span-2" testId="brand-book-row">
        <div className="flex flex-wrap items-center gap-3">
          <p className="flex-1 font-sans text-sm text-muted-foreground">Their guidelines PDF. Colours, fonts and logo rules, each with its page.</p>
          {shelf.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button kind="ghost" disabled={busy}>Read one on the shelf</Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="theme-creator theme-a47">
                {shelf.map((pdf) => <DropdownMenuItem key={pdf.id} onSelect={() => void book.start(pdf.id)}>{pdf.title}</DropdownMenuItem>)}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <Button kind="primary" disabled={busy} onClick={() => input.current?.click()}>
            {busy && <Loader2 className="animate-spin" aria-hidden="true" />}Upload PDF
          </Button>
        </div>
        {file}
      </BrandTile>
    )
  }

  if (view.status === 'running') {
    return (
      <BrandTile title="Brand book" className="lg:col-span-2" testId="brand-book-row">
        <div className="flex flex-wrap items-center gap-3" role="status">
          {name}
          <span className="flex-1" />
          <span className="flex items-center gap-1.5 font-sans text-sm font-medium"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Reading{view.document?.pageCount ? ` ${view.document.pageCount} pages` : ''}…</span>
        </div>
        <span className="block h-1.5 overflow-hidden rounded-pill bg-muted" aria-hidden="true"><span className="block h-full w-1/3 animate-pulse rounded-pill bg-foreground motion-reduce:animate-none" /></span>
      </BrandTile>
    )
  }

  const values = view.values.filter((value) => value.kind !== 'tone')
  const toCheck = values.filter(isOpen).length
  const accepted = values.filter((value) => value.decision.state === 'accepted' || value.decision.state === 'edited').length
  const read = view.updatedAt ? new Date(view.updatedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : null
  return (
    <BrandTile
      title="Brand book"
      className="lg:col-span-2"
      testId="brand-book-row"
      action={<TileAction disabled={busy} onClick={() => input.current?.click()}>Replace</TileAction>}
    >
      <div className="flex flex-wrap items-center gap-2.5">
        {name}
        {view.status === 'ready' && read && <span className="font-sans text-sm text-muted-foreground">· read {read}</span>}
        <span className="flex-1" />
        {view.status === 'failed' ? (
          <>
            <span className="font-sans text-sm text-destructive">{view.error ?? 'Reading stopped.'}</span>
            {view.document?.knowledgeItemId && <Button kind="secondary" className={small} disabled={busy} onClick={() => void book.start(view.document!.knowledgeItemId!)}>Try again</Button>}
          </>
        ) : values.length === 0 ? (
          <span className="font-sans text-sm text-muted-foreground">No colours, fonts or logo rules in it</span>
        ) : toCheck > 0 ? (
          <span className="rounded-pill bg-primary/10 px-2.5 py-1 font-sans text-xs font-semibold text-primary" data-testid="brand-book-to-check">{toCheck} to check</span>
        ) : (
          <span className="rounded-pill bg-success/10 px-2.5 py-1 font-sans text-xs font-semibold text-success">{accepted} accepted</span>
        )}
      </div>
      {file}
    </BrandTile>
  )
}

function Swatch({ hex, label, sub, flag }: { hex: string; label?: string; sub: string; flag?: boolean }) {
  return (
    <span className="flex w-20 flex-col gap-1">
      <span className={cn('h-11 rounded-md border border-border', flag && 'ring-2 ring-primary ring-offset-2')} style={{ backgroundColor: hex }} aria-hidden="true" />
      {label && <span className="truncate font-sans text-xs font-semibold text-foreground">{label}</span>}
      <span className="truncate font-mono type-micro uppercase text-muted-foreground">{sub}</span>
    </span>
  )
}

/** Colours tile: the book's colours placed in the five slots, the rest one tap from a slot. */
export function ColoursSuggestion({ book }: { book: BrandBook }) {
  const values = useMemo(() => (book.view?.values ?? []).filter((value) => value.kind === 'colour' && value.colour?.hex && isOpen(value)), [book.view])
  const proposed = useMemo(() => slotColours(values), [values])
  // The person's "Use as" choices last until another book is read, not until the next reload. Keyed
  // on the reading once it has colours: a reading still running has the same id and none yet.
  const readingKey = values.length > 0 ? book.view?.readingId ?? null : null
  const [chosen, setChosen] = useState({ readingKey, slots: proposed })
  if (chosen.readingKey !== readingKey) setChosen({ readingKey, slots: proposed })
  const setSlots = (update: (now: typeof proposed) => typeof proposed) => setChosen((now) => ({ ...now, slots: update(now.slots) }))
  if (values.length === 0) return null

  const byId = new Map(values.map((value) => [value.id, value]))
  // A colour decided since (another tile, the picker) leaves its slot.
  const slots = Object.fromEntries(Object.entries(chosen.slots).filter(([, id]) => id && byId.has(id))) as typeof proposed
  const used = new Set(Object.values(slots))
  const also = values.filter((value) => !used.has(value.id))
  const filled = SLOTS.filter((role) => slots[role])
  const fileUrl = book.view?.document?.fileUrl ?? null

  const use = () => book.decide([
    ...filled.map((role) => ({ valueId: slots[role]!, action: 'accept' as const, colourRole: role })),
    // What is not placed is not used: ignored, so the box closes.
    ...also.map((value) => ({ valueId: value.id, action: 'ignore' as const })),
  ])
  const ignore = () => book.decide(values.map((value) => ({ valueId: value.id, action: 'ignore' as const })))

  return (
    <Suggestion
      testId="colours-suggestion"
      head={<FromBook values={values} fileUrl={fileUrl} />}
      actions={<>
        <Button kind="ghost" className={small} disabled={book.busy} onClick={() => void ignore()}>Ignore</Button>
        <Button kind="primary" className={small} disabled={book.busy || filled.length === 0} onClick={() => void use()}>Use these {filled.length}</Button>
      </>}
    >
      <div className="flex flex-wrap gap-3">
        {SLOTS.map((role) => {
          const value = slots[role] ? byId.get(slots[role]!) : undefined
          return value
            ? <Swatch key={role} hex={value.colour!.hex!} label={SLOT_LABELS[role]} sub={value.colour!.name || value.colour!.hex!} />
            : <span key={role} className="flex w-20 flex-col gap-1"><span className="h-11 rounded-md border border-dashed border-input" aria-hidden="true" /><span className="font-sans text-xs font-semibold text-muted-foreground">{SLOT_LABELS[role]}</span></span>
        })}
      </div>
      {also.length > 0 && (
        <div className="flex flex-col gap-2">
          <span className="font-sans text-xs font-semibold text-muted-foreground">Also in the book</span>
          <div className="flex flex-wrap gap-3">
            {also.map((value) => (
              <DropdownMenu key={value.id}>
                <DropdownMenuTrigger asChild>
                  <PlainButton className="rounded-md text-left" aria-label={`Use ${value.colour!.name || value.colour!.hex} as…`}>
                    <Swatch hex={value.colour!.hex!} sub={value.colour!.name || value.colour!.hex!} />
                  </PlainButton>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="theme-creator theme-a47">
                  <DropdownMenuLabel>Use as</DropdownMenuLabel>
                  {SLOTS.map((role) => <DropdownMenuItem key={role} onSelect={() => setSlots((now) => ({ ...now, [role]: value.id }))}>{SLOT_LABELS[role]}</DropdownMenuItem>)}
                </DropdownMenuContent>
              </DropdownMenu>
            ))}
          </div>
        </div>
      )}
      {values.some((value) => value.reliability === 'suggested') && (
        <p className="flex items-center gap-2 font-sans text-xs text-muted-foreground"><SuggestedBadge />Some colours were read from a swatch, not a printed code.</p>
      )}
    </Suggestion>
  )
}

/** Colours tile: the book's colours applied to the brand, by slot. */
export function AppliedBookColours({ book }: { book: BrandBook }) {
  const applied = (book.view?.values ?? []).filter((value) => value.colour?.appliedAs && value.colour.hex)
  if (applied.length === 0) return null
  const fileUrl = book.view?.document?.fileUrl ?? null
  return (
    <div className="flex flex-col gap-2" data-testid="colours-from-book">
      <span className="flex items-center gap-2 font-sans text-xs font-semibold text-muted-foreground"><FromBook values={applied} fileUrl={fileUrl} /></span>
      <div className="flex flex-wrap gap-3">
        {SLOTS.flatMap((role) => applied.filter((value) => value.colour!.appliedAs === role).map((value) => (
          <Swatch key={value.id} hex={value.colour!.hex!} label={SLOT_LABELS[role]} sub={value.colour!.name || value.colour!.hex!} />
        )))}
      </div>
    </div>
  )
}

/** Fonts tile: the book's heading and body fonts. */
export function FontsSuggestion({ book, onApplied }: { book: BrandBook; onApplied: () => void }) {
  const values = (book.view?.values ?? []).filter((value) => value.kind === 'font' && value.font && value.font.role !== 'other' && isOpen(value))
  if (values.length === 0) return null
  const usable = values.filter((value) => value.font!.match)
  const fileUrl = book.view?.document?.fileUrl ?? null
  return (
    <Suggestion
      testId="fonts-suggestion"
      head={<FromBook values={values} fileUrl={fileUrl} />}
      actions={<>
        <Button kind="ghost" className={small} disabled={book.busy} onClick={() => void book.decide(values.map((value) => ({ valueId: value.id, action: 'ignore' as const })))}>Ignore</Button>
        <Button kind="primary" className={small} disabled={book.busy || usable.length === 0} onClick={() => void book.decide(usable.map((value) => ({ valueId: value.id, action: 'accept' as const }))).then((ok) => ok && onApplied())}>Use</Button>
      </>}
    >
      <dl className="space-y-1.5">
        {values.map((value) => (
          <div key={value.id} className="flex items-baseline gap-3 font-sans text-sm">
            <dt className="w-20 shrink-0 text-xs capitalize text-muted-foreground">{value.font!.role}</dt>
            <dd className="min-w-0 truncate font-medium text-foreground">
              {value.font!.family}
              {!value.font!.match && <span className="ml-2 font-normal text-muted-foreground">Not in our fonts: upload it under Change</span>}
            </dd>
          </div>
        ))}
      </dl>
    </Suggestion>
  )
}

const LOGO_KINDS = new Set(['logo_clear_space', 'logo_minimum_size', 'logo_dont'])
const logoLabel = (value: BrandBookValue) => value.kind === 'logo_clear_space' ? 'Clear space' : value.kind === 'logo_minimum_size' ? 'Minimum size' : "Don't"

/** Logo tile: the book's logo rules, each accepted or ignored; the accepted ones stay listed. */
export function LogoRules({ book }: { book: BrandBook }) {
  const rules = (book.view?.values ?? []).filter((value) => LOGO_KINDS.has(value.kind) && value.text)
  const open = rules.filter(isOpen)
  const kept = rules.filter((value) => value.decision.state === 'accepted' || value.decision.state === 'edited')
  const fileUrl = book.view?.document?.fileUrl ?? null
  if (open.length === 0 && kept.length === 0) return null
  return (
    <>
      {kept.length > 0 && (
        <ul className="space-y-1.5" data-testid="logo-rules">
          {kept.map((value) => (
            <li key={value.id} className="flex items-start gap-2 font-sans text-sm">
              <span className="w-24 shrink-0 text-xs text-muted-foreground">{logoLabel(value)}</span>
              <span className="min-w-0 flex-1 text-foreground">{value.text}</span>
              <PageChip page={value.page} fileUrl={fileUrl} />
            </li>
          ))}
        </ul>
      )}
      {open.length > 0 && (
        <Suggestion testId="logo-suggestion" head={<FromBook values={open} fileUrl={fileUrl} />} actions={null}>
          <ul className="space-y-2.5">
            {open.map((value) => (
              <li key={value.id} className="flex flex-wrap items-center gap-2 font-sans text-sm">
                <span className="min-w-0 flex-1"><b className="font-semibold">{logoLabel(value)}:</b> {value.text}</span>
                {value.reliability === 'suggested' && <SuggestedBadge />}
                <Button kind="ghost" className={small} disabled={book.busy} onClick={() => void book.decide([{ valueId: value.id, action: 'ignore' }])}>Ignore</Button>
                <Button kind="secondary" className={small} disabled={book.busy} onClick={() => void book.decide([{ valueId: value.id, action: 'accept' }])}>Accept</Button>
              </li>
            ))}
          </ul>
        </Suggestion>
      )}
    </>
  )
}
