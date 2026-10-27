'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ChevronLeft, ChevronRight, Eye, EyeOff, GripVertical, Loader2, Pencil, X } from 'lucide-react'
import type { ReferenceSet, ReferenceSetItemRole } from '@/lib/brand/reference-sets'

/**
 * ENG-786 — one reference SET on the Look screen: a name, its slides in order, one optional
 * Cover, one optional Ending, every other switched-on slide is middle content.
 *
 * Pattern (Mobbin, Cosmos "Select & rearrange" + Higgsfield assets): a grid of tiles, a drag
 * handle badge on each, the position number on the tile, and a small per-tile control row. Drag
 * is native HTML5 (no new dependency); the ◀ ▶ buttons do the same for a phone and a keyboard.
 *
 * The card knows nothing about the network: every edit is a callback the screen wires to the
 * `reference-sets` API, and the screen re-renders with the set the server sent back.
 */

export interface ReferenceSetTile {
  id: string
  url: string
  /** The picture's own AI eye (`brand_kit_assets.is_usable`): off means it cannot be a style at all. */
  usable: boolean
}

export interface ReferenceSetCardProps {
  set: ReferenceSet
  tilesById: ReadonlyMap<string, ReferenceSetTile>
  /** Other sets a slide can be moved to. */
  otherSets: ReadonlyArray<{ id: string; name: string }>
  /** This set is the chosen style. */
  selected: boolean
  /** The "Use this style" click is in flight (or another selection is). */
  selecting: boolean
  selectingThis: boolean
  /** An edit on this set is in flight; the controls wait. */
  busy: boolean
  /** ENG-706 — the selected style's text-free-slide note, when this set is selected. */
  note?: string | null
  onUseStyle: () => void
  onRename: (name: string) => void
  onReorder: (assetIds: string[]) => void
  onSetRole: (assetId: string, role: ReferenceSetItemRole | null) => void
  onSetEnabled: (assetId: string, enabled: boolean) => void
  onRemoveItem: (assetId: string) => void
  onMoveItem: (assetId: string, toSetId: string) => void
  onDelete: () => void
  /** Staff may reshape the set. ENG-885 externals see the slides only. */
  canEdit?: boolean
  /**
   * ENG-1544 round 3 (Fish, 24 Oct): `dialog` lays the set out as a modal like Save style set:
   * the name as the title, the slides, then Delete on the left and Done + the use button on the right.
   */
  layout?: 'card' | 'dialog'
  /** Dialog layout: wraps the name in the dialog's title, so the modal is named by the set. */
  renderTitle?: (name: ReactNode) => ReactNode
  /** Dialog layout: a line under the title, e.g. the style reading after "Use this style". */
  status?: ReactNode
  /** Dialog layout: the Done button (edits save as they happen, so there is nothing to cancel). */
  onClose?: () => void
  /**
   * ENG-1560 — on the Styles board the chosen set is the image carousel default (Fish's Defaults A,
   * 26 Oct), so the button says "Use as default" / "Default for image carousels".
   */
  defaultWording?: boolean
  /** Dialog layout: "Best for", under the status line. */
  tagsSlot?: ReactNode
}

const ORIGIN_LABEL = {
  upload: 'uploaded set',
  instagram_post: 'Instagram post',
  instagram_carousel: 'Instagram carousel',
  generated: 'generated set',
} as const satisfies Record<ReferenceSet['origin'], string>

/** The roles nobody holds among the slides that count (switched on, picture usable). */
export function missingSetRoles(set: ReferenceSet, tilesById: ReadonlyMap<string, ReferenceSetTile>): ReferenceSetItemRole[] {
  const live = set.items.filter((item) => item.enabled && (tilesById.get(item.assetId)?.usable ?? true))
  const missing: ReferenceSetItemRole[] = []
  if (!live.some((item) => item.role === 'cover')) missing.push('cover')
  if (!live.some((item) => item.role === 'closing')) missing.push('closing')
  return missing
}

export function ReferenceSetCard(props: ReferenceSetCardProps) {
  const { set, tilesById, otherSets, selected, selecting, selectingThis, busy, canEdit = true } = props
  const [renaming, setRenaming] = useState(false)
  const [draft, setDraft] = useState(set.name)
  const [dragId, setDragId] = useState<string | null>(null)
  const [overId, setOverId] = useState<string | null>(null)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [hovered, setHovered] = useState(false)

  useEffect(() => { if (!renaming) setDraft(set.name) }, [set.name, renaming])
  useEffect(() => {
    if (!confirmingDelete) return
    const t = setTimeout(() => setConfirmingDelete(false), 5000)
    return () => clearTimeout(t)
  }, [confirmingDelete])

  const items = set.items
  const liveCount = items.filter((item) => item.enabled && (tilesById.get(item.assetId)?.usable ?? true)).length
  const missing = missingSetRoles(set, tilesById)
  const restored = items.filter((item) => item.restoredFromGrader).length
  const contentCount = items.filter((item) => item.enabled && !item.role && (tilesById.get(item.assetId)?.usable ?? true)).length

  function commitRename() {
    const name = draft.trim().replace(/\s+/g, ' ')
    setRenaming(false)
    if (name.length === 0 || name === set.name) { setDraft(set.name); return }
    props.onRename(name)
  }

  function move(assetId: string, direction: -1 | 1) {
    const ids = items.map((item) => item.assetId)
    const index = ids.indexOf(assetId)
    const target = index + direction
    if (index < 0 || target < 0 || target >= ids.length) return
    const next = [...ids]
    next.splice(index, 1)
    next.splice(target, 0, assetId)
    props.onReorder(next)
  }

  function dropOn(targetId: string) {
    if (!dragId || dragId === targetId) { setDragId(null); setOverId(null); return }
    const ids = items.map((item) => item.assetId)
    const from = ids.indexOf(dragId)
    const to = ids.indexOf(targetId)
    if (from < 0 || to < 0) return
    const next = [...ids]
    next.splice(from, 1)
    next.splice(to, 0, dragId)
    setDragId(null)
    setOverId(null)
    props.onReorder(next)
  }

  const styleLabel = selectingThis
    ? 'Analysing…'
    : liveCount === 0
      ? 'All slides off'
      : selected
        ? hovered ? 'Rescan' : props.defaultWording ? 'Default for image carousels' : 'Selected style'
        : props.defaultWording ? 'Use as default' : 'Use this style'

  const dialog = props.layout === 'dialog'

  const nameNode = (
          canEdit && renaming ? (
            <Input
              autoFocus
              aria-label="Set name"
              value={draft}
              maxLength={120}
              disabled={busy}
              onChange={(event) => setDraft(event.target.value)}
              onBlur={commitRename}
              onKeyDown={(event) => {
                if (event.key === 'Enter') commitRename()
                if (event.key === 'Escape') { setDraft(set.name); setRenaming(false) }
              }}
              className={dialog ? 'h-10 max-w-[360px] font-sans text-base' : 'h-7 max-w-[260px] font-sans text-xs'}
            />
          ) : canEdit ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => setRenaming(true)}
              title="Rename this set"
              className={dialog ? 'flex min-w-0 items-center gap-2 text-left font-display text-2xl font-medium text-foreground hover:underline disabled:opacity-60' : 'flex min-w-0 items-center gap-1.5 font-sans text-xs font-medium text-foreground hover:underline disabled:opacity-60'}
            >
              <span className="truncate">{set.name}</span>
              <Pencil className={dialog ? 'h-4 w-4 shrink-0 text-muted-foreground' : 'h-3 w-3 shrink-0 text-muted-foreground'} aria-hidden="true" />
            </button>
          ) : (
            <span className={dialog ? 'font-display text-2xl font-medium text-foreground' : 'truncate font-sans text-xs font-medium text-foreground'}>{set.name}</span>
          )
  )

  const meta = (
    <span className={dialog ? 'font-sans text-sm text-muted-foreground' : 'whitespace-nowrap font-sans text-[11px] text-muted-foreground'}>
      {ORIGIN_LABEL[set.origin]} · {items.length} slide{items.length === 1 ? '' : 's'}
      {liveCount < items.length ? ` · ${items.length - liveCount} off` : ''}
    </span>
  )

  const useButton = (
    <>
          {canEdit && (
          <Button
            type="button"
            variant={selected ? 'secondary' : dialog ? 'default' : 'outline'}
            size={dialog ? 'default' : 'sm'}
            disabled={selecting || busy || liveCount === 0}
            onClick={props.onUseStyle}
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => setHovered(false)}
            onFocus={() => setHovered(true)}
            onBlur={() => setHovered(false)}
            className={dialog ? 'h-11 px-5 font-sans text-sm font-semibold' : 'h-7 px-2 text-xs'}
          >
            {selectingThis && <Loader2 className={dialog ? 'mr-2 h-4 w-4 animate-spin' : 'mr-1 h-3 w-3 animate-spin'} />}
            {styleLabel}
          </Button>
          )}
          {selected && !canEdit && (
            <span className="font-sans text-xs font-medium text-muted-foreground">Selected style</span>
          )}
    </>
  )

  const viewPost = (
    <>
          {set.sourcePostUrl && /^https?:/.test(set.sourcePostUrl) && (
            <a href={set.sourcePostUrl} target="_blank" rel="noopener noreferrer" className="font-sans text-xs text-primary hover:underline">
              View post
            </a>
          )}
    </>
  )

  const deleteControl = (
    <>
          {canEdit && (!confirmingDelete ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmingDelete(true)}
              className="font-sans text-xs text-muted-foreground hover:text-destructive disabled:opacity-50"
            >
              Delete set
            </button>
          ) : (
            <span className="flex items-center gap-1.5 font-sans text-xs">
              <span className="text-foreground">Delete the set?</span>
              <Button type="button" variant="destructive" size="sm" disabled={busy} onClick={props.onDelete} className="h-6 px-2 text-[11px]">Delete</Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => setConfirmingDelete(false)} className="h-6 px-2 text-[11px]">Keep</Button>
            </span>
          ))}
    </>
  )

  const hints = (
    <>
      {canEdit && (
      <p className={dialog ? 'font-sans text-xs text-muted-foreground' : 'font-sans text-[11px] text-muted-foreground'}>
        Order is the slide order. Drag a slide, or use the arrows. {contentCount} middle slide{contentCount === 1 ? '' : 's'}
        {missing.length > 0 && (
          <>
            {' · '}
            <span className="text-amber-700 dark:text-amber-400" role="note" data-testid={`missing-roles-${set.id}`}>
              No {missing.map((role) => (role === 'cover' ? 'Cover' : 'Ending')).join(' or ')} set, so a brand-safe fallback is used for {missing.length === 1 ? 'that slide' : 'those slides'}.
            </span>
          </>
        )}
      </p>
      )}
      {restored > 0 && (
        <p className="font-sans text-[11px] text-muted-foreground" role="note">
          {restored} slide{restored === 1 ? '' : 's'} the grader had switched off {restored === 1 ? 'is' : 'are'} back on. Inside a set, only you switch a slide off.
        </p>
      )}
      {selected && props.note && (
        <p role="note" className="font-sans text-[11px] text-amber-700 dark:text-amber-400">{props.note}</p>
      )}

    </>
  )

  const slides = (
    <>
      {items.length === 0 ? (
        <p className="font-sans text-[11px] text-muted-foreground">No slides yet.</p>
      ) : (
        <ol className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6" aria-label={`Slides of ${set.name}`}>
          {items.map((item, index) => {
            const tile = tilesById.get(item.assetId)
            const off = !item.enabled
            const pictureOff = tile ? !tile.usable : false
            const canHoldRole = !off && !pictureOff
            return (
              <li
                key={item.assetId}
                className="space-y-1"
                draggable={canEdit && !busy}
                onDragStart={() => setDragId(item.assetId)}
                onDragOver={(event) => { event.preventDefault(); if (overId !== item.assetId) setOverId(item.assetId) }}
                onDragLeave={() => setOverId((current) => (current === item.assetId ? null : current))}
                onDrop={(event) => { event.preventDefault(); dropOn(item.assetId) }}
                onDragEnd={() => { setDragId(null); setOverId(null) }}
                data-testid={`set-slide-${set.id}-${item.assetId}`}
              >
                <div
                  className={`relative aspect-square overflow-hidden rounded-md border bg-muted transition-colors ${
                    overId === item.assetId && dragId && dragId !== item.assetId ? 'border-primary' : 'border-border'
                  } ${off || pictureOff ? 'opacity-40' : ''} ${dragId === item.assetId ? 'opacity-60' : ''}`}
                >
                  {tile ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={tile.url} alt={`Slide ${index + 1}`} loading="lazy" className="h-full w-full object-cover" />
                  ) : (
                    <div className="grid h-full w-full place-items-center font-sans text-[10px] text-muted-foreground">Missing</div>
                  )}
                  <span className="absolute left-1 top-1 rounded bg-black/60 px-1 py-0.5 font-sans text-[9px] font-medium text-white">
                    {index + 1}{item.role === 'cover' ? ' · Cover' : item.role === 'closing' ? ' · Ending' : ''}
                  </span>
                  {canEdit && (
                  <span className="absolute right-1 top-1 rounded bg-black/60 p-0.5 text-white" title="Drag to reorder" aria-hidden="true">
                    <GripVertical className="h-3 w-3" />
                  </span>
                  )}
                  {(off || pictureOff) && (
                    <span className="absolute bottom-1 left-1 rounded bg-black/70 px-1 py-0.5 font-sans text-[9px] font-medium text-white">
                      {pictureOff ? 'AI ref off' : 'Off'}
                    </span>
                  )}
                </div>
                {canEdit && (
                <div className="flex items-center justify-between gap-0.5">
                  <button type="button" disabled={busy || index === 0} onClick={() => move(item.assetId, -1)} title="Move earlier" aria-label={`Move slide ${index + 1} earlier`} className="rounded p-0.5 text-muted-foreground hover:text-foreground disabled:opacity-30">
                    <ChevronLeft className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    disabled={busy || pictureOff}
                    onClick={() => props.onSetEnabled(item.assetId, off)}
                    title={off ? 'Switch this slide on' : 'Switch this slide off'}
                    aria-label={`${off ? 'Switch on' : 'Switch off'} slide ${index + 1}`}
                    className="rounded p-0.5 text-muted-foreground hover:text-foreground disabled:opacity-30"
                  >
                    {off ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                  </button>
                  <button type="button" disabled={busy} onClick={() => props.onRemoveItem(item.assetId)} title="Take this slide out of the set (the picture stays)" aria-label={`Remove slide ${index + 1} from the set`} className="rounded p-0.5 text-muted-foreground hover:text-destructive disabled:opacity-30">
                    <X className="h-3 w-3" />
                  </button>
                  <button type="button" disabled={busy || index === items.length - 1} onClick={() => move(item.assetId, 1)} title="Move later" aria-label={`Move slide ${index + 1} later`} className="rounded p-0.5 text-muted-foreground hover:text-foreground disabled:opacity-30">
                    <ChevronRight className="h-3 w-3" />
                  </button>
                </div>
                )}
                {canEdit && (canHoldRole ? (
                  <select
                    aria-label={`Role for slide ${index + 1}`}
                    value={item.role ?? ''}
                    disabled={busy}
                    onChange={(event) => {
                      const value = event.target.value
                      props.onSetRole(item.assetId, value === 'cover' || value === 'closing' ? value : null)
                    }}
                    className="h-6 w-full rounded-md border border-input bg-background px-1 font-sans text-[10px] text-foreground disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <option value="">Middle</option>
                    <option value="cover">Cover</option>
                    <option value="closing">Ending</option>
                  </select>
                ) : (
                  // ENG-705 — a switched-off slide cannot be the Cover or Ending; the control hides and the hint says why.
                  <p className="text-center font-sans text-[9px] leading-tight text-muted-foreground" data-testid={`set-role-off-${set.id}-${item.assetId}`}>
                    {pictureOff ? 'Picture off for AI' : 'Off. Switch on to give it a role'}
                  </p>
                ))}
                {canEdit && otherSets.length > 0 && (
                  <select
                    aria-label={`Move slide ${index + 1} to another set`}
                    value=""
                    disabled={busy}
                    onChange={(event) => { if (event.target.value) props.onMoveItem(item.assetId, event.target.value) }}
                    className="h-6 w-full rounded-md border border-input bg-background px-1 font-sans text-[10px] text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <option value="">Move to…</option>
                    {otherSets.map((other) => (
                      <option key={other.id} value={other.id}>{other.name}</option>
                    ))}
                  </select>
                )}
              </li>
            )
          })}
        </ol>
      )}
    </>
  )

  const saving = busy && (
    <p className="flex items-center gap-1 font-sans text-[11px] text-muted-foreground" role="status">
      <Loader2 className="h-3 w-3 animate-spin" /> Saving…
    </p>
  )

  if (dialog) {
    // ENG-1544 round 3 (Fish, 24 Oct): the set opens as a modal laid out like Save style set:
    // the name as the title, the slides, then Delete on the left and Done + the use button on
    // the right.
    return (
      <div className="flex min-w-0 flex-col gap-4" data-testid={`reference-set-${set.id}`} aria-busy={busy}>
        <div className="flex flex-col gap-1.5 pr-8">
          {props.renderTitle ? props.renderTitle(nameNode) : nameNode}
          {meta}
        </div>
        {props.status}
        {props.tagsSlot}
        <div className="space-y-2">{hints}</div>
        {slides}
        {saving}
        <div className="flex flex-col-reverse gap-3 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-3">
            {deleteControl}
            {viewPost}
          </div>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
            {props.onClose && (
              <button type="button" onClick={props.onClose} className="inline-flex h-11 items-center justify-center rounded-md border border-border bg-card px-4 font-sans text-sm font-medium text-foreground hover:border-foreground">
                Done
              </button>
            )}
            {useButton}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div
      className="space-y-2 rounded-md border border-border p-3"
      data-testid={`reference-set-${set.id}`}
      aria-busy={busy}
    >
      {/* Stacks on a phone (the name row, then the buttons); one row from `sm` up. A single
          flex-wrap row let the name shrink to nothing under the buttons at 390px. */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          {nameNode}
          {meta}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {useButton}
          {viewPost}
          {deleteControl}
        </div>
      </div>
      {hints}
      {slides}
      {saving}
    </div>
  )
}
