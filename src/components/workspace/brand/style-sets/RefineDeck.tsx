'use client'

import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { AlertTriangle, Check, ChevronsLeftRight, Loader2, Sparkles, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { StyleNoteZone, StyleRefineNote, StyleRound, StyleRoundSlide, StyleRoundVariation, StyleRoundVersion, StyleSlidePart } from '@/lib/brand/style-set-generator'
import {
  STYLE_NOTE_MAX_CHARS,
  STYLE_NOTE_ZONE_LABEL,
  STYLE_NOTE_ZONES,
  STYLE_NOTES_PER_VERSION,
  STYLE_REFINES_PER_SET,
  nextVersionNumber,
  paintingVersion,
  refineHoldLabel,
  refinesMade,
  slideLogoWarning,
  slideReadabilityWarning,
  slideWordWarning,
  styleRoundEtaLabel,
} from '@/lib/brand/style-set-generator'

/** A note on its way to the engine. `every` sends one note per slide (the logo, say), counted as such. */
export interface DraftNote {
  /** 0-based here, 1-based on the wire. */
  slide: number
  x: number
  y: number
  zone: StyleNoteZone
  /** The part's own name when the slide has parts ("Big number"), else the zone's. */
  label: string
  every: boolean
  text: string
}

export interface RefineActions {
  refine: (variation: StyleRoundVariation, input: { fromVersion: number; notes: StyleRefineNote[] }) => Promise<StyleRound>
  restore: (variation: StyleRoundVariation, version: number) => Promise<StyleRound>
  readVersion: (variation: StyleRoundVariation, version: number) => Promise<StyleRoundVariation>
}

interface Editing {
  /** Null for a note being added now. */
  index: number | null
  slide: number
  x: number
  y: number
  /** Null until the part is picked, on a slide without parts. */
  zone: StyleNoteZone | null
  label: string
  /** Where the bubble hangs: under this box (a part, or the dropped point). */
  box: StyleSlidePart['box']
  every: boolean
  text: string
}

const FAILED_LINE = 'The notes could not be turned into changes. Nothing was charged; try again.'
const ROUND_BUSY = 'Wait for the round to finish painting, then pin your notes.'
const VERSION_BUSY = 'Wait for the new version to finish painting.'
const CAPPED = `This set already has ${STYLE_REFINES_PER_SET} versions from notes. Start a new round for more.`

const pct = (value: number) => `${Math.round(value * 1000) / 10}%`
const where = (note: Pick<DraftNote, 'every' | 'slide' | 'label'>) => `${note.every ? 'Every slide' : `Slide ${note.slide + 1}`} · ${note.label}`
/** How many notes a draft sends: an "every slide" note is one per slide. */
const wireCount = (notes: DraftNote[], slides: number) => notes.reduce((sum, note) => sum + (note.every ? slides : 1), 0)

function toWire(notes: DraftNote[], slides: number): StyleRefineNote[] {
  return notes.flatMap((note) => {
    const on = note.every ? Array.from({ length: slides }, (_, index) => index) : [note.slide]
    return on.map((slide) => ({ slide: slide + 1, zone: note.zone, point: { x: note.x, y: note.y }, text: note.text.trim() }))
  })
}

/** The engine's notes back as drafts: the same words on the same part of every slide read as one "every slide" note. */
function fromWire(notes: StyleRefineNote[], slides: number): DraftNote[] {
  const out: DraftNote[] = []
  for (const note of notes) {
    const same = notes.filter((other) => other.zone === note.zone && other.text === note.text)
    const every = slides > 1 && same.length === slides
    if (every && out.some((done) => done.every && done.zone === note.zone && done.text === note.text)) continue
    out.push({ slide: note.slide - 1, x: note.point?.x ?? 0.5, y: note.point?.y ?? 0.5, zone: note.zone, label: STYLE_NOTE_ZONE_LABEL[note.zone], every, text: note.text })
  }
  return out
}

/**
 * ENG-1562 — refine on the open set in Customise: Fish's round 2 pick D, "Point at it" (28 Oct, the
 * style sets canvas). One big slide with the others in a strip above it. Hovering shows the slide's
 * parts; clicking one opens a note on it (a logo note can go on every slide), clicking anywhere else
 * leaves a note on the background. A slide without parts (the engine doesn't send them yet) takes a
 * click anywhere and the bubble asks which part. The notes list sits on the right with "Make V2".
 * A new version opens in Compare: drag across the slide to see before and after. Versions are a list
 * with "Use V1"; Select Style saves the version in use. Refusals and failures are the engine's own lines.
 *
 * Drafts live in the parent, keyed by set and version, so switching sets keeps the notes.
 */
export function RefineDeck({
  round,
  variation,
  actions,
  drafts,
  setDraft,
}: {
  round: StyleRound
  /** The set as the round shows it: its version in use. */
  variation: StyleRoundVariation
  actions: RefineActions
  drafts: Record<string, DraftNote[]>
  setDraft: (key: string, notes: DraftNote[]) => void
}) {
  const versions = variation.versions ?? []
  const current = variation.currentVersion ?? variation.version
  const [view, setView] = useState<number | null>(null)
  const viewN = view ?? current
  const viewed: StyleRoundVersion | null = versions.find((item) => item.version === viewN) ?? null
  const [slide, setSlide] = useState(0)
  const [mode, setMode] = useState<'notes' | 'compare'>('notes')
  const [split, setSplit] = useState(50)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState<'make' | 'restore' | null>(null)
  const [cache, setCache] = useState<Record<number, StyleRoundVariation>>({})
  // The version each new one was made from, so "Try again" on a failed one starts from the same place.
  const madeFrom = useRef<Record<number, number>>({})
  // The version just asked for: when it lands, it opens in Compare.
  const waiting = useRef<number | null>(null)

  const painting = paintingVersion(versions)
  const roundBusy = round.status === 'running'
  const capped = refinesMade(versions) >= STYLE_REFINES_PER_SET
  const status = viewed?.status ?? variation.status
  const isPainting = status === 'queued' || status === 'painting'
  const isFailed = status === 'failed'
  const slideCount = variation.slides.length
  const previousReady = versions.filter((item) => item.status === 'ready' && item.version < viewN).reduce((max, item) => Math.max(max, item.version), 0)
  // Before is the version the notes were pinned on (V1 when V2 was in use and V1 was opened), else the newest painted one below.
  const madeOn = viewed?.fromVersion ?? madeFrom.current[viewN] ?? null
  const before = madeOn !== null && versions.some((item) => item.version === madeOn && item.status === 'ready') ? madeOn : previousReady
  const canCompare = status === 'ready' && before > 0
  const comparing = canCompare && mode === 'compare'
  const canPin = !isPainting && !comparing && !roundBusy && !(capped && !isFailed)

  // Other versions' slides come from the round read with `?letter=&version=`; read again on every poll.
  const want = [viewN !== variation.version ? viewN : null, comparing && before !== variation.version ? before : null].filter((n): n is number => n !== null)
  const wantKey = want.join(',')
  useEffect(() => {
    if (!wantKey) return
    let live = true
    for (const version of wantKey.split(',').map(Number)) {
      actions.readVersion(variation, version)
        .then((next) => { if (live) setCache((prev) => ({ ...prev, [version]: next })) })
        .catch(() => undefined)
    }
    return () => { live = false }
  }, [wantKey, round, variation, actions])
  const slidesOf = (version: number): StyleRoundSlide[] | null =>
    version === variation.version ? variation.slides : cache[version]?.version === version ? cache[version].slides : null

  // A version asked for here opens in Compare as soon as it lands in use.
  useEffect(() => {
    const target = waiting.current
    if (target === null) return
    const landed = versions.find((item) => item.version === target)
    if (landed?.status === 'ready') {
      waiting.current = null
      setView(null)
      setMode('compare')
      setSplit(50)
    } else if (landed?.status === 'failed') {
      waiting.current = null
    }
  }, [versions])

  const draftKey = `${variation.letter}:${isFailed ? 'retry-' : ''}${viewN}`
  const draft = drafts[draftKey] ?? (isFailed && viewed ? fromWire(viewed.notes, slideCount) : [])
  const fromVersion = isFailed ? (madeOn ?? current) : viewN
  const left = STYLE_REFINES_PER_SET - refinesMade(versions)
  const shownSlides = slidesOf(viewN)
  const fallbackSlides = variation.slides
  const big = shownSlides?.[slide] ?? null
  // Painting or failed, a slide without its own file shows the version in use rather than "Loading" for good.
  const bigUrl = big?.url ?? (isPainting || isFailed ? fallbackSlides[slide]?.url ?? null : null)
  const beforeUrl = slidesOf(before)?.[slide]?.url ?? null
  const parts = (shownSlides ?? fallbackSlides)[slide]?.parts ?? []
  const ticks = status === 'ready' && viewed ? fromWire(viewed.notes, slideCount) : []

  function go(version: number) {
    setView(version === current ? null : version)
    setMode(version > 1 && versions.some((item) => item.status === 'ready' && item.version < version) ? 'compare' : 'notes')
    setEditing(null)
    setMessage(null)
  }

  function refused(): boolean {
    if (roundBusy) { setMessage(painting ? VERSION_BUSY : ROUND_BUSY); return true }
    if (capped && !isFailed) { setMessage(CAPPED); return true }
    if (wireCount(draft, slideCount) >= STYLE_NOTES_PER_VERSION) {
      setMessage(`${STYLE_NOTES_PER_VERSION} notes is the most for one version. Make this version, then add more.`)
      return true
    }
    return false
  }

  function openPart(part: StyleSlidePart) {
    if (refused()) return
    setMessage(null)
    const index = draft.findIndex((note) => note.label === part.label && (note.every || note.slide === slide))
    const note = index >= 0 ? draft[index] : null
    setEditing({
      index: index >= 0 ? index : null,
      slide,
      x: part.box.x + part.box.width / 2,
      y: part.box.y + part.box.height / 2,
      zone: part.zone,
      label: part.label,
      box: part.box,
      every: note?.every ?? false,
      text: note?.text ?? '',
    })
  }

  function openPoint(event: MouseEvent<HTMLButtonElement>) {
    if (refused()) return
    const rect = event.currentTarget.getBoundingClientRect()
    // A keyboard press has no pointer position: the note goes in the middle.
    const keyboard = event.detail === 0 || rect.width === 0
    const clamp = (value: number) => Math.min(0.96, Math.max(0.04, value))
    const x = keyboard ? 0.5 : clamp((event.clientX - rect.left) / rect.width)
    const y = keyboard ? 0.5 : clamp((event.clientY - rect.top) / rect.height)
    setMessage(null)
    // With parts drawn, a click outside them is the background; without, the bubble asks which part.
    const zone: StyleNoteZone | null = parts.length > 0 ? 'background' : null
    setEditing({ index: null, slide, x, y, zone, label: zone ? STYLE_NOTE_ZONE_LABEL[zone] : '', box: { x, y, width: 0, height: 0 }, every: false, text: '' })
  }

  function editNote(index: number) {
    const note = draft[index]
    const part = (shownSlides ?? fallbackSlides)[note.slide]?.parts?.find((item) => item.label === note.label)
    setSlide(note.slide)
    setMode('notes')
    setEditing({ index, slide: note.slide, x: note.x, y: note.y, zone: note.zone, label: note.label, box: part?.box ?? { x: note.x, y: note.y, width: 0, height: 0 }, every: note.every, text: note.text })
  }

  function save() {
    if (!editing?.zone || !editing.text.trim()) return
    const note: DraftNote = { slide: editing.slide, x: editing.x, y: editing.y, zone: editing.zone, label: editing.label || STYLE_NOTE_ZONE_LABEL[editing.zone], every: editing.every, text: editing.text.trim() }
    const next = [...draft]
    if (editing.index === null) next.push(note)
    else next[editing.index] = note
    if (wireCount(next, slideCount) > STYLE_NOTES_PER_VERSION) {
      setMessage(`${STYLE_NOTES_PER_VERSION} notes is the most for one version. A note on every slide counts as ${slideCount}.`)
      return
    }
    setDraft(draftKey, next)
    setEditing(null)
  }

  function remove(index: number) {
    setDraft(draftKey, draft.filter((_, i) => i !== index))
    setEditing(null)
  }

  async function make() {
    if (draft.length === 0 || busy) return
    setBusy('make')
    setMessage(null)
    setEditing(null)
    try {
      const next = await actions.refine(variation, { fromVersion, notes: toWire(draft, slideCount) })
      const made = paintingVersion(next.variations.find((item) => item.letter === variation.letter)?.versions ?? [])
      if (made) {
        madeFrom.current[made.version] = fromVersion
        waiting.current = made.version
        setView(made.version)
        setMode('notes')
      }
      setDraft(draftKey, [])
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The new version could not start.')
    } finally {
      setBusy(null)
    }
  }

  async function restore(version: number) {
    if (busy) return
    setBusy('restore')
    setMessage(null)
    try {
      await actions.restore(variation, version)
      setView(null)
      setMode('notes')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'That version could not be restored.')
    } finally {
      setBusy(null)
    }
  }

  let hint = ''
  if (comparing) hint = 'Drag across the slide to compare. Switch to Add notes to change more.'
  else if (status === 'ready' && viewN !== current) hint = `This is V${viewN}. V${current} is in use, so Select Style saves V${current} until you use V${viewN}. Notes left here make the next version from V${viewN}.`
  else if (canPin && draft.length === 0) hint = parts.length > 0 ? 'Hover the slide to see its parts. Click one to leave a note; click anywhere else for the background.' : 'Click the slide where something should change.'

  let why: string
  if (isPainting) why = VERSION_BUSY
  else if (roundBusy) why = painting ? VERSION_BUSY : ROUND_BUSY
  else if (isFailed) why = 'Or change the notes first.'
  else if (draft.length === 0) why = 'Leave a note first.'
  else why = `${left} ${left === 1 ? 'version' : 'versions'} left for this set`
  const showMake = isPainting || isFailed || !capped
  const makeDisabled = isPainting || roundBusy || draft.length === 0 || busy !== null
  const nextN = isPainting ? viewN : nextVersionNumber(versions)
  const makeLabel = isFailed ? 'Try again' : `Make V${nextN}${!isPainting && draft.length > 0 ? ` with ${draft.length} ${draft.length === 1 ? 'note' : 'notes'}` : ''}`
  const listed = isPainting ? fromWire(viewed?.notes ?? [], slideCount) : draft
  const latestReady = versions.filter((item) => item.status === 'ready').reduce((max, item) => Math.max(max, item.version), 0)
  const bubbleRight = editing ? editing.box.x + editing.box.width / 2 > 0.55 : false

  return (
    <div className="flex flex-wrap gap-7" data-testid="refine-deck">
      <div className="flex min-w-0 max-w-full flex-[0_1_480px] flex-col gap-3">
        <div role="tablist" aria-label="Slides" className="flex gap-2">
          {(shownSlides ?? fallbackSlides).map((item, index) => {
            const url = item.url ?? fallbackSlides[index]?.url ?? null
            const count = isPainting ? 0 : draft.filter((note) => note.every || note.slide === index).length
            return (
              <Button
                variant="ghost"
                key={`${variation.letter}-${viewN}-${index}`}
                type="button"
                role="tab"
                aria-selected={index === slide}
                aria-label={`Slide ${index + 1}, ${item.label}`}
                onClick={() => { setSlide(index); setEditing(null) }}
                className={cn('relative aspect-[3/4] h-auto w-[72px] shrink-0 overflow-hidden rounded-sm bg-muted p-0 hover:bg-muted', index === slide ? 'border-2 border-foreground' : 'border border-border')}
                data-testid={`refine-thumb-${index + 1}`}
              >
                {url && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={url} alt="" className="h-full w-full object-cover" />
                )}
                {isPainting && !item.url && (
                  <span className="absolute inset-0 flex items-center justify-center bg-card/60"><Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" /></span>
                )}
                {count > 0 && (
                  <span className="absolute right-[3px] top-[3px] min-w-[18px] rounded-pill bg-primary px-1 text-center type-micro font-semibold leading-[18px] text-primary-foreground">{count}</span>
                )}
              </Button>
            )
          })}
        </div>

        {canCompare && (
          <div role="group" aria-label="Mode" className="inline-flex gap-0.5 self-start rounded-control bg-muted p-[3px]">
            {(['compare', 'notes'] as const).map((item) => (
              <Button
                variant="ghost"
                key={item}
                type="button"
                aria-pressed={mode === item}
                onClick={() => { setMode(item); setEditing(null) }}
                className={cn('type-label-sm h-[30px] rounded-md px-3', mode === item ? 'bg-card font-semibold text-foreground shadow-sm hover:bg-card hover:text-foreground' : 'text-muted-foreground hover:bg-transparent hover:text-foreground')}
                data-testid={`refine-mode-${item}`}
              >
                {item === 'compare' ? `Compare with V${before}` : 'Add notes'}
              </Button>
            ))}
          </div>
        )}

        <div className="relative aspect-[3/4] w-full">
          <div className="absolute inset-0 overflow-hidden rounded-lg border border-border bg-muted">
            {bigUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={bigUrl} alt={`${variation.name}, slide ${slide + 1}`} className="absolute inset-0 h-full w-full object-cover" />
            ) : (
              <span className="flex h-full w-full items-center justify-center font-sans text-sm text-muted-foreground">Loading</span>
            )}
            {comparing && beforeUrl && (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={beforeUrl} alt="" className="absolute inset-0 h-full w-full object-cover" style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }} />
                <span className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-card" style={{ left: `${split}%` }} />
                <span className="absolute top-1/2 inline-flex h-9 w-9 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-pill bg-card text-foreground shadow-md" style={{ left: `${split}%` }}>
                  <ChevronsLeftRight className="h-4 w-4" aria-hidden="true" />
                </span>
                <span className="absolute bottom-2.5 left-2.5 rounded-sm bg-foreground/75 px-2 py-0.5 font-sans text-xs font-semibold text-background">Before · V{before}</span>
                <span className="absolute bottom-2.5 right-2.5 rounded-sm bg-foreground/75 px-2 py-0.5 font-sans text-xs font-semibold text-background">After · V{viewN}</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={split}
                  onChange={(event) => setSplit(Number(event.target.value))}
                  aria-label="Drag to compare before and after"
                  className="absolute inset-0 m-0 h-full w-full cursor-ew-resize opacity-0"
                  data-testid="refine-compare"
                />
              </>
            )}
            {isPainting && !big?.url && (
              <span className="absolute inset-0 flex items-end bg-card/70 p-3">
                <span className="inline-flex items-center gap-1.5 type-label-sm font-semibold text-foreground">
                  <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                  Repainting this slide
                </span>
              </span>
            )}
          </div>

          {!comparing && !isPainting && (
            <>
              <Button
                variant="ghost"
                type="button"
                onClick={openPoint}
                aria-label={parts.length > 0 ? `Slide ${slide + 1} background. Leave a note` : `Slide ${slide + 1}. Leave a note`}
                className="absolute inset-0 h-auto cursor-crosshair rounded-lg bg-transparent p-0 hover:bg-transparent"
                data-testid="refine-slide"
              />
              {parts.map((part) => {
                const index = draft.findIndex((note) => note.label === part.label && (note.every || note.slide === slide))
                const on = index >= 0 || (editing?.slide === slide && editing.label === part.label)
                return (
                  <Button
                    variant="ghost"
                    key={part.label}
                    type="button"
                    onClick={() => openPart(part)}
                    aria-label={`${part.label}${index >= 0 ? ', has a note' : '. Leave a note'}`}
                    className={cn(
                      'group absolute h-auto rounded-sm border-2 p-0 hover:bg-foreground/5',
                      on ? 'border-solid border-primary' : 'border-dashed border-transparent hover:border-muted-foreground focus-visible:border-muted-foreground',
                    )}
                    style={{ left: pct(part.box.x), top: pct(part.box.y), width: pct(part.box.width), height: pct(part.box.height) }}
                    data-testid={`refine-part-${part.label}`}
                  >
                    <span className={cn(
                      'pointer-events-none absolute -left-0.5 whitespace-nowrap rounded-sm px-1.5 py-px type-micro font-semibold text-primary-foreground',
                      // A part at the top edge gets its name inside the slide, under the part, not over the filmstrip.
                      part.box.y < 0.06 ? 'top-full mt-0.5' : '-top-[21px]',
                      on ? 'bg-primary opacity-100' : 'bg-muted-foreground opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100',
                    )}>
                      {index >= 0 ? `${index + 1} · ${part.label}` : part.label}
                    </span>
                  </Button>
                )
              })}
              {parts.length === 0 && draft.map((note, index) => (note.every || note.slide === slide) && (
                <Button
                  variant="ghost"
                  key={`pin-${index}`}
                  type="button"
                  aria-label={`Note ${index + 1}, ${note.label}`}
                  onClick={() => editNote(index)}
                  className="absolute -ml-[13px] -mt-[13px] inline-flex h-[26px] w-[26px] items-center justify-center rounded-pill border-2 border-card bg-primary p-0 font-sans text-xs font-semibold text-primary-foreground shadow-md hover:bg-primary hover:text-primary-foreground"
                  style={{ left: pct(note.x), top: pct(note.y) }}
                >
                  {index + 1}
                </Button>
              ))}
              {editing && editing.slide === slide && editing.box.width === 0 && editing.index === null && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -ml-[13px] -mt-[13px] inline-flex h-[26px] w-[26px] items-center justify-center rounded-pill border-2 border-card bg-primary font-sans text-xs font-semibold text-primary-foreground shadow-md ring-4 ring-primary/30"
                  style={{ left: pct(editing.x), top: pct(editing.y) }}
                >
                  {draft.length + 1}
                </span>
              )}
            </>
          )}
          {status === 'ready' && !comparing && ticks.filter((note) => note.every || note.slide === slide).map((note, index) => (
            <span
              key={`tick-${index}`}
              title={`${note.label}: ${note.text}`}
              className="pointer-events-none absolute -ml-2.5 -mt-2.5 inline-flex h-5 w-5 items-center justify-center rounded-pill border-2 border-card bg-foreground text-background shadow-md"
              style={{ left: pct(note.x), top: pct(note.y) }}
            >
              <Check className="h-2.5 w-2.5" strokeWidth={3} aria-hidden="true" />
            </span>
          ))}
          {editing && editing.slide === slide && !comparing && (
            <NoteBubble
              editing={editing}
              number={(editing.index ?? draft.length) + 1}
              right={bubbleRight}
              slideCount={slideCount}
              onChange={setEditing}
              onCancel={() => (editing.index === null ? setEditing(null) : remove(editing.index))}
              onSave={save}
              onClose={() => setEditing(null)}
            />
          )}
        </div>
        <span className="font-sans text-xs text-muted-foreground">{slide + 1} · {(shownSlides ?? fallbackSlides)[slide]?.label}{viewN > 1 ? ` · V${viewN}` : ''}</span>
        {big && slideWordWarning(big) && <span className="font-sans text-xs text-destructive" data-testid="slide-word-warning">{slideWordWarning(big)}</span>}
        {big && slideLogoWarning(big) && <span className="font-sans text-xs text-destructive" data-testid="slide-logo-warning">{slideLogoWarning(big)}</span>}
        {big && slideReadabilityWarning(big) && <span className="font-sans text-xs text-destructive" data-testid="slide-readability-warning">{slideReadabilityWarning(big)}</span>}
      </div>

      <div className="flex min-w-0 flex-[1_1_340px] flex-col gap-3.5">
        {isPainting && (
          <div role="status" className="flex flex-col gap-2 rounded-control border border-border bg-background px-4 py-3.5" data-testid="refine-painting">
            <span className="flex items-center gap-2 font-sans text-sm font-semibold text-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
              Making V{viewN}
            </span>
            <span className="font-sans text-xs text-muted-foreground">
              {round.eta ? styleRoundEtaLabel(round.eta.secondsLeft) : 'About a minute'} · you can leave this page · nothing is charged if it fails
            </span>
          </div>
        )}
        {isFailed && (
          <div role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2.5 font-sans text-sm leading-relaxed text-destructive" data-testid="refine-failed">
            {viewed?.error || FAILED_LINE}
          </div>
        )}
        {status === 'ready' && viewed?.whatChanged && (
          <p className="m-0 flex gap-2 font-sans text-sm leading-relaxed text-muted-foreground" data-testid="refine-what-changed">
            <Sparkles className="mt-[3px] h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
            <span><b className="font-semibold text-foreground">What changed in V{viewN}:</b> {viewed.whatChanged}</span>
          </p>
        )}
        {status === 'ready' && viewed && viewed.unaskedChanges.length > 0 && (
          <div role="status" className="flex gap-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2.5 font-sans text-sm leading-relaxed text-foreground" data-testid="refine-unasked">
            <AlertTriangle className="mt-[3px] h-3.5 w-3.5 shrink-0 text-warning" aria-hidden="true" />
            <span>
              Also changed, not asked for: {viewed.unaskedChanges.join('; ')}. Leave a note to take it out
              {before > 0 ? `, or use V${before} again.` : '.'}
            </span>
          </div>
        )}

        <span className="type-title-md text-foreground">{isPainting ? `Making V${viewN} from` : 'Your notes'}</span>
        {hint && <p className="m-0 font-sans text-sm leading-relaxed text-muted-foreground">{hint}</p>}
        {message && (
          <div role="alert" className="rounded-md border border-border bg-background px-3 py-2.5 font-sans text-sm leading-relaxed text-foreground" data-testid="refine-message">{message}</div>
        )}
        {listed.length > 0 && (
          <ul className="m-0 flex list-none flex-col gap-2 p-0" data-testid="refine-notes">
            {listed.map((note, index) => (
              <li key={index} className={cn('flex gap-2.5 rounded-control border bg-card p-3', editing?.index === index && !isPainting ? 'border-foreground' : 'border-border', isPainting && 'opacity-75')}>
                <span className={cn('inline-flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-pill type-micro font-semibold text-primary-foreground', isPainting ? 'bg-muted-foreground' : 'bg-primary')}>{index + 1}</span>
                <Button
                  variant="ghost"
                  type="button"
                  disabled={isPainting}
                  onClick={() => editNote(index)}
                  className="flex h-auto min-w-0 flex-1 flex-col items-start justify-start gap-0.5 whitespace-normal bg-transparent p-0 text-left font-normal hover:bg-transparent hover:text-foreground disabled:cursor-default disabled:opacity-100"
                >
                  <span className="font-sans text-xs font-semibold text-muted-foreground">{where(note)}</span>
                  <span className="font-sans text-sm leading-snug text-foreground">{note.text}</span>
                </Button>
                {!isPainting && (
                  <Button variant="ghost" type="button" onClick={() => remove(index)} aria-label={`Remove note ${index + 1}`} className="h-auto shrink-0 self-start rounded-sm p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground [&_svg]:size-3.5">
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-col gap-2 border-t border-border pt-3.5">
          {showMake ? (
            <>
              <Button kind="secondary" className="self-start" onClick={() => void make()} disabled={makeDisabled} data-testid="refine-make">
                {busy === 'make' && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                {makeLabel}
                <span className="font-medium text-muted-foreground">· {refineHoldLabel(variation.refineQuote?.usageCents ?? 0)}</span>
              </Button>
              <span className="font-sans text-xs text-muted-foreground" data-testid="refine-why">{why}</span>
            </>
          ) : (
            <span className="font-sans text-sm text-muted-foreground" data-testid="refine-capped">{CAPPED}</span>
          )}
        </div>

        {versions.length > 1 && (
          <div className="flex flex-col gap-2 pt-2">
            <span className="type-title-md text-foreground">Versions</span>
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {[...versions].reverse().map((item) => {
                const inUse = item.version === current
                const line = item.version === 1 ? 'The first paint'
                  : item.status === 'ready' ? (item.whatChanged ?? 'Made from notes')
                  : item.status === 'failed' ? 'Nothing was charged'
                  : 'Painting'
                return (
                  <li key={item.version} className={cn('flex items-center gap-3 rounded-control border bg-card px-3 py-2.5', item.version === viewN ? 'border-foreground' : 'border-border')} data-testid={`version-row-${item.version}`}>
                    <Button variant="ghost" type="button" onClick={() => go(item.version)} aria-pressed={item.version === viewN} className="flex h-auto min-w-0 flex-1 flex-col items-start justify-start gap-0.5 whitespace-normal bg-transparent p-0 text-left font-normal hover:bg-transparent hover:text-foreground">
                      <span className="flex items-center gap-1.5 font-sans text-sm font-semibold text-foreground">
                        V{item.version}
                        {item.status === 'ready' && item.version > 1 && item.version === latestReady && (
                          <span className="rounded-pill bg-primary px-[7px] type-micro font-semibold leading-[17px] text-primary-foreground">Latest</span>
                        )}
                        {inUse && <span className="type-micro text-muted-foreground">in use</span>}
                        {item.status === 'failed' && <span className="type-micro font-semibold text-destructive">failed</span>}
                        {(item.status === 'queued' || item.status === 'painting') && <Loader2 className="h-3 w-3 animate-spin motion-reduce:animate-none" aria-label="painting" />}
                      </span>
                      <span className="type-label-sm line-clamp-2 font-normal text-muted-foreground">{line}</span>
                    </Button>
                    {item.status === 'ready' && !inUse && (
                      <Button kind="secondary" className="h-8 px-2.5 type-label-sm" onClick={() => void restore(item.version)} disabled={busy !== null || painting !== null} data-testid={`refine-use-${item.version}`}>
                        {busy === 'restore' && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                        Use V{item.version}
                      </Button>
                    )}
                  </li>
                )
              })}
            </ul>
          </div>
        )}
      </div>
    </div>
  )
}

function NoteBubble({
  editing,
  number,
  right,
  slideCount,
  onChange,
  onCancel,
  onSave,
  onClose,
}: {
  editing: Editing
  number: number
  right: boolean
  slideCount: number
  onChange: (next: Editing) => void
  onCancel: () => void
  onSave: () => void
  onClose: () => void
}) {
  const first = useRef<HTMLButtonElement>(null)
  const text = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { (editing.zone ? text.current : first.current)?.focus() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const canSave = Boolean(editing.zone && editing.text.trim())
  const top = Math.min(0.78, editing.box.y + editing.box.height)
  function keys(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') { event.stopPropagation(); onClose() }
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); onSave() }
  }
  return (
    <div
      role="dialog"
      aria-label={`Note ${number}`}
      onKeyDown={keys}
      className={cn('absolute z-20 flex w-[280px] max-w-[calc(100vw-48px)] flex-col gap-2.5 rounded-lg border border-border bg-card p-3 shadow-xl', right && '-translate-x-full')}
      style={{
        top: `calc(${pct(top)} + 8px)`,
        left: right ? pct(Math.min(1, editing.box.x + Math.max(editing.box.width, 0.02))) : pct(Math.max(0, editing.box.width > 0 ? editing.box.x : editing.box.x - 0.02)),
      }}
      data-testid="refine-note-box"
    >
      <span className="flex items-center gap-2 type-label-sm font-semibold text-foreground">
        <span className="inline-flex h-5 w-5 items-center justify-center rounded-pill bg-primary type-micro text-primary-foreground">{number}</span>
        Slide {editing.slide + 1}{editing.label ? ` · ${editing.label}` : ' · which part?'}
      </span>
      {!editing.label && (
        <div role="radiogroup" aria-label="Part of the slide" className="flex flex-wrap gap-1.5">
          {STYLE_NOTE_ZONES.map((zone, i) => {
            const on = editing.zone === zone
            return (
              <Button
                variant="ghost"
                key={zone}
                ref={i === 0 ? first : undefined}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => { onChange({ ...editing, zone }); text.current?.focus() }}
                className={cn('type-label-sm h-7 rounded-pill border px-2.5', on ? 'border-foreground bg-foreground text-background hover:bg-foreground hover:text-background' : 'border-input bg-card text-foreground hover:border-foreground hover:bg-card hover:text-foreground')}
              >
                {STYLE_NOTE_ZONE_LABEL[zone]}
              </Button>
            )
          })}
        </div>
      )}
      <textarea
        ref={text}
        value={editing.text}
        maxLength={STYLE_NOTE_MAX_CHARS}
        onChange={(event) => onChange({ ...editing, text: event.target.value })}
        placeholder="What should change here?"
        aria-label="Note"
        rows={3}
        className="min-h-[70px] w-full resize-y rounded-md border border-input bg-card px-2.5 py-2 type-body-sm text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
      />
      {editing.zone === 'logo' && slideCount > 1 && (
        <label className="inline-flex items-center gap-1.5 type-caption text-muted-foreground">
          <input type="checkbox" checked={editing.every} onChange={(event) => onChange({ ...editing, every: event.target.checked })} className="accent-foreground" data-testid="refine-every" />
          Same on every slide
        </label>
      )}
      <div className="flex items-center gap-2">
        <span className="font-sans text-xs text-muted-foreground">{editing.text.length} / {STYLE_NOTE_MAX_CHARS}</span>
        <span className="flex-1" />
        <Button kind="ghost" className="h-8 px-2.5 text-muted-foreground" onClick={onCancel}>{editing.index === null ? 'Cancel' : 'Remove'}</Button>
        <Button
          variant="ghost"
          type="button"
          onClick={onSave}
          disabled={!canSave}
          className="type-label-sm h-8 rounded-md bg-foreground px-3 font-semibold text-background hover:bg-foreground hover:text-background disabled:bg-input disabled:text-muted-foreground"
          data-testid="refine-note-save"
        >
          {editing.index === null ? 'Add' : 'Save'}
        </Button>
      </div>
    </div>
  )
}
