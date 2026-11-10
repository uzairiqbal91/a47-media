'use client'

/**
 * ENG-1273 (V9) — Brand setup › Look › Video styles: the looks the chat's style-matched reels and
 * video carousels are made in (ENG-1264). One row per format: the look new carousels (or reels) use,
 * the ready-made looks and the brand's saved styles, each drawn in this brand's colours, logo and
 * font. A card is picked as the default for its format; a saved style can be renamed, deleted, and
 * have its subtitles turned off. The morning reel styles above are separate and unchanged.
 *
 * Mobbin (13 Oct): Teachable's "Active template" above its gallery, Square's outlined pick with a
 * one-line description, Flodesk's per-card menu.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Film, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { createPortal } from 'react-dom'
import { BrandTile, TileAction } from './BrandTile'
import { InUseCard, type StylesBoardHooks } from './style-sets/InUseCard'
import { useStyleSetTags } from './style-sets/style-set-tags-context'
import { TagChipRow, TagPicker } from './style-sets/TagPicker'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { PlainButton } from '@/components/ui/plain-button'

type Format = 'carousel' | 'reel'
/** ENG-1906 — `noPhotoPreview`: a reel style with a photo box, as a reel with no story photo draws it. */
interface PresetCard { id: string; name: string; format: Format; styleId: string | null; isDefault: boolean; subtitles: boolean; preview: string | null; noPhotoPreview?: string | null }
interface SavedCard { id: string; name: string; format: Format; origin: string; isDefault: boolean; subtitles: boolean; preview: string | null; noPhotoPreview?: string | null; waiting?: boolean; learning?: boolean; failed?: string | null; note?: string | null; skipped?: string | null }
interface Styles {
  presets: PresetCard[]
  saved: SavedCard[]
  defaults: Record<Format, { name: string; styleId: string | null; house: boolean }>
}

const FORMAT_COPY: Record<Format, { title: string; use: string; line: string }> = {
  carousel: { title: 'Video carousels', use: 'Use for new carousels', line: 'Up to 10 pages; each page a clip, a photo or text.' },
  reel: { title: 'Reels', use: 'Use for new reels', line: 'One upright video; it may join several clips.' },
}
const PRESET_LINES: Record<string, string> = {
  cream_editorial: 'Cream paper, a serif headline and a numbered story on every page.',
  evolving_carousel: 'Black pages, a bold numbered title and the clip in a wide box.',
  evolving_reel: 'Black frame, your logo and headline above the clip, big subtitles.',
  a47_reel: 'The story photo on top, the clip below, a serif headline between.',
}

export function VideoStylesSection({ workspaceId, canEdit, layout = 'tile', board }: {
  workspaceId: string
  canEdit: boolean
  /** ENG-1544 round 3 — `board`: the Video half of the Styles board (Fish's pick B, 24 Oct). */
  layout?: 'tile' | 'board'
  /** With `layout="board"`: where the two in-use cards, the header action and the count go. */
  board?: StylesBoardHooks
}) {
  const [styles, setStyles] = useState<Styles | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  // Which way a look is being learned: the picture button says so only for a picture (production, 18 Oct).
  const [learning, setLearning] = useState<'picture' | 'links' | null>(null)
  const [linksOpen, setLinksOpen] = useState(false)
  // ENG-1332 — the two ways to learn a look sit behind one "Learn a look" action.
  const [learnOpen, setLearnOpen] = useState(false)
  const [linkFormat, setLinkFormat] = useState<Format>('carousel')
  const [linksText, setLinksText] = useState('')
  // ENG-1544 round 3 — on the Styles board the learn panel opens beside the section that asked:
  // Reels (Video tab) or Video carousels (Carousels tab).
  const [learnTarget, setLearnTarget] = useState<Format>('reel')
  // ENG-1560 (Fish, 26 Oct) — a saved look carries tags too: the morning reel moves to the reel look
  // whose tags match the story (ENG-1547). A house look with no saved row has nothing to tag.
  const boardTags = useStyleSetTags()
  const tags = layout === 'board' && canEdit ? boardTags : null
  const [tagLook, setTagLook] = useState<{ id: string; name: string; format: Format } | null>(null)
  const tagsOfLook = (id: string | null | undefined) => (tags?.status === 'ready' && id ? tags.tagsFor(id)?.tags ?? [] : null)
  function toggleLearn(target: Format) {
    if (learnOpen && learnTarget === target) { setLearnOpen(false); return }
    setLearnTarget(target)
    setLinkFormat(target)
    setLearnOpen(true)
  }
  // ENG-1544 — the style set generator's Reel choice lands here with `#learn-reels` until the reel
  // generator exists (Phase 3): open Learn a look on example reels straight away.
  useEffect(() => {
    if (!canEdit || typeof window === 'undefined' || window.location.hash !== '#learn-reels') return
    setLearnOpen(true)
    setLinksOpen(true)
    setLinkFormat('reel')
  }, [canEdit])

  // ENG-1274 part 2 — 2 to 6 carousel posts, or (ENG-2018) ONE reel, learned in the background.
  async function learnFromLinks() {
    const links = linksText.split(/\s+/).map((l) => l.trim()).filter(Boolean)
    setLearning('links')
    try {
      const res = await fetch(`/api/w/${workspaceId}/brand-kit/video-styles/learn`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ format: linkFormat, links }) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) { toast.error(json.error ?? 'Those examples could not be used.'); return }
      toast.success(linkFormat === 'reel' ? 'Reading your reel. It shows here in a few minutes.' : 'Learning from your examples. It shows here in a minute or two.')
      setLinksText('')
      setLinksOpen(false)
      await load()
    } catch {
      toast.error('The examples could not be sent. Check your connection and try again.')
    } finally {
      setLearning(null)
    }
  }

  // ENG-1274 — a template picture becomes a style waiting for the person's check.
  async function learnFromPicture(file: File) {
    if (file.size > 4 * 1024 * 1024) { toast.error('The picture is over 4 MB. Save it smaller and try again.'); return }
    setLearning('picture')
    try {
      const form = new FormData()
      form.set('file', file)
      const res = await fetch(`/api/w/${workspaceId}/brand-kit/video-styles/learn`, { method: 'POST', body: form })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) { toast.error(json.error ?? 'That picture could not be learned from.'); return }
      toast.success('Learned. Check where the video goes, then save it.')
      await load()
    } catch {
      toast.error('The picture could not be sent. Check your connection and try again.')
    } finally {
      setLearning(null)
    }
  }

  // Pictures are drawn once; after a change the list is read again without them, and they are kept.
  const load = useCallback(async (withPreviews = true) => {
    const res = await fetch(`/api/w/${workspaceId}/brand-kit/video-styles${withPreviews ? '' : '?previews=0'}`).catch(() => null)
    if (!res?.ok) { setError('Your video styles could not be loaded. Refresh to try again.'); return }
    setError(null)
    const next = (await res.json()) as Styles
    setStyles((prev) => {
      if (withPreviews || !prev) return next
      const kept = new Map([...prev.presets, ...prev.saved].map((c) => [c.id, c.preview]))
      const keptNoPhoto = new Map([...prev.presets, ...prev.saved].map((c) => [c.id, c.noPhotoPreview ?? null]))
      return {
        ...next,
        presets: next.presets.map((p) => ({ ...p, preview: p.preview ?? kept.get(p.id) ?? null, noPhotoPreview: p.noPhotoPreview ?? keptNoPhoto.get(p.id) ?? null })),
        saved: next.saved.map((s) => ({ ...s, preview: s.preview ?? kept.get(s.id) ?? null, noPhotoPreview: s.noPhotoPreview ?? keptNoPhoto.get(s.id) ?? null })),
      }
    })
  }, [workspaceId])
  useEffect(() => { void load() }, [load])
  // While a style is learning, look again every few seconds without drawing pictures (drawing holds the
  // lock real videos need); once it has finished, draw them once.
  const anyLearning = Boolean(styles?.saved.some((s) => s.learning))
  const wasLearning = useRef(false)
  useEffect(() => {
    if (!anyLearning) {
      if (wasLearning.current) void load()
      wasLearning.current = false
      return
    }
    wasLearning.current = true
    const timer = setInterval(() => { void load(false) }, 6_000)
    return () => clearInterval(timer)
  }, [anyLearning, load])

  async function change(key: string, body: Record<string, unknown>, done: string) {
    setBusy(key)
    try {
      const res = await fetch(`/api/w/${workspaceId}/brand-kit/video-styles`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) { toast.error(json.error ?? 'That did not save. Try again.'); return }
      toast.success(done)
    } finally {
      await load(false)
      setBusy(null)
    }
  }

  // ENG-1544 — the look each kind of video uses now.
  const inUse = (format: Format) => {
    if (!styles) return null
    const current = styles.defaults[format]
    return styles.saved.find((card) => card.format === format && card.isDefault)
      ?? styles.presets.find((card) => card.format === format && (card.isDefault || (current.house && current.name === card.name)))
      ?? null
  }

  // ENG-1544 round 3 — the counts for the tab labels and section heads: the looks this person sees.
  const lookCount = (format: Format) => styles
    ? styles.presets.filter((p) => p.format === format && (canEdit || p.isDefault || (styles.defaults[format].house && styles.defaults[format].name === p.name))).length + styles.saved.filter((s) => s.format === format && (canEdit || s.isDefault)).length
    : null
  const reelCount = lookCount('reel')
  const videoCarouselCount = lookCount('carousel')
  const onBoardCount = board?.onCount
  useEffect(() => {
    if (layout !== 'board' || reelCount === null || videoCarouselCount === null) return
    onBoardCount?.('reels', reelCount)
    onBoardCount?.('videoCarousels', videoCarouselCount)
  }, [layout, reelCount, videoCarouselCount, onBoardCount])

  function videoInUseCard(format: Format) {
    if (!styles) return null
    const card = inUse(format)
    const current = styles.defaults[format]
    const subtitles = card ? (card.subtitles ? ' · subtitles on' : ' · subtitles off') : ''
    return (
      <InUseCard
        kind={format === 'reel' ? 'Reels' : 'Video carousels'}
        name={current.name}
        meta={`${current.house ? 'House look' : 'Your look'}${subtitles}`}
        image={card?.preview ?? null}
        imageAlt={`${current.name}, drawn in your brand`}
        shape={format === 'reel' ? 'reel' : 'carousel'}
        tags={tagsOfLook(card ? ('styleId' in card ? card.styleId : card.id) : null) ?? []}
        onChange={canEdit && board ? () => board.onChange(format === 'reel' ? 'video' : 'carousels') : undefined}
        testId={format === 'reel' ? 'in-use-reel-card' : 'in-use-video-carousel-card'}
      />
    )
  }

  return (
    <>
    {layout === 'board' && board && styles && board.slots.reel && createPortal(videoInUseCard('reel'), board.slots.reel)}
    {layout === 'board' && board && styles && board.slots.videoCarousel && createPortal(videoInUseCard('carousel'), board.slots.videoCarousel)}
    {layout === 'board' && board?.active && canEdit && board.slots.actions && createPortal(
      <button
        type="button"
        onClick={() => toggleLearn('reel')}
        aria-expanded={learnOpen && learnTarget === 'reel'}
        className="inline-flex h-10 items-center gap-1.5 rounded-md bg-primary px-4 font-sans text-sm font-semibold text-primary-foreground hover:bg-primary/90"
        data-testid="video-learn-action"
      >
        {learnOpen && learnTarget === 'reel' ? 'Close' : '+ Learn a look'}
      </button>,
      board.slots.actions,
    )}
    {layout === 'board' && board && styles && board.slots.videoCarouselLibrary && createPortal(
      <section className="flex flex-col gap-3 border-t border-border pt-6" aria-labelledby="styles-video-carousels" data-testid="video-carousel-library">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h3 id="styles-video-carousels" className="font-sans text-base font-semibold text-foreground">
            Video carousels {videoCarouselCount !== null && <span className="font-medium text-muted-foreground">{videoCarouselCount}</span>}
          </h3>
          <span className="font-sans text-sm text-muted-foreground">{FORMAT_COPY.carousel.line}</span>
          <span className="flex-1" />
          {canEdit && (
            <TileAction onClick={() => toggleLearn('carousel')} aria-expanded={learnOpen && learnTarget === 'carousel'} data-testid="video-carousel-learn-action">
              {learnOpen && learnTarget === 'carousel' ? 'Close' : '+ Learn a look'}
            </TileAction>
          )}
        </div>
        {canEdit && learnOpen && learnTarget === 'carousel' && learnPanel()}
        {formatRows(['carousel'], false)}
      </section>,
      board.slots.videoCarouselLibrary,
    )}
    <BrandTile
      title="Video styles"
      bare={layout === 'board'}
      testId="video-styles-tile"
      note={<>Every new video is made in the style marked In use: morning and chat reels, video carousels and photo slideshows. Asking for another look in chat (&ldquo;in my Evolving style&rdquo;) uses it once.</>}
      action={canEdit ? <TileAction onClick={() => setLearnOpen((v) => !v)}>{learnOpen ? 'Close' : 'Learn a look'}</TileAction> : undefined}
    >
      {canEdit && learnOpen && (layout !== 'board' || learnTarget === 'reel') && learnPanel()}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {!styles && !error && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Drawing your video styles…
        </p>
      )}
      {/* On the board the Video tab is reels only; video carousels live in the Carousels tab. */}
      {styles && (layout === 'board' ? formatRows(['reel'], false) : formatRows())}
    </BrandTile>
    {tags && (
      <Dialog open={tagLook !== null} onOpenChange={(open) => { if (!open) setTagLook(null) }}>
        <DialogContent
          className="theme-creator theme-a47 sm:max-w-[480px]"
          data-testid="look-tags-dialog"
          onEscapeKeyDown={(event) => { if (event.target instanceof HTMLInputElement) event.preventDefault() }}
        >
          {tagLook && (
            <div className="flex flex-col gap-5">
              <div className="flex flex-col gap-1.5 pr-8">
                {/* The theme styles every heading in Inter, so the display face goes on the name itself. */}
                <DialogTitle className="leading-tight"><span className="font-heading text-2xl font-medium text-foreground">{tagLook.name}</span></DialogTitle>
                <DialogDescription className="font-sans text-sm text-muted-foreground">
                  {/* Only the morning clip reel matches a look by tags today (`morningStyleSetId`). */}
                  {tagLook.format === 'reel'
                    ? 'Morning reels whose story matches a tag are made in this look.'
                    : 'Tags are saved now. Video carousels start following them once tag matching reaches them.'}
                </DialogDescription>
              </div>
              <TagPicker
                tags={tags.tagsFor(tagLook.id)?.tags ?? []}
                suggestions={tags.tagsFor(tagLook.id)?.suggestedTags ?? []}
                fixedTags={tags.fixedTags}
                loading={tags.status === 'loading'}
                disabled={tags.status !== 'ready'}
                error={tags.errorFor(tagLook.id)}
                onChange={(next) => void tags.save(tagLook.id, next)}
                testId="look-tags"
              />
              <div className="flex justify-end border-t border-border pt-4">
                <Button type="button" kind="secondary" onClick={() => setTagLook(null)}>Done</Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    )}
    </>
  )

  function learnPanel() {
    return (
      <div className="space-y-3 rounded-md border border-dashed border-border p-3" data-testid="learn-a-look">
        <label className="flex w-fit cursor-pointer items-center gap-2 rounded border border-dashed border-foreground/30 px-3 py-2 text-sm hover:border-foreground">
          {learning === 'picture' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Film className="h-4 w-4 text-muted-foreground" aria-hidden="true" />}
          <span>{learning === 'picture' ? 'Reading your picture…' : learning === 'links' ? 'Reading your example links…' : 'Learn a look from a picture (4:5 page or 9:16 reel)'}</span>
          <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" disabled={learning !== null}
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void learnFromPicture(f) }} />
        </label>
        <div className="space-y-2">
          <button type="button" className="text-sm underline underline-offset-2" onClick={() => setLinksOpen((v) => !v)}>
            {linksOpen ? 'Close' : 'Or copy a look from a link'}
          </button>
          {linksOpen && (
            <div className="space-y-2 rounded-lg border p-3">
              <div className="flex gap-3 text-sm" role="radiogroup" aria-label="What the examples are">
                {(['carousel', 'reel'] as const).map((f) => (
                  <label key={f} className="flex items-center gap-1.5">
                    <input type="radio" name="video-style-link-format" checked={linkFormat === f} onChange={() => setLinkFormat(f)} />
                    {f === 'carousel' ? 'Instagram carousels' : 'Reels (Instagram, TikTok or X)'}
                  </label>
                ))}
              </div>
              {linkFormat === 'reel' ? (
                <>
                  <input id="video-style-links" type="url" className="w-full rounded border px-2 py-1 text-sm" placeholder="Paste one reel link" value={linksText} onChange={(e) => setLinksText(e.target.value)} aria-label="Example reel link" />
                  <p className="text-xs text-muted-foreground">The look is copied from this one reel: its title, name card, main screen, end card and subtitles, in your brand's colours. Reading it takes a few minutes.</p>
                </>
              ) : (
                <>
                  <textarea id="video-style-links" className="w-full rounded border px-2 py-1 text-sm" rows={4} placeholder="Paste 2 to 6 carousel posts, one per line" value={linksText} onChange={(e) => setLinksText(e.target.value)} aria-label="Example links" />
                  <p className="text-xs text-muted-foreground">The posts agree on the look. 3 or more works best.</p>
                </>
              )}
              <button type="button" disabled={learning !== null || !linksText.trim()} onClick={() => void learnFromLinks()} className="rounded bg-foreground px-3 py-1.5 text-xs font-medium text-background disabled:opacity-50">
                {learning === 'links' ? 'Reading your example links…' : 'Learn this look'}
              </button>
            </div>
          )}
        </div>
      </div>
    )
  }

  function formatRows(formats: readonly Format[] = ['reel', 'carousel'], showTitle = true) {
    if (!styles) return null
    return formats.map((format) => {
        const current = styles.defaults[format]
        // ENG-1332 — a client sees the look in use for each kind, not every option.
        const presets = styles.presets.filter((p) => p.format === format && (canEdit || p.isDefault || (current.house && current.name === p.name)))
        const saved = styles.saved.filter((s) => s.format === format && (canEdit || s.isDefault))
        return (
          <div key={format} className="space-y-2 border-t border-border pt-3 first:border-t-0 first:pt-0">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              {showTitle && <p className="text-sm font-semibold text-foreground">{FORMAT_COPY[format].title} <span className="font-normal text-muted-foreground">· {FORMAT_COPY[format].line}</span></p>}
              <p className="text-xs text-muted-foreground">
                New {format === 'reel' ? 'reels' : 'carousels'} use <span className="font-semibold text-foreground">{current.name}</span>
                {current.house ? ' (the house look, until you pick one)' : ''}
                {!current.house && canEdit && (
                  <>
                    {' · '}
                    <button type="button" className="underline underline-offset-2" disabled={busy !== null} onClick={() => void change(`clear-${format}`, { action: 'clear_default', format }, 'Back to the house look.')}>Use the house look</button>
                  </>
                )}
              </p>
            </div>
            {/* Board reels: at most five a row. Eight (24 Oct) left ~150 px cards whose name, line, button and
                subtitles box wrapped word by word (Fish, 28 Oct). */}
            <div className={layout === 'board'
              ? `grid gap-3 ${format === 'reel' ? 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5' : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6'}`
              : `grid grid-cols-2 gap-3 ${format === 'reel' ? 'sm:grid-cols-4' : 'sm:grid-cols-3'}`}>
              {presets.map((p) => (
                <StyleCard
                  key={p.id}
                  format={format}
                  name={p.name}
                  line={PRESET_LINES[p.id] ?? ''}
                  preview={p.preview}
                  noPhotoPreview={p.noPhotoPreview ?? null}
                  active={p.isDefault || (current.house && current.name === p.name)}
                  activeLabel={layout === 'board' ? 'Default' : 'In use'}
                  tags={tagsOfLook(p.styleId)}
                  onTags={p.styleId ? () => setTagLook({ id: p.styleId!, name: p.name, format }) : undefined}
                  canEdit={canEdit}
                  busy={busy === `use-${p.id}`}
                  disabled={busy !== null}
                  useLabel={FORMAT_COPY[format].use}
                  onUse={() => void change(`use-${p.id}`, { action: 'use_preset', presetId: p.id }, `New ${format === 'reel' ? 'reels' : 'carousels'} use ${p.name}.`)}
                  subtitles={{ on: p.subtitles, toggle: () => void change(`subs-${p.id}`, { action: 'subtitles', ...(p.styleId ? { styleId: p.styleId } : { presetId: p.id }), show: !p.subtitles }, p.subtitles ? 'Subtitles off for this look.' : 'Subtitles on for this look.') }}
                />
              ))}
              {saved.map((s) => (
                <StyleCard
                  key={s.id}
                  format={format}
                  name={s.name}
                  line={s.learning ? (format === 'reel' ? 'Reading your example reel…' : 'Learning from your examples…') : s.failed ? `Could not be learned. ${s.failed}` : s.waiting ? `${s.origin === 'learned' ? learnedFrom(format) : 'Learned from your picture.'} The grey box is where the video plays: is that right?${s.skipped ? ` Not used: ${s.skipped}` : ''}` : s.origin === 'learned' ? learnedFrom(format) : s.origin === 'template_image' ? 'Learned from your picture.' : s.origin === 'chat_reference' ? 'Saved from a reference in chat.' : 'Your saved style.'}
                  waiting={s.waiting ? { onConfirm: () => void change(`confirm-${s.id}`, { action: 'confirm', styleId: s.id }, 'Saved. You can use it now.') } : undefined}
                  pending={s.learning ? 'learning' : s.failed ? 'failed' : undefined}
                  preview={s.preview}
                  noPhotoPreview={s.noPhotoPreview ?? null}
                  active={s.isDefault}
                  activeLabel={layout === 'board' ? 'Default' : 'In use'}
                  tags={tagsOfLook(s.id)}
                  onTags={() => setTagLook({ id: s.id, name: s.name, format })}
                  canEdit={canEdit}
                  busy={busy === `use-${s.id}` || busy === `confirm-${s.id}`}
                  disabled={busy !== null}
                  useLabel={FORMAT_COPY[format].use}
                  onUse={() => void change(`use-${s.id}`, { action: 'make_default', styleId: s.id }, `New ${format === 'reel' ? 'reels' : 'carousels'} use ${s.name}.`)}
                  subtitles={{ on: s.subtitles, toggle: () => void change(`subs-${s.id}`, { action: 'subtitles', styleId: s.id, show: !s.subtitles }, s.subtitles ? 'Subtitles off for this style.' : 'Subtitles on for this style.') }}
                  onRename={(name) => void change(`rename-${s.id}`, { action: 'rename', styleId: s.id, name }, 'Renamed.')}
                  onDelete={() => void change(`delete-${s.id}`, { action: 'delete', styleId: s.id }, 'Style deleted.')}
                />
              ))}
            </div>
          </div>
        )
      })
  }
}

function StyleCard(props: {
  format: Format
  name: string
  line: string
  preview: string | null
  /** ENG-1906 — the same style as a reel with no story photo draws it; shown under the preview. */
  noPhotoPreview?: string | null
  active: boolean
  /** ENG-1560 — "Default" on the Styles board (one default per kind), "In use" elsewhere. */
  activeLabel?: string
  /** ENG-1560 — the look's tags on the Styles board; null when it can't carry any (no saved row). */
  tags?: readonly string[] | null
  onTags?: () => void
  canEdit: boolean
  busy: boolean
  disabled: boolean
  useLabel: string
  onUse: () => void
  subtitles: { on: boolean; toggle: () => void } | null
  onRename?: (name: string) => void
  onDelete?: () => void
  /** A learned style waiting for the person's check: saved, or discarded with Delete. */
  waiting?: { onConfirm: () => void }
  /** Still learning (no actions yet), or failed (it can only be deleted). */
  pending?: 'learning' | 'failed'
}) {
  const [renaming, setRenaming] = useState(false)
  const [draft, setDraft] = useState(props.name)
  const [confirmDelete, setConfirmDelete] = useState(false)
  return (
    <div className={`relative flex flex-col rounded-lg border p-2.5 ${props.active ? 'border-primary ring-1 ring-primary' : 'border-border'}`}>
      {props.active && (
        <span className="absolute left-3.5 top-3.5 rounded-full bg-primary px-2 py-0.5 font-sans type-micro text-primary-foreground">{props.activeLabel ?? 'In use'}</span>
      )}
      {props.preview
        // eslint-disable-next-line @next/next/no-img-element -- a data URL drawn by the server
        ? <img src={props.preview} alt={`${props.name}, drawn in your brand`} className={`w-full rounded ${props.format === 'reel' ? 'aspect-[9/16]' : 'aspect-[4/5]'} object-cover`} />
        : <div className={`w-full rounded bg-muted ${props.format === 'reel' ? 'aspect-[9/16]' : 'aspect-[4/5]'}`} aria-hidden="true" />}
      {props.noPhotoPreview && (
        <div className="mt-2 flex items-end gap-2" data-testid={`look-no-photo-${props.name}`}>
          {/* eslint-disable-next-line @next/next/no-img-element -- a data URL drawn by the server */}
          <img src={props.noPhotoPreview} alt={`${props.name} with no story photo`} className="aspect-[9/16] w-1/3 rounded object-cover" />
          <p className="type-micro leading-4 text-muted-foreground">With no story photo, the clip fills the screen behind the same words.</p>
        </div>
      )}
      {renaming ? (
        <div className="mt-2 flex gap-1.5">
          <input className="min-w-0 flex-1 rounded border px-2 py-1 text-sm" value={draft} maxLength={60} onChange={(e) => setDraft(e.target.value)} aria-label="Style name" />
          <PlainButton className="rounded bg-foreground px-2 text-xs text-background" onClick={() => { props.onRename?.(draft); setRenaming(false) }}>Save</PlainButton>
        </div>
      ) : (
        <p className="mt-2 flex items-center gap-1.5 text-sm font-semibold text-foreground">
          {props.name}
          {props.busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
        </p>
      )}
      <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{props.line}</p>
      {props.canEdit && props.tags && !props.pending && !props.waiting && props.onTags && (
        props.tags.length > 0
          ? <Button type="button" variant="ghost" onClick={props.onTags} className="mt-1.5 h-auto self-start justify-start p-0 text-left hover:bg-transparent" aria-label={`Edit tags of ${props.name}`} data-testid={`look-tags-${props.name}`}><TagChipRow tags={props.tags} /></Button>
          : <Button type="button" variant="ghost" onClick={props.onTags} className="mt-1.5 h-auto self-start rounded-full border border-dashed border-muted-foreground/60 px-2 py-0 type-micro leading-4 text-muted-foreground hover:border-foreground hover:bg-transparent hover:text-foreground" data-testid={`look-add-tags-${props.name}`}>+ Add tags</Button>
      )}
      {props.pending === 'learning' && <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground"><Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />{props.format === 'reel' ? 'This takes a few minutes.' : 'This takes a minute or two.'}</p>}
      {props.canEdit && props.pending === 'failed' && props.onDelete && (
        <div className="mt-auto pt-2"><PlainButton disabled={props.disabled} onClick={props.onDelete} className="rounded border px-2 py-1 text-xs">Remove</PlainButton></div>
      )}
      {props.canEdit && !props.pending && props.waiting && (
        <div className="mt-auto flex flex-wrap gap-1.5 pt-2">
          <PlainButton disabled={props.disabled} onClick={props.waiting.onConfirm} className="rounded bg-foreground px-2 py-1 text-xs font-medium text-background disabled:opacity-50">Yes, save it</PlainButton>
          {props.onDelete && <PlainButton disabled={props.disabled} onClick={props.onDelete} className="rounded border px-2 py-1 text-xs">Discard</PlainButton>}
        </div>
      )}
      {props.canEdit && !props.pending && !props.waiting && (
        <div className="mt-auto space-y-1.5 pt-2">
          {!props.active && (
            <PlainButton disabled={props.disabled} onClick={props.onUse} className="w-full rounded border border-foreground/30 px-2 py-1 text-xs font-medium hover:border-foreground disabled:opacity-50">
              {props.useLabel}
            </PlainButton>
          )}
          {props.subtitles && (
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <input type="checkbox" checked={props.subtitles.on} disabled={props.disabled} onChange={props.subtitles.toggle} />
              Subtitles where someone speaks
            </label>
          )}
          {(props.onRename || props.onDelete) && (
            <div className="flex gap-3 text-xs">
              {props.onRename && !renaming && <PlainButton className="underline underline-offset-2" onClick={() => { setDraft(props.name); setRenaming(true) }}>Rename</PlainButton>}
              {props.onDelete && (confirmDelete
                ? <span>Delete it? <PlainButton className="font-semibold text-destructive underline underline-offset-2" onClick={props.onDelete}>Delete</PlainButton> · <PlainButton className="underline underline-offset-2" onClick={() => setConfirmDelete(false)}>Keep</PlainButton></span>
                : <PlainButton className="text-destructive underline underline-offset-2" onClick={() => setConfirmDelete(true)}>Delete</PlainButton>)}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/** ENG-2018 — a reel look is copied from one example reel; a carousel look from several posts. */
function learnedFrom(format: Format): string {
  return format === 'reel' ? 'Copied from your example reel.' : 'Learned from your examples.'
}
