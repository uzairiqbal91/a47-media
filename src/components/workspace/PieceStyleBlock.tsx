'use client'

import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, Loader2, Sparkle } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import type { CarouselRenderVariant } from '@/lib/content/carousel-render-variants'
import { renderInFlight } from '@/lib/content/render-in-flight'

/**
 * ENG-1561 — "Style" on an open piece, Fish's Chip B (26 Oct): a block above Approve / Reject with
 * "Using <set> ▾" and the reason always in view. The menu has Auto (recommended) first, then the
 * brand's image carousel sets, then how many free switches are left.
 *
 * Reads and writes ENG-1547's contract (`/content/{id}/style-choice`), which is staff only: for
 * anyone else, or a piece the engine never chose a set for, this renders nothing. Only a painted
 * image carousel can switch (the engine refuses the rest), so other pieces get the chip and the
 * reason without a menu. A switch paints a new version; the panel's own render poll shows it.
 */

/** A version a style switch opened (`render_metadata.styleSwitch`), as the panel's poll reads it. */
export interface StyleSwitchVersion {
  id: string
  status: string
  /** The paint writes the version first and selects it a moment later; done means selected. */
  isSelected: boolean
  updatedAt: string | null
  /** The set it is painted in (`render_metadata.styleChoice.name`). */
  name: string | null
}

export function styleSwitchVersions(variants: readonly CarouselRenderVariant[] | null | undefined): StyleSwitchVersion[] {
  return (variants ?? [])
    .filter((variant) => variant.renderMetadata?.styleSwitch === true)
    .map((variant) => {
      const choice = variant.renderMetadata?.styleChoice as { name?: unknown } | null | undefined
      return {
        id: variant.id,
        status: variant.status,
        isSelected: variant.isSelected === true,
        updatedAt: variant.updatedAt ?? null,
        name: typeof choice?.name === 'string' ? choice.name : null,
      }
    })
}

function inFlight(version: StyleSwitchVersion): boolean {
  return renderInFlight(version.status, version.updatedAt)
}

type MenuSet =
  | { id: 'auto'; name: string; reason: string }
  | { id: string; name: string; tags: string[]; isDefault: boolean; medium: 'carousel' | 'video' }

interface StyleChoiceScreen {
  /** `canKeep` — the look was copied from an example in chat and is not saved yet (ENG-1893). */
  choice: { setId: string; name: string; reason: string; source: string; canKeep?: boolean } | null
  sets: MenuSet[]
  switchesUsed: number
  switchCap: number
}

const AUTO_SOURCES = new Set(['match', 'tie', 'default', 'auto'])
// A set name can be long ("COPY of A47 social posts · Design 2 …"): the chip stays inside the block
// and the name is cut with an ellipsis; the full name is its title.
const CHIP = 'h-8 min-w-0 max-w-full gap-1.5 rounded-full border px-3 py-0 type-label-sm [&_svg]:size-3.5 [&_svg]:shrink-0'

export function PieceStyleBlock({
  workspaceId,
  pieceId,
  canSwitch,
  switches,
  onSwitched,
}: {
  workspaceId: string
  pieceId: string
  /**
   * A painted image carousel with no render in flight: the only piece the engine can repaint in
   * another set without refusing it (or racing the first paint).
   */
  canSwitch: boolean
  /**
   * The piece's switch versions, from the panel's detail (which it polls while one paints). These,
   * not the run's choice, say a switch is painting: the run only takes the new set once the new
   * version is on screen, so after a reload mid-paint the choice still names the old set.
   */
  switches: readonly StyleSwitchVersion[]
  /** Read the piece again after a switch, so the new version and its render state show. */
  onSwitched?: () => void
}) {
  const [screen, setScreen] = useState<StyleChoiceScreen | null>(null)
  const [switching, setSwitching] = useState<string | null>(null)
  const [keeping, setKeeping] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  // The switch being painted: the one just started here, or one already painting when the piece
  // opened. Held until its version is seen to finish, so the gap between the POST and the panel's
  // next read still says "Repainting".
  const [watch, setWatch] = useState<{ id: string; name: string } | null>(null)
  const [reads, setReads] = useState(0)
  // A painted switch waiting to be selected: the timers that read the piece again, then give up.
  const settling = useRef<{ id: string; timers: ReturnType<typeof setTimeout>[] } | null>(null)

  useEffect(() => {
    let cancelled = false
    fetch(`/api/w/${workspaceId}/content/${pieceId}/style-choice`)
      .then(async (res) => (res.ok ? ((await res.json()) as StyleChoiceScreen) : null))
      // A failed read after a switch keeps the block on screen; only the first read decides it.
      .then((data) => { if (!cancelled) setScreen((prev) => (data ?? (reads > 0 ? prev : null))) })
      .catch(() => { if (!cancelled && reads === 0) setScreen(null) })
    return () => { cancelled = true }
  }, [workspaceId, pieceId, reads])

  useEffect(() => () => { settling.current?.timers.forEach(clearTimeout) }, [])

  const paintingNow = switches.find(inFlight) ?? null
  useEffect(() => {
    if (paintingNow && watch?.id !== paintingNow.id) {
      setWatch({ id: paintingNow.id, name: paintingNow.name ?? watch?.name ?? 'the new set' })
      return
    }
    if (!watch) return
    const version = switches.find((item) => item.id === watch.id)
    if (!version || inFlight(version)) return
    // The run's choice (and the switch count) only say what is on screen once the version is
    // selected or failed, so read them again then.
    const finish = () => {
      settling.current?.timers.forEach(clearTimeout)
      settling.current = null
      setWatch(null)
      setReads((count) => count + 1)
    }
    if (version.status === 'failed' || version.status === 'queued' || version.status === 'rendering') {
      // Failed, or a dead render that never settled.
      setNotice(`The repaint in ${watch.name} failed, so the piece keeps its old version. That switch was not counted.`)
      finish()
      return
    }
    if (version.isSelected) {
      finish()
      return
    }
    // Painted but not selected yet: the paint writes the version, then selects it a moment later.
    // The panel stopped polling when the paint ended, so read the piece once more, then give up.
    if (settling.current?.id === watch.id) return
    const name = watch.name
    settling.current = {
      id: watch.id,
      timers: [
        setTimeout(() => onSwitched?.(), 2_000),
        setTimeout(() => {
          setNotice(`The new version in ${name} painted but was not put on screen. Pick it in the versions list.`)
          finish()
        }, 8_000),
      ],
    }
  }, [paintingNow, switches, watch, onSwitched])

  if (!screen?.choice) return null
  const choice = screen.choice
  const left = Math.max(0, screen.switchCap - screen.switchesUsed)
  const painting = watch !== null || paintingNow !== null
  const paintingName = paintingNow?.name ?? watch?.name ?? choice.name
  const autoChosen = AUTO_SOURCES.has(choice.source)
  const auto = screen.sets.find((set) => set.id === 'auto') as Extract<MenuSet, { id: 'auto' }> | undefined
  const carouselSets = screen.sets.filter((set): set is Extract<MenuSet, { medium: 'carousel' | 'video' }> => set.id !== 'auto' && 'medium' in set && set.medium === 'carousel')

  async function switchTo(setId: string, name: string) {
    if (switching) return
    setSwitching(setId)
    setNotice(null)
    try {
      const res = await fetch(`/api/w/${workspaceId}/content/${pieceId}/style-choice`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ setId }),
      })
      const data = await res.json().catch(() => ({})) as { choice?: StyleChoiceScreen['choice']; variantId?: string; error?: string }
      if (res.status === 409 && /not ready/i.test(data.error ?? '')) {
        setNotice('Switching comes soon. Auto still picks a set for each new story.')
        return
      }
      if (!res.ok || !data.choice || !data.variantId) {
        toast.error(data.error || `Couldn't switch to ${name}. Try again.`)
        return
      }
      // The chip keeps the set in use until the new version paints; the reason says what is coming.
      setScreen((prev) => (prev ? { ...prev, switchesUsed: prev.switchesUsed + 1 } : prev))
      setWatch({ id: data.variantId, name: data.choice.name })
      onSwitched?.()
    } catch {
      toast.error(`Couldn't switch to ${name}. Try again.`)
    } finally {
      setSwitching(null)
    }
  }

  // ENG-1893 — "Save this look": the copied look joins the brand's style sets. Nothing is repainted.
  async function keepLook() {
    if (keeping) return
    setKeeping(true)
    try {
      const res = await fetch(`/api/w/${workspaceId}/content/${pieceId}/style-choice`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keep: true }),
      })
      const data = await res.json().catch(() => ({})) as Partial<StyleChoiceScreen> & { error?: string }
      if (!res.ok || !data.choice) {
        toast.error(data.error || "Couldn't save this look. Try again.")
        return
      }
      setScreen((prev) => (prev ? { ...prev, ...data } as StyleChoiceScreen : prev))
      toast.success(`Saved. ${data.choice.name} is in the brand's styles now.`)
    } catch {
      toast.error("Couldn't save this look. Try again.")
    } finally {
      setKeeping(false)
    }
  }

  const chipLabel = (
    <>
      <span className="shrink-0 text-muted-foreground">{painting ? 'Repainting in' : 'Using'}</span>
      <span className="min-w-0 truncate font-semibold">{painting ? paintingName : choice.name}</span>
    </>
  )

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border bg-muted/40 px-4 py-3.5" data-testid="piece-style">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <span className="type-label-sm text-muted-foreground">Style</span>
        {canSwitch && !painting ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="ghost" className={cn(CHIP, 'border-foreground bg-card text-foreground hover:bg-card hover:text-foreground')} data-testid="piece-style-trigger" title={choice.name}>
                {chipLabel}
                <ChevronDown aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="theme-creator theme-a47 w-[340px] p-1.5" data-testid="piece-style-menu">
              {auto && (
                <DropdownMenuItem
                  // The row in use is shown as chosen (tinted, ticked), not greyed: picking it does nothing.
                  disabled={!autoChosen && (left === 0 || switching !== null)}
                  aria-checked={autoChosen}
                  onSelect={() => { if (!autoChosen) void switchTo('auto', 'Auto') }}
                  className={cn('flex items-start gap-2.5 rounded-md px-2.5 py-2', autoChosen && 'bg-muted')}
                >
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="type-label-md font-semibold text-foreground">{auto.name}</span>
                    <span className="type-caption text-muted-foreground">{auto.reason}</span>
                  </span>
                  {autoChosen && <Check className="mt-0.5 h-4 w-4 text-primary" aria-label="In use" />}
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              {carouselSets.map((set) => {
                // The set on screen is never offered again, even when Auto chose it: picking it would
                // spend a free switch repainting the same look.
                const current = set.id === choice.setId
                return (
                  <DropdownMenuItem
                    key={set.id}
                    disabled={!current && (left === 0 || switching !== null)}
                    aria-checked={current}
                    onSelect={() => { if (!current) void switchTo(set.id, set.name) }}
                    className={cn('flex items-start gap-2.5 rounded-md px-2.5 py-2', current && 'bg-muted')}
                    data-testid={`piece-style-set-${set.id}`}
                  >
                    <span className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="flex items-center gap-1.5 type-label-md text-foreground">
                        {set.name}
                        {set.isDefault && <span className="rounded-full bg-primary px-1.5 type-micro leading-4 text-primary-foreground">Default</span>}
                        {switching === set.id && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                      </span>
                      {set.tags.length > 0 && (
                        <span className="flex flex-wrap gap-1">
                          {set.tags.slice(0, 3).map((tag) => (
                            <span key={tag} className="rounded-full bg-muted px-[7px] type-micro leading-4 text-muted-foreground">{tag}</span>
                          ))}
                        </span>
                      )}
                    </span>
                    {current && <Check className="mt-0.5 h-4 w-4 text-primary" aria-label="In use" />}
                  </DropdownMenuItem>
                )
              })}
              <p className="px-2.5 pb-1.5 pt-2 type-caption text-muted-foreground" data-testid="piece-style-left">
                {left === 0
                  ? 'No free switches left on this piece. Ask in chat for a new piece in another style.'
                  : `Switching repaints the slides as a new version. The old one stays. ${left} free switch${left === 1 ? '' : 'es'} left.`}
              </p>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <span className={cn('inline-flex items-center', CHIP, 'border-border bg-card text-foreground')} data-testid="piece-style-chip" title={painting ? paintingName : choice.name}>
            {painting && <Loader2 className="animate-spin" aria-hidden="true" />}
            {chipLabel}
          </span>
        )}
      </div>
      <p className="flex gap-2 type-body-sm text-muted-foreground" data-testid="piece-style-reason">
        <Sparkle className="mt-1 h-3 w-3 shrink-0 fill-primary text-primary" aria-hidden="true" />
        {painting ? (
          <span>
            Painting a new version in <span className="font-semibold text-foreground">{paintingName}</span>. The old version stays in the versions list.
          </span>
        ) : (
          <span>
            <span className="font-semibold text-foreground">Why {choice.name}:</span> {choice.reason}
          </span>
        )}
      </p>
      {choice.canKeep && !painting && (
        <div className="flex flex-wrap items-center justify-between gap-2" data-testid="piece-style-keep">
          <span className="type-caption text-muted-foreground">Only this piece uses it. Save it to use it again.</span>
          <Button type="button" size="sm" variant="outline" className="h-7 type-micro" disabled={keeping} onClick={() => void keepLook()}>
            {keeping && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
            Save this look
          </Button>
        </div>
      )}
      {notice && <p className="type-caption text-muted-foreground" role="status">{notice}</p>}
    </div>
  )
}
