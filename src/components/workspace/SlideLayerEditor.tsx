'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import { Loader2, Move, RotateCcw } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { UsageCostHint } from '@/components/usage/UsageCostHint'
import { SEEDREAM_LAYER_RESERVE_CENTS } from '@/lib/usage/prices'
import {
  rgbHex,
  SLIDE_LAYER_BACKING,
  SLIDE_LAYER_BACKING_PAD,
  SLIDE_LAYER_BACKING_RADIUS,
  SLIDE_LAYER_OLD_AREA_PAD,
  SLIDE_LAYER_SHADOW,
  SLIDE_LAYER_TONE_FACTOR,
  SLIDE_LAYER_WORD_COLORS,
  slideLayerEditIsIdentity,
  type SlideBox,
  type SlideLayerBacking,
  type SlideLayerEdit,
  type SlideLayerTone,
} from '@/lib/content/slide-layer-edits'
import type { SlideLayerEditorLayer, SlideLayerEditorView, SlideLayerSaveResult } from '@/lib/content/slide-layer-editor'

/**
 * ENG-2237 — move, resize, brighten, recolour and back the painter's own lettering on a painted slide, and move or
 * hide the logo. The preview uses the same numbers the server saves with (`slide-layer-edits.ts`); after a save the
 * editor shows the slide the server actually made, with Keep / Undo.
 */

type Draft = Record<string, SlideLayerEdit>

const POLL_MS = 3_000
const KEPT_COPY: Record<string, string> = {
  busy: 'Another change to this carousel was still being made, so your edit was saved as a separate version. Open the versions list to use it.',
  slide_changed: 'This slide changed while you were editing, so your edit was saved as a separate version and not put in use.',
  published: 'This piece was published meanwhile, so its slides were not changed.',
  error: 'Your edit was saved, but could not be put in use. Try again, or pick it from the versions list.',
}

function startingDraft(view: SlideLayerEditorView): Draft {
  const draft: Draft = {}
  for (const layer of view.layers) {
    if (layer.role !== 'text' && layer.role !== 'logo') continue
    const saved = view.edits.find((edit) => edit.layerId === layer.id)
    draft[layer.id] = saved ?? { layerId: layer.id, box: layer.box, tone: 'original', color: null, shadow: false, backing: 'none', hidden: false }
  }
  return draft
}

function pct(value: number): string {
  return `${value * 100}%`
}

function boxStyle(box: SlideBox): CSSProperties {
  return { left: pct(box.x), top: pct(box.y), width: pct(box.width), height: pct(box.height) }
}

function clampBox(box: SlideBox): SlideBox {
  const width = Math.min(1, Math.max(0.02, box.width))
  const height = Math.min(1, Math.max(0.01, box.height))
  return { width, height, x: Math.min(1 - width, Math.max(0, box.x)), y: Math.min(1 - height, Math.max(0, box.y)) }
}

/** A changed layer's old place, padded and cut at the slide's edges exactly as the server's `toRect` does. */
function paddedOldArea(box: SlideBox, padPx: number, canvas: { width: number; height: number }): SlideBox {
  const left = Math.max(0, Math.floor(box.x * canvas.width) - Math.round(padPx))
  const top = Math.max(0, Math.floor(box.y * canvas.height) - Math.round(padPx))
  const right = Math.min(canvas.width, Math.ceil((box.x + box.width) * canvas.width) + Math.round(padPx))
  const bottom = Math.min(canvas.height, Math.ceil((box.y + box.height) * canvas.height) + Math.round(padPx))
  return { x: left / canvas.width, y: top / canvas.height, width: (right - left) / canvas.width, height: (bottom - top) / canvas.height }
}

/** The same picture the server saves: the painted slide, the changed layers' old places filled, the changed layers drawn. */
function Preview({
  view,
  draft,
  selectedId,
  onSelect,
  onChange,
}: {
  view: SlideLayerEditorView
  draft: Draft
  selectedId: string | null
  onSelect: (id: string) => void
  onChange: (id: string, box: SlideBox) => void
}) {
  const stage = useRef<HTMLDivElement>(null)
  const [stageWidth, setStageWidth] = useState(0)
  const drag = useRef<{ id: string; mode: 'move' | 'resize'; x: number; y: number; box: SlideBox; ratio: number } | null>(null)
  useEffect(() => {
    const element = stage.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => setStageWidth(entry.contentRect.width))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const base = view.layers.find((layer) => layer.role === 'base')
  const editable = view.layers.filter((layer) => draft[layer.id]).sort((left, right) => left.zIndex - right.zIndex)
  const changed = editable.filter((layer) => !slideLayerEditIsIdentity(draft[layer.id], layer.box))
  const changedIds = new Set(changed.map((layer) => layer.id))
  const unchanged = view.layers.filter((layer) => layer.role !== 'base' && !changedIds.has(layer.id)).sort((left, right) => left.zIndex - right.zIndex)
  // Pixel sizes in the shared numbers are at the slide's own width; the stage shows it smaller.
  const px = stageWidth > 0 ? stageWidth / view.canvas.width : 0
  const scale = view.canvas.width / 1080

  function begin(event: ReactPointerEvent, layer: SlideLayerEditorLayer, mode: 'move' | 'resize') {
    event.preventDefault()
    event.stopPropagation()
    onSelect(layer.id)
    ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
    const box = draft[layer.id].box
    drag.current = { id: layer.id, mode, x: event.clientX, y: event.clientY, box, ratio: layer.box.height / layer.box.width }
  }

  function move(event: ReactPointerEvent) {
    const current = drag.current
    const rect = stage.current?.getBoundingClientRect()
    if (!current || !rect) return
    const dx = (event.clientX - current.x) / rect.width
    const dy = (event.clientY - current.y) / rect.height
    if (current.mode === 'move') {
      onChange(current.id, clampBox({ ...current.box, x: current.box.x + dx, y: current.box.y + dy }))
    } else {
      // One corner, aspect kept: the lettering is never stretched.
      const width = Math.min(1 - current.box.x, Math.max(0.04, current.box.width + dx))
      const height = Math.min(1 - current.box.y, width * current.ratio)
      onChange(current.id, clampBox({ ...current.box, width: height / current.ratio, height }))
    }
  }

  function end() {
    drag.current = null
  }

  return (
    <div
      ref={stage}
      className="relative w-full touch-none select-none overflow-hidden rounded-lg bg-muted"
      style={{ aspectRatio: `${view.canvas.width} / ${view.canvas.height}` }}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={view.originalUrl} alt="" className="absolute inset-0 h-full w-full object-fill" draggable={false} />
      {base && changed.map((layer) => {
        const old = paddedOldArea(layer.box, SLIDE_LAYER_OLD_AREA_PAD * scale, view.canvas)
        // A part inside `old` relative to it, as the server places it (unchanged parts that overlapped are drawn back).
        const inside = (box: SlideBox): CSSProperties => ({
          left: pct((box.x - old.x) / old.width), top: pct((box.y - old.y) / old.height),
          width: pct(box.width / old.width), height: pct(box.height / old.height),
        })
        return (
          <div key={`old-${layer.id}`} className="absolute overflow-hidden" style={boxStyle(old)}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={base.url} alt="" draggable={false} className="absolute max-w-none object-fill" style={inside({ x: 0, y: 0, width: 1, height: 1 })} />
            {unchanged.map((other) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={other.id} src={other.url} alt="" draggable={false} className="absolute max-w-none object-fill" style={inside(other.box)} />
            ))}
          </div>
        )
      })}
      {changed.map((layer) => {
        const edit = draft[layer.id]
        if (edit.hidden) return null
        const backing = edit.backing === 'none' ? null : SLIDE_LAYER_BACKING[edit.backing]
        const pad = SLIDE_LAYER_BACKING_PAD * scale * px
        const filters = [
          SLIDE_LAYER_TONE_FACTOR[edit.tone] !== 1 ? `brightness(${SLIDE_LAYER_TONE_FACTOR[edit.tone]})` : '',
          edit.shadow ? `drop-shadow(0 ${SLIDE_LAYER_SHADOW.offsetY * scale * px}px ${SLIDE_LAYER_SHADOW.blurPx * scale * px}px rgba(${SLIDE_LAYER_SHADOW.color.r}, ${SLIDE_LAYER_SHADOW.color.g}, ${SLIDE_LAYER_SHADOW.color.b}, ${SLIDE_LAYER_SHADOW.alpha}))` : '',
        ].filter(Boolean).join(' ')
        const art: CSSProperties = edit.color
          ? { backgroundColor: edit.color, maskImage: `url("${layer.url}")`, maskSize: '100% 100%', WebkitMaskImage: `url("${layer.url}")`, WebkitMaskSize: '100% 100%' }
          : {}
        return (
          <div key={`new-${layer.id}`}>
            {backing && (
              <div
                className="absolute"
                style={{
                  left: `calc(${pct(edit.box.x)} - ${pad}px)`,
                  top: `calc(${pct(edit.box.y)} - ${pad}px)`,
                  width: `calc(${pct(edit.box.width)} + ${2 * pad}px)`,
                  height: `calc(${pct(edit.box.height)} + ${2 * pad}px)`,
                  borderRadius: SLIDE_LAYER_BACKING_RADIUS * scale * px,
                  backgroundColor: `rgba(${backing.r}, ${backing.g}, ${backing.b}, ${backing.a})`,
                }}
              />
            )}
            <div className="absolute" style={{ ...boxStyle(edit.box), filter: filters || undefined }}>
              {edit.color
                ? <div className="h-full w-full" style={art} />
                // eslint-disable-next-line @next/next/no-img-element
                : <img src={layer.url} alt="" draggable={false} className="h-full w-full object-fill" />}
            </div>
          </div>
        )
      })}
      {editable.map((layer) => {
        const edit = draft[layer.id]
        const selected = layer.id === selectedId
        return (
          <div
            key={`hit-${layer.id}`}
            role="button"
            tabIndex={0}
            aria-label={`Move ${layer.name}`}
            aria-pressed={selected}
            className={`absolute cursor-move rounded-sm outline-dashed outline-1 ${selected ? 'outline-primary' : 'outline-transparent hover:outline-primary/60'} ${edit.hidden ? 'opacity-40' : ''}`}
            style={boxStyle(edit.box)}
            onPointerDown={(event) => begin(event, layer, 'move')}
            onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') onSelect(layer.id) }}
          >
            {selected && (
              <span
                aria-label={`Resize ${layer.name}`}
                className="absolute -bottom-1.5 -right-1.5 h-3 w-3 cursor-nwse-resize rounded-sm border border-background bg-primary"
                onPointerDown={(event) => begin(event, layer, 'resize')}
              />
            )}
          </div>
        )
      })}
    </div>
  )
}

function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<{ value: T; label: string }>; onChange: (value: T) => void }) {
  return (
    <div className="space-y-1">
      <p className="type-micro uppercase text-muted-foreground">{label}</p>
      <div className="flex flex-wrap gap-1">
        {options.map((option) => (
          <Button
            key={option.value}
            type="button"
            size="sm"
            variant={option.value === value ? 'default' : 'outline'}
            className="h-7 px-2 type-micro"
            aria-pressed={option.value === value}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </Button>
        ))}
      </div>
    </div>
  )
}

type WordColor = 'painted' | 'white' | 'black' | 'highlight'

export function SlideLayerEditor({
  contentId,
  variantId,
  slideNumber,
  onSaved,
  onClose,
}: {
  contentId: string
  variantId: string
  slideNumber: number
  /**
   * Re-reads the carousel after a save (with what was saved: the version now showing) or an undo (nothing). A save
   * puts a NEW version in use, so the panel keeps this editor open on that version to show the saved slide.
   */
  onSaved: (saved?: SlideLayerSaveResult) => Promise<void>
  onClose: () => void
}) {
  const endpoint = `/api/content-feed/${contentId}/render-variants/${variantId}/slide-layers`
  const [view, setView] = useState<SlideLayerEditorView | null>(null)
  const [draft, setDraft] = useState<Draft>({})
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<'split' | 'save' | 'undo' | null>(null)
  const [saved, setSaved] = useState<SlideLayerSaveResult | null>(null)

  const load = useCallback(async () => {
    const response = await fetch(`${endpoint}?slide=${slideNumber}`, { cache: 'no-store' })
    const body = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(body.error || 'This slide could not be opened for editing.')
    const next = body as SlideLayerEditorView
    setView(next)
    if (next.split.state === 'ready') {
      setDraft((current) => (Object.keys(current).length > 0 ? current : startingDraft(next)))
      setSelectedId((current) => current ?? next.layers.find((layer) => layer.role === 'text')?.id ?? null)
    }
  }, [endpoint, slideNumber])

  useEffect(() => {
    load().catch((loadError) => setError(loadError instanceof Error ? loadError.message : 'This slide could not be opened.'))
  }, [load])

  useEffect(() => {
    if (view?.split.state !== 'working') return
    const timer = window.setTimeout(() => { load().catch(() => undefined) }, POLL_MS)
    return () => window.clearTimeout(timer)
  }, [view, load])

  // The layer links last 15 minutes: an editor left open gets fresh ones before they lapse.
  useEffect(() => {
    if (!view?.expiresAt) return
    const wait = Date.parse(view.expiresAt) - Date.now() - 60_000
    if (wait <= 0) return
    const timer = window.setTimeout(() => { load().catch(() => undefined) }, wait)
    return () => window.clearTimeout(timer)
  }, [view?.expiresAt, load])

  const layers = useMemo(() => (view?.layers ?? []).filter((layer) => draft[layer.id]), [view, draft])
  const selected = layers.find((layer) => layer.id === selectedId) ?? null
  const selectedEdit = selected ? draft[selected.id] : null
  const changedCount = layers.filter((layer) => !slideLayerEditIsIdentity(draft[layer.id], layer.box)).length

  function update(id: string, patch: Partial<SlideLayerEdit>) {
    setDraft((current) => ({ ...current, [id]: { ...current[id], ...patch } }))
  }

  async function split() {
    setBusy('split')
    setError(null)
    try {
      const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'split', slide: slideNumber }) })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error || 'This slide could not be prepared for editing.')
      await load()
    } catch (splitError) {
      setError(splitError instanceof Error ? splitError.message : 'This slide could not be prepared for editing.')
    } finally {
      setBusy(null)
    }
  }

  async function save() {
    setBusy('save')
    setError(null)
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // Only the parts that changed: an untouched part's own box is never re-sent (review: a thin caption's box
        // could fail the whole save).
        body: JSON.stringify({
          action: 'save',
          slide: slideNumber,
          saveId: crypto.randomUUID(),
          edits: layers.filter((layer) => !slideLayerEditIsIdentity(draft[layer.id], layer.box)).map((layer) => draft[layer.id]),
        }),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error || 'The slide could not be saved.')
      setSaved(body as SlideLayerSaveResult)
      await onSaved(body as SlideLayerSaveResult)
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'The slide could not be saved.')
    } finally {
      setBusy(null)
    }
  }

  async function undo() {
    setBusy('undo')
    setError(null)
    try {
      // The version showing before the save goes back in use; a piece in review stays in review.
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // The version this save put in use goes with it: Undo is refused once something else replaced it.
        body: JSON.stringify({ action: 'undo', slide: slideNumber, toVariantId: saved?.previousVariantId, fromVariantId: saved?.variantId }),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error || 'The earlier version could not be put back.')
      await onSaved()
      onClose()
    } catch (undoError) {
      setError(undoError instanceof Error ? undoError.message : 'The earlier version could not be put back.')
    } finally {
      setBusy(null)
    }
  }

  if (saved) {
    const applied = saved.outcome.status === 'applied'
    return (
      <div className="space-y-3 rounded-xl border border-border bg-card p-3">
        <p className="type-body-sm font-semibold">{applied ? `Slide ${slideNumber} saved` : `Slide ${slideNumber} saved, not in use`}</p>
        <p className="type-body-xs text-muted-foreground">
          {applied
            ? 'This is the slide as it will publish. The piece is back in review, so it needs approving again.'
            : KEPT_COPY[saved.outcome.status === 'kept' ? saved.outcome.reason : 'error'] ?? KEPT_COPY.error}
        </p>
        {saved.imageUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={saved.imageUrl} alt={`Slide ${slideNumber} as saved`} className="w-full max-w-sm rounded-lg" />
        )}
        {error && <p className="type-body-xs text-destructive">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={onClose}>Keep</Button>
          {applied && saved.previousVariantId && (
            <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void undo()}>
              {busy === 'undo' ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="mr-1 h-3.5 w-3.5" />}
              Undo
            </Button>
          )}
        </div>
      </div>
    )
  }

  if (!view) {
    return (
      <div className="rounded-xl border border-border bg-card p-3 type-body-xs text-muted-foreground">
        {error ?? <span className="inline-flex items-center gap-2"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Opening slide {slideNumber}…</span>}
      </div>
    )
  }

  if (view.published) {
    return <p className="rounded-xl border border-border bg-card p-3 type-body-xs text-muted-foreground">This piece is published, so its slides cannot be changed.</p>
  }

  if (view.split.state !== 'ready') {
    const { split: state } = view
    return (
      <div className="space-y-2 rounded-xl border border-border bg-card p-3 type-body-xs">
        {state.state === 'none' && (
          <>
            <p className="font-semibold">Edit slide {slideNumber} on the slide</p>
            <p className="text-muted-foreground">First the slide is split into layers, so its words and logo can be moved. This takes about a minute and is paid once per slide.</p>
            <UsageCostHint cents={SEEDREAM_LAYER_RESERVE_CENTS} upTo />
            <Button size="sm" disabled={busy !== null} onClick={() => void split()}>
              {busy === 'split' ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Move className="mr-1 h-3.5 w-3.5" />}
              Prepare slide {slideNumber} for editing
            </Button>
          </>
        )}
        {state.state === 'working' && (
          <p className="inline-flex items-center gap-2"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Splitting slide {slideNumber} into layers. This takes about a minute; you can keep working.</p>
        )}
        {state.state === 'gone' && (
          <p className="text-muted-foreground">This slide&apos;s saved layers are no longer available, so it cannot be changed here. To change it, use Fix slides.</p>
        )}
        {state.state === 'unknown' && (
          <p className="text-warning">The layer service did not confirm whether it split this slide. The usage for it stays held while we check, and the slide cannot be split again until then. To change this slide now, use Fix slides.</p>
        )}
        {state.state === 'failed' && (
          <>
            <p className="text-destructive">This slide could not be split into layers{state.refunded ? ', so nothing was charged' : ''}. To change it, use Fix slides, or try the split once more.</p>
            <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void split()}>
              {busy === 'split' && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}
              Try the split again
            </Button>
          </>
        )}
        {error && <p className="text-destructive">{error}</p>}
        <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>
      </div>
    )
  }

  if (layers.length === 0) {
    return (
      <div className="space-y-2 rounded-xl border border-border bg-card p-3 type-body-xs">
        <p>No words or logo could be picked out on this slide, so nothing here can be moved. To change it, use Fix slides.</p>
        <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>
      </div>
    )
  }

  const wordColor: WordColor = !selectedEdit?.color
    ? 'painted'
    : selectedEdit.color === rgbHex(SLIDE_LAYER_WORD_COLORS.white)
      ? 'white'
      : selectedEdit.color === rgbHex(SLIDE_LAYER_WORD_COLORS.black) ? 'black' : 'highlight'
  const colorOptions: Array<{ value: WordColor; label: string }> = [
    { value: 'painted', label: 'As painted' },
    { value: 'white', label: 'White' },
    { value: 'black', label: 'Black' },
    ...(view.accentColor ? [{ value: 'highlight' as const, label: 'Highlight colour' }] : []),
  ]

  return (
    <div className="space-y-3 rounded-xl border border-border bg-card p-3">
      <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_220px]">
        <Preview
          view={view}
          draft={draft}
          selectedId={selectedId}
          onSelect={setSelectedId}
          onChange={(id, box) => update(id, { box })}
        />
        <div className="min-w-0 space-y-3">
          <div className="space-y-1">
            <p className="type-micro uppercase text-muted-foreground">Parts you can move</p>
            <div className="flex flex-wrap gap-1">
              {layers.map((layer) => (
                <Button
                  key={layer.id}
                  size="sm"
                  variant={layer.id === selectedId ? 'default' : 'outline'}
                  className="h-7 max-w-full truncate px-2 type-micro"
                  onClick={() => setSelectedId(layer.id)}
                >
                  {layer.role === 'logo' ? 'Logo' : layer.name}
                </Button>
              ))}
            </div>
            <p className="type-micro text-muted-foreground">Drag a part on the slide to move it; drag its corner to resize it.</p>
          </div>
          {selected && selectedEdit && (
            <>
              {selected.role === 'text' && (
                <>
                  <Choice<SlideLayerTone>
                    label="Brightness"
                    value={selectedEdit.tone}
                    options={[{ value: 'original', label: 'As painted' }, { value: 'brighter', label: 'Brighter' }, { value: 'darker', label: 'Darker' }]}
                    onChange={(tone) => update(selected.id, { tone })}
                  />
                  <Choice<WordColor>
                    label="Colour"
                    value={wordColor}
                    options={colorOptions}
                    onChange={(choice) => update(selected.id, {
                      color: choice === 'painted'
                        ? null
                        : choice === 'highlight' ? view.accentColor : rgbHex(SLIDE_LAYER_WORD_COLORS[choice]),
                    })}
                  />
                </>
              )}
              <Choice<'off' | 'on'>
                label="Shadow"
                value={selectedEdit.shadow ? 'on' : 'off'}
                options={[{ value: 'off', label: 'None' }, { value: 'on', label: 'Shadow' }]}
                onChange={(value) => update(selected.id, { shadow: value === 'on' })}
              />
              <Choice<SlideLayerBacking>
                label="Backing"
                value={selectedEdit.backing}
                options={[{ value: 'none', label: 'None' }, { value: 'dark', label: 'Dark' }, { value: 'light', label: 'Light' }, { value: 'soft', label: 'Soft shade' }]}
                onChange={(backing) => update(selected.id, { backing })}
              />
              {selected.role === 'logo' && (
                <Choice<'show' | 'hide'>
                  label="Logo"
                  value={selectedEdit.hidden ? 'hide' : 'show'}
                  options={[{ value: 'show', label: 'Show' }, { value: 'hide', label: 'Hide on this slide' }]}
                  onChange={(value) => update(selected.id, { hidden: value === 'hide' })}
                />
              )}
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2 type-micro"
                onClick={() => update(selected.id, { box: selected.box, tone: 'original', color: null, shadow: false, backing: 'none', hidden: false })}
              >
                <RotateCcw className="mr-1 h-3 w-3" /> Reset this part
              </Button>
            </>
          )}
        </div>
      </div>
      <p className="type-micro text-muted-foreground">
        To change the words themselves, use Fix slides. Saving makes a new version with only this slide changed and puts the piece back in review.
      </p>
      {error && <p className="type-body-xs text-destructive">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={busy !== null || (changedCount === 0 && view.edits.length === 0)} onClick={() => void save()}>
          {busy === 'save' && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}
          Save slide {slideNumber}
        </Button>
        <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => setDraft(startingDraft({ ...view, edits: [] }))}>
          Reset all
        </Button>
        <Button size="sm" variant="ghost" disabled={busy !== null} onClick={onClose}>Cancel</Button>
      </div>
    </div>
  )
}
