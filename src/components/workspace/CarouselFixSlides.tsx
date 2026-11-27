'use client'

/**
 * ENG-1849 — "Fix slides" on a painted carousel (Andre, 3 Nov). Before this, a reviewer fixed slides by
 * asking in chat, one change at a time; the old per-slide "Regenerate" box (layered decks only) took a
 * note and threw it away.
 *
 * Every slide's words start filled in. The reviewer changes the words of the slides they want, and/or
 * ticks "Paint a new picture", sees "2 slides to fix: slides 2 and 3", and presses ONE button: at most
 * three slides are painted again together, in the deck's own style, and every other slide stays exactly
 * as it was (the same engine as chat's `change_carousel_slides`). While a round is painted the next
 * fixes can be written; they are sent once it is done. What was sent clears when it is made; what the
 * paint refused comes back, with the reason, to fix and send again. As ENG-1846 does for the video card.
 */
import { useEffect, useRef, useState } from 'react'
import { ArrowRight, Check, Loader2, Paperclip, Trash2, Undo2 } from 'lucide-react'

import { uploadChatAttachment } from '@/app/w/[workspaceId]/actions'
import { MIN_DECK_SLIDES, positionAfterRemoval } from '@/lib/content/carousel-slide-change'
import { readSlideFixState, slideNumbers } from '@/lib/content/slide-fix-state'
import { PlainButton } from '@/components/ui/plain-button'

export const MAX_SLIDES_PER_ROUND = 3
/**
 * The paint has five minutes. Past eight with no answer and no hold on the render (a hold that was never
 * let go lapses after twelve), the round is over.
 */
const ROUND_LOST_AFTER_MS = 8 * 60_000

export type FixableSlide = { position: number; headline: string; body: string; image: string | null }

/** ENG-2038 — the reviewer's own photo for a slide, uploaded to the workspace. */
type Upload = { path: string; previewUrl: string; name: string }
type Draft = {
  headline?: string
  body?: string
  newPicture?: boolean
  still?: string
  /** ENG-2038 — what the new picture should show. */
  pictureNote?: string
  upload?: Upload
  /** ENG-2040 — remove the slide. */
  remove?: boolean
  /** ENG-2447 — another photo the render found for this slide ("Use this photo" under "Why each photo"). */
  swapTo?: string
}
type Drafts = Record<number, Draft>
type Fix = { slide: number; headline?: string; body?: string; newPicture?: boolean; still?: string; pictureNote?: string; upload?: string; remove?: true; swapTo?: string }
/** ENG-2447 — a one-tap swap asked for under "Why each photo": sent through this panel, so its round is followed here. */
export type SlideSwapAsk = { position: number; candidateId: string; at: number }
export const PICTURE_NOTE_MAX = 300
/** ENG-1936 step 6 — a still the deck's video already gave (GET …/video-stills). */
export type DeckStill = { name: string; at: number; imageUrl: string; /** Slides of the selected version that already show it. */ usedOn?: number[] }

/** "12:05" / "1:02:05" for a second of the video. PURE. */
export function stillClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  const two = (n: number) => String(n).padStart(2, '0')
  return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`
}

/** ENG-2040 — the drafts keyed by slide number in the deck after `removed` were taken out (removed ones dropped). PURE. */
export function draftsAfterRemoval(drafts: Drafts, removed: readonly number[]): Drafts {
  if (removed.length === 0) return drafts
  return Object.fromEntries(Object.entries(drafts).flatMap(([position, draft]) => {
    const next = positionAfterRemoval(Number(position), removed)
    return next === null ? [] : [[next, draft]]
  }))
}

/** The fixes the drafts ask for: only what differs from the slide as it is. PURE. */
export function slideFixes(slides: readonly FixableSlide[], drafts: Drafts): Fix[] {
  return slides.flatMap((slide): Fix[] => {
    const draft = drafts[slide.position]
    if (!draft) return []
    // ENG-2040 — a removed slide is only removed: its other changes are not sent.
    if (draft.remove) return [{ slide: slide.position, remove: true as const }]
    const headline = draft.headline !== undefined && draft.headline.trim() !== slide.headline.trim() ? draft.headline : undefined
    const body = draft.body !== undefined && draft.body.trim() !== slide.body.trim() ? draft.body : undefined
    const note = draft.pictureNote?.trim().slice(0, PICTURE_NOTE_MAX)
    if (headline === undefined && body === undefined && !draft.newPicture && !draft.still && !draft.upload && !note && !draft.swapTo) return []
    // A chosen still or an uploaded photo is the slide's new picture: it never also asks for a painted one.
    const picture = draft.still
      ? { still: draft.still }
      : draft.swapTo
        ? { swapTo: draft.swapTo }
      : draft.upload
        ? { upload: draft.upload.path }
        : draft.newPicture || note ? { newPicture: true, ...(note ? { pictureNote: note } : {}) } : {}
    return [{ slide: slide.position, ...(headline !== undefined ? { headline } : {}), ...(body !== undefined ? { body } : {}), ...picture }]
  })
}

export function CarouselFixSlides({
  contentId,
  workspaceId,
  slides,
  selectedRenderMetadata,
  selectedVariantId,
  onRefresh,
  defaultOpen = false,
  swapAsk,
}: {
  contentId: string
  /** ENG-2038 — the workspace a reviewer's own photo is uploaded to. Absent: no upload. */
  workspaceId?: string
  /** The selected render's slides: its words and image, in order. */
  slides: FixableSlide[]
  /** The selected render's metadata: its hold ("painting") and the last round's result. */
  selectedRenderMetadata: unknown
  selectedVariantId: string | null
  /** Reads the piece again (its words and renders); the panel calls it while a round is painted. */
  onRefresh: () => Promise<void>
  /** Opened from the Today card's "Fix slides" link. */
  defaultOpen?: boolean
  /** ENG-2447 — a swap tapped under "Why each photo": sent at once, as a round of this panel. */
  swapAsk?: SlideSwapAsk | null
}) {
  const [open, setOpen] = useState(defaultOpen)
  const [drafts, setDrafts] = useState<Drafts>({})
  const [sent, setSent] = useState<{ round: string; variantId: string | null; drafts: Drafts; at: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  // ENG-1936 step 6 — the deck's video stills, read once the panel opens (none for a deck without a video).
  const [stills, setStills] = useState<DeckStill[] | null>(null)
  /** Slides whose design holds no picture (the stills list says): no still is offered for them. */
  const [noPicture, setNoPicture] = useState<number[]>([])
  const [choosing, setChoosing] = useState<number | null>(null)
  const [uploading, setUploading] = useState<number | null>(null)
  // ENG-2040 — the note for the whole post.
  const [wholeNote, setWholeNote] = useState('')
  const [noteBusy, setNoteBusy] = useState(false)
  const [noteResult, setNoteResult] = useState<{ ok: boolean; message: string } | null>(null)

  useEffect(() => {
    if (!open || stills !== null) return
    let live = true
    fetch(`/api/content-feed/${contentId}/video-stills`)
      .then((res) => (res.ok ? res.json() : { stills: [] }))
      .then((data: { stills?: DeckStill[]; noPicture?: number[] }) => {
        if (!live) return
        setStills(Array.isArray(data.stills) ? data.stills : [])
        setNoPicture(Array.isArray(data.noPicture) ? data.noPicture.filter((n) => typeof n === 'number') : [])
      })
      .catch(() => { if (live) setStills([]) })
    return () => { live = false }
  }, [open, stills, contentId])

  useEffect(() => {
    if (defaultOpen) panelRef.current?.scrollIntoView?.({ block: 'start' })
  }, [defaultOpen])

  const state = readSlideFixState(selectedRenderMetadata, Date.now())
  // A round sent from here and not yet made: the render is held, or the hold has not shown yet.
  const refused = sent && state.lastResult?.status === 'failed' && state.lastResult.round === sent.round ? state.lastResult : null
  // Made: the selected render is the repaint of the one this round started from (another render
  // selected meanwhile is not this round's).
  const made = sent !== null && selectedVariantId !== sent.variantId && state.repaintOf?.variantId === sent.variantId
  // No answer long after the paint's limit: the round is over, whatever happened to it.
  const lost = sent !== null && !made && !refused && !state.painting && Date.now() - sent.at > ROUND_LOST_AFTER_MS
  const painting = state.painting || (sent !== null && !made && !refused && !lost)

  // Made: what was sent is done; anything written since stays.
  if (sent && made) {
    setSent(null)
    setDrafts((now) => Object.fromEntries(Object.entries(now).filter(([position, draft]) => draft !== sent.drafts[Number(position)])))
  }
  // Refused: the edits come back to fix (the sent round is over).
  if (sent && refused) {
    setSent(null)
    setError(refused.message)
  }
  if (sent && lost) {
    setSent(null)
    setError('The fixed slides have not come back. Look at the slides above; if they are unchanged, send the fixes again.')
  }

  // While a round is painted, read the piece again every 10 s.
  useEffect(() => {
    if (!painting) return
    const timer = setInterval(() => { void onRefresh().catch(() => undefined) }, 10_000)
    return () => clearInterval(timer)
  }, [painting, onRefresh])

  const inFlight = (position: number) => painting && sent !== null && drafts[position] !== undefined && drafts[position] === sent.drafts[position]
  const fixes = slideFixes(slides, drafts).filter((fix) => !inFlight(fix.slide))
  const removing = fixes.filter((fix) => fix.remove).map((fix) => fix.slide)
  const repainting = fixes.filter((fix) => !fix.remove)
  const tooMany = repainting.length > MAX_SLIDES_PER_ROUND
  // ENG-2040 — the cover stays, and at least two slides are left.
  const removedNow = Object.entries(drafts).filter(([, draft]) => draft.remove).length
  const canRemove = (position: number) => position !== 1 && slides.length - removedNow - 1 >= MIN_DECK_SLIDES
  // A slide's words can be changed, not removed: an emptied field is not sent.
  const emptied = fixes.filter((fix) => (fix.headline !== undefined && !fix.headline.trim()) || (fix.body !== undefined && !fix.body.trim())).map((fix) => fix.slide)

  const setDraft = (position: number, patch: Draft) => setDrafts((now) => ({ ...now, [position]: { ...now[position], ...patch } }))

  const send = () => submit(fixes, drafts)
  /** Sends `toSend`; `base` is the drafts it was made from (the round's own, for what it brings back). */
  const submit = async (toSend: Fix[], base: Drafts) => {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/content-feed/${contentId}/fix-slides`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fixes: toSend }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string; round?: string; painting?: boolean; removed?: number[]; fromVariant?: string }
      // ENG-2040 — removed slides are gone at once (even when the other fixes were refused): the
      // drafts follow the shorter deck.
      const removed = Array.isArray(data.removed) ? data.removed : []
      const next = draftsAfterRemoval(base, removed)
      if (removed.length > 0) {
        setDrafts(next)
        // Review — the panel stays busy until the shorter deck is shown, so no edit lands on the wrong slide.
        await onRefresh().catch(() => undefined)
      }
      if (!res.ok) {
        setError(data.error || 'Those slides could not be fixed. Nothing was changed.')
        return
      }
      if (data.painting) {
        // The variant this round started from is the shorter deck when slides were removed: read it again.
        setSent({ round: data.round ?? '', variantId: data.fromVariant ?? selectedVariantId, drafts: next, at: Date.now() })
      }
      void onRefresh().catch(() => undefined)
    } catch {
      setError('That did not go through. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  // ENG-2447 — a swap tapped under "Why each photo": opened here and sent at once (one tap), on its own.
  const handledSwap = useRef<number | null>(null)
  useEffect(() => {
    if (!swapAsk || handledSwap.current === swapAsk.at || busy || painting) return
    handledSwap.current = swapAsk.at
    setOpen(true)
    const draft: Draft = { ...drafts[swapAsk.position], swapTo: swapAsk.candidateId, still: undefined, upload: undefined, newPicture: false, pictureNote: undefined }
    const next = { ...drafts, [swapAsk.position]: draft }
    setDrafts(next)
    void submit([{ slide: swapAsk.position, swapTo: swapAsk.candidateId }], { [swapAsk.position]: draft })
  // eslint-disable-next-line react-hooks/exhaustive-deps -- one send per tap (`at`), with the drafts as they are then
  }, [swapAsk?.at])

  const waiting = slideFixes(slides, drafts).filter((fix) => !inFlight(fix.slide)).length

  // ENG-2038 — the reviewer's own photo for a slide: uploaded to the workspace now, placed when sent.
  const attach = async (position: number, file: File) => {
    if (!workspaceId) return
    setUploading(position)
    setError(null)
    try {
      const form = new FormData()
      form.append('file', file)
      const result = await uploadChatAttachment(workspaceId, form)
      if (!result.ok) {
        setError(result.error)
        return
      }
      setDraft(position, { upload: { path: result.path, previewUrl: result.signedUrl, name: result.name }, still: undefined, newPicture: false })
    } catch {
      setError('The photo could not be uploaded. Check your connection and try again.')
    } finally {
      setUploading(null)
    }
  }

  // ENG-2040 — the note for the whole post: the "Reject & fix it" engine, without the reject.
  const sendNote = async () => {
    setNoteBusy(true)
    setNoteResult(null)
    try {
      const res = await fetch(`/api/content-feed/${contentId}/whole-note`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note: wholeNote }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        setNoteResult({ ok: false, message: data.error || 'The note could not be sent. Nothing was changed.' })
        return
      }
      setWholeNote('')
      setNoteResult({ ok: true, message: 'Sent. The post is being fixed from your note. It comes back to Review needed when it is done.' })
      void onRefresh().catch(() => undefined)
    } catch {
      setNoteResult({ ok: false, message: 'That did not go through. Check your connection and try again.' })
    } finally {
      setNoteBusy(false)
    }
  }

  return (
    <div ref={panelRef} id="fix-slides" className="scroll-mt-4 rounded-xl border border-border bg-background" data-testid="fix-slides">
      <PlainButton
        onClick={() => setOpen((now) => !now)}
        aria-expanded={open}
        className="flex min-h-[44px] w-full items-center justify-between gap-2 px-4 py-3 text-left text-sm font-semibold text-foreground"
      >
        <span>Fix slides{waiting > 0 ? ` (${waiting} waiting)` : ''}</span>
        <span className="type-micro font-normal text-muted-foreground">{open ? 'Close' : 'Change words or pictures'}</span>
      </PlainButton>
      {painting && (
        <p className="flex items-center gap-2 border-t border-border/60 px-4 py-2 type-micro text-muted-foreground" data-testid="fix-slides-painting">
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          Painting your fixed slides. It takes a few minutes; the slides shown are the earlier ones until it is done.
        </p>
      )}
      {error && !open && (
        <p role="alert" className="border-t border-border/60 px-4 py-2 type-micro text-destructive">{error}</p>
      )}
      {open && (
        <div className="space-y-4 border-t border-border/60 p-4">
          <p className="type-micro text-muted-foreground">
            Change the words on any slide, ask for a new picture{stills && stills.length > 0 ? ', or put a different still from the video on it' : ''}, or remove a slide. Up to {MAX_SLIDES_PER_ROUND} slides are painted again at once; every other slide stays exactly as it is.
          </p>
          <p className="type-micro text-muted-foreground">
            To move, resize, brighten or recolour a slide&apos;s words, or move or hide its logo, without painting it again, open “Edit slides one by one” and choose Edit on slide.
          </p>
          <div className="space-y-1.5 rounded-lg border border-border p-3" data-testid="fix-whole-post">
            <label className="block type-micro font-semibold text-foreground" htmlFor={`fix-${contentId}-whole-note`}>Note for the whole post</label>
            <textarea
              id={`fix-${contentId}-whole-note`}
              value={wholeNote}
              rows={2}
              maxLength={4000}
              placeholder="For example: make it shorter, or make the headlines punchier"
              onChange={(event) => { setWholeNote(event.target.value); setNoteResult(null) }}
              className="w-full rounded-md border border-border bg-card p-2 type-label-sm"
            />
            <div className="flex flex-wrap items-center gap-2">
              <PlainButton
                disabled={noteBusy || painting || wholeNote.trim().length < 3}
                onClick={() => void sendNote()}
                className="flex min-h-[44px] items-center gap-2 rounded-md border border-border bg-card px-3 type-label-sm text-foreground disabled:opacity-50"
              >
                {noteBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                Send note
              </PlainButton>
              <span className="type-micro text-muted-foreground">The AI changes only what the note asks for.</span>
            </div>
            {noteResult && (
              <p role={noteResult.ok ? 'status' : 'alert'} className={`type-micro ${noteResult.ok ? 'text-foreground' : 'text-destructive'}`}>{noteResult.message}</p>
            )}
          </div>
          {slides.map((slide) => {
            const draft = drafts[slide.position] ?? {}
            const headline = draft.headline ?? slide.headline
            const body = draft.body ?? slide.body
            return (
              <fieldset key={slide.position} className={`space-y-1.5 rounded-lg border border-border p-3 ${draft.remove ? 'opacity-60' : ''}`} data-testid={`fix-slide-${slide.position}`}>
                <legend className="px-1 type-micro font-semibold text-foreground">Slide {slide.position}{inFlight(slide.position) ? ' · being painted' : ''}{draft.remove ? ' · will be removed' : ''}</legend>
                {draft.remove ? (
                  <div className="flex items-center gap-3">
                    {slide.image && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={slide.image} alt="" className="h-24 w-[72px] rounded-md border border-border object-cover grayscale" />
                    )}
                    <PlainButton
                      onClick={() => setDraft(slide.position, { remove: false })}
                      className="flex min-h-[44px] items-center gap-1.5 rounded-md border border-border bg-card px-3 type-micro text-foreground"
                      data-testid={`fix-slide-${slide.position}-undo-remove`}
                    >
                      <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Keep this slide
                    </PlainButton>
                  </div>
                ) : (
                <div className="flex gap-3">
                  {(() => {
                    // ENG-1936 step 6 (Mobbin, 6 Nov: TikTok, Slack and Suno show the picked frame itself) —
                    // the slide's picture now, and the still chosen for it beside it.
                    const chosenStill = draft.still ? stills?.find((still) => still.name === draft.still) : undefined
                    const chosen = chosenStill
                      ? { url: chosenStill.imageUrl, alt: `The still at ${stillClock(chosenStill.at)}, chosen for slide ${slide.position}` }
                      : draft.upload ? { url: draft.upload.previewUrl, alt: `Your photo for slide ${slide.position}` } : undefined
                    return (
                      <div className="flex flex-shrink-0 items-center gap-1.5">
                        {slide.image && (
                          // A signed storage link that expires within the hour: not for the image optimiser.
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={slide.image} alt="" className={`h-24 w-[72px] rounded-md border border-border object-cover ${chosen ? 'opacity-50' : ''}`} />
                        )}
                        {chosen && (
                          <>
                            <ArrowRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                            <figure className="relative" data-testid={`fix-slide-${slide.position}-chosen-preview`}>
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img src={chosen.url} alt={chosen.alt} className="h-24 w-[72px] rounded-md border-2 border-foreground object-cover" />
                              <figcaption className="absolute bottom-1 left-1 rounded bg-foreground/80 px-1 type-micro text-background">New</figcaption>
                            </figure>
                          </>
                        )}
                      </div>
                    )
                  })()}
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <label className="block type-micro text-foreground" htmlFor={`fix-${contentId}-${slide.position}-headline`}>Headline</label>
                    <textarea
                      id={`fix-${contentId}-${slide.position}-headline`}
                      value={headline}
                      rows={2}
                      maxLength={400}
                      onChange={(event) => setDraft(slide.position, { headline: event.target.value })}
                      className="w-full rounded-md border border-border bg-card p-2 type-label-sm"
                    />
                    {(slide.body || draft.body !== undefined) && (
                      <>
                        <label className="block type-micro text-foreground" htmlFor={`fix-${contentId}-${slide.position}-body`}>Words under it</label>
                        <textarea
                          id={`fix-${contentId}-${slide.position}-body`}
                          value={body}
                          rows={3}
                          maxLength={1200}
                          onChange={(event) => setDraft(slide.position, { body: event.target.value })}
                          className="w-full rounded-md border border-border bg-card p-2 type-label-sm"
                        />
                      </>
                    )}
                    <label className="flex min-h-[44px] items-center gap-2 type-micro text-foreground">
                      <input
                        type="checkbox"
                        checked={(draft.newPicture === true || Boolean(draft.pictureNote?.trim())) && !draft.still && !draft.upload}
                        onChange={(event) => setDraft(slide.position, { newPicture: event.target.checked, ...(event.target.checked ? { still: undefined, upload: undefined } : { pictureNote: '' }) })}
                        className="h-4 w-4"
                      />
                      Find a new picture for this slide
                    </label>
                    {!draft.still && !draft.upload && (
                      <>
                        <label className="block type-micro text-muted-foreground" htmlFor={`fix-${contentId}-${slide.position}-picture-note`}>
                          What should the picture show? (optional: keywords or a note)
                        </label>
                        <input
                          id={`fix-${contentId}-${slide.position}-picture-note`}
                          type="text"
                          value={draft.pictureNote ?? ''}
                          maxLength={PICTURE_NOTE_MAX}
                          placeholder="For example: aerial view of a luxury island resort"
                          onChange={(event) => setDraft(slide.position, { pictureNote: event.target.value, ...(event.target.value.trim() ? { newPicture: true } : {}) })}
                          className="min-h-[44px] w-full rounded-md border border-border bg-card px-2 type-label-sm"
                          data-testid={`fix-slide-${slide.position}-picture-note`}
                        />
                        <p className="type-micro text-muted-foreground">We look for a real photo on the web first, then Pexels, then make one with AI. Ask for a &ldquo;real photo&rdquo; and we never make one with AI: if none passes, nothing changes and we tell you.</p>
                      </>
                    )}
                    <div className="flex flex-wrap items-center gap-2">
                      {workspaceId && (
                        <label
                          className={`flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-md border border-border bg-card px-3 type-micro text-foreground ${uploading === slide.position ? 'opacity-60' : ''}`}
                          data-testid={`fix-slide-${slide.position}-attach`}
                        >
                          {uploading === slide.position ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Paperclip className="h-3.5 w-3.5" aria-hidden="true" />}
                          {draft.upload ? 'Use a different photo' : 'Attach your own photo'}
                          <input
                            type="file"
                            accept="image/jpeg,image/png,image/webp"
                            className="sr-only"
                            disabled={uploading !== null}
                            onChange={(event) => {
                              const file = event.target.files?.[0]
                              event.target.value = ''
                              if (file) void attach(slide.position, file)
                            }}
                          />
                        </label>
                      )}
                      {draft.upload && (
                        <PlainButton onClick={() => setDraft(slide.position, { upload: undefined })} className="min-h-[44px] px-2 type-micro text-muted-foreground underline">
                          Don&apos;t use my photo
                        </PlainButton>
                      )}
                      {canRemove(slide.position) && (
                        <PlainButton
                          onClick={() => setDraft(slide.position, { remove: true })}
                          className="flex min-h-[44px] items-center gap-1.5 rounded-md px-2 type-micro text-muted-foreground hover:text-destructive"
                          data-testid={`fix-slide-${slide.position}-remove`}
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Remove this slide
                        </PlainButton>
                      )}
                    </div>
                    {stills && stills.length > 0 && !noPicture.includes(slide.position) && (
                      <div className="flex flex-wrap items-center gap-2">
                        <PlainButton
                          aria-expanded={choosing === slide.position}
                          onClick={() => setChoosing((now) => (now === slide.position ? null : slide.position))}
                          className="min-h-[44px] rounded-md border border-border bg-card px-3 type-micro text-foreground"
                          data-testid={`fix-slide-${slide.position}-choose-still`}
                        >
                          {draft.still ? 'Change the still' : 'Use a different still from the video'}
                        </PlainButton>
                        {draft.still && (
                          <>
                            <span className="type-micro text-foreground" data-testid={`fix-slide-${slide.position}-chosen`}>
                              Chosen: still at {stillClock(stills.find((still) => still.name === draft.still)?.at ?? 0)}
                            </span>
                            <PlainButton onClick={() => setDraft(slide.position, { still: undefined })} className="min-h-[44px] px-2 type-micro text-muted-foreground underline">
                              Keep the current picture
                            </PlainButton>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                </div>
                )}
                {!draft.remove && choosing === slide.position && stills && (
                  <div className="grid grid-cols-3 gap-2 pt-2 sm:grid-cols-4" role="group" aria-label={`Stills from the video for slide ${slide.position}`}>
                    {stills.map((still) => {
                      // A still goes on one slide: one another slide shows (or another fix chose) is not offered.
                      const shownOn = (still.usedOn ?? []).find((position) => position !== slide.position)
                      const chosenFor = Object.entries(drafts).find(([position, other]) => Number(position) !== slide.position && other.still === still.name)?.[0]
                      const takenBy = shownOn ?? (chosenFor ? Number(chosenFor) : undefined)
                      const onThisSlide = (still.usedOn ?? []).includes(slide.position)
                      return (
                      <PlainButton
                        key={still.name}
                        disabled={takenBy !== undefined || onThisSlide}
                        aria-pressed={draft.still === still.name}
                        aria-label={takenBy !== undefined ? `The still at ${stillClock(still.at)} is on slide ${takenBy}` : onThisSlide ? `The still at ${stillClock(still.at)} is on this slide now` : `Use the still at ${stillClock(still.at)}`}
                        onClick={() => {
                          setDraft(slide.position, { still: still.name, newPicture: false, upload: undefined })
                          setChoosing(null)
                        }}
                        className={`relative overflow-hidden rounded-md border disabled:cursor-not-allowed ${draft.still === still.name ? 'border-foreground ring-2 ring-foreground' : 'border-border'}`}
                      >
                        {/* A signed storage link that expires within the hour: not for the image optimiser. */}
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={still.imageUrl} alt="" className="aspect-video w-full object-cover" />
                        <span className="absolute bottom-1 left-1 rounded bg-foreground/80 px-1 type-micro text-background">{stillClock(still.at)}</span>
                        {draft.still === still.name && (
                          <span className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-foreground text-background" aria-hidden="true">
                            <Check className="h-3.5 w-3.5" />
                          </span>
                        )}
                        {(takenBy !== undefined || onThisSlide) && (
                          <span className="absolute inset-0 flex items-center justify-center bg-background/70 type-micro font-semibold text-foreground">
                            {takenBy !== undefined ? `On slide ${takenBy}` : 'On this slide'}
                          </span>
                        )}
                      </PlainButton>
                      )
                    })}
                  </div>
                )}
              </fieldset>
            )
          })}

          <div className="space-y-1.5" aria-live="polite">
            <p className="type-micro text-foreground" data-testid="fix-slides-summary">
              {fixes.length === 0
                ? 'Nothing changed yet.'
                : [
                    repainting.length > 0 ? `${repainting.length} ${repainting.length === 1 ? 'slide' : 'slides'} to fix: ${slideNumbers(repainting.map((fix) => fix.slide))}.` : '',
                    removing.length > 0 ? `${removing.length} ${removing.length === 1 ? 'slide' : 'slides'} to remove: ${slideNumbers(removing)}.` : '',
                  ].filter(Boolean).join(' ')}
            </p>
            {tooMany && (
              <p className="type-micro text-destructive">Up to {MAX_SLIDES_PER_ROUND} slides at a time. Undo the changes on {repainting.length - MAX_SLIDES_PER_ROUND} of them, fix these first, then the rest.</p>
            )}
            {emptied.length > 0 && (
              <p className="type-micro text-destructive">Write the words on {slideNumbers(emptied)}: they can be changed, not left empty.</p>
            )}
            {painting && fixes.length > 0 && (
              <p className="type-micro text-muted-foreground" data-testid="fix-slides-wait">The earlier fixes are still being painted. You can write more now and send them once it is done.</p>
            )}
            {error && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-2 type-micro text-destructive">{error}</p>}
          </div>
          <div className="flex gap-1.5">
            <PlainButton
              disabled={busy || painting || fixes.length === 0 || tooMany || emptied.length > 0}
              onClick={() => void send()}
              className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-md bg-foreground type-label-sm text-background disabled:opacity-50"
            >
              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
              {repainting.length === 0 && removing.length > 0 ? (removing.length === 1 ? 'Remove this slide' : 'Remove these slides') : 'Paint these slides again'}
            </PlainButton>
            <PlainButton
              disabled={busy}
              onClick={() => {
                setDrafts(sent ? Object.fromEntries(Object.entries(drafts).filter(([position]) => inFlight(Number(position)))) : {})
                setError(null)
                setOpen(false)
              }}
              className="min-h-[44px] rounded-md border border-border bg-card px-3 type-label-sm text-muted-foreground"
            >
              Cancel
            </PlainButton>
          </div>
        </div>
      )}
    </div>
  )
}
