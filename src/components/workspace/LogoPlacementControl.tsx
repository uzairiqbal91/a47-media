'use client'

import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import {
  LOGO_POSITIONS,
  LOGO_POSITION_LABELS,
  LOGO_SIZES,
  LOGO_SIZE_LABELS,
  describeLogoPlacement,
  safeLogoPlacement,
  type LogoPlacement,
  type LogoPosition,
  type LogoSize,
} from '@/lib/brand/logo-placement'

/**
 * ENG-803 — where the logo goes on carousel slides and Graphics, and how big it is.
 *
 * "Follow the style" (no setting) keeps today's behaviour: the logo goes where the chosen style's
 * own logo was. Picking a position makes it the rule for every new slide. Saves on click, the way
 * the segmented alignment controls it is modelled on do (HoneyBook's "Image alignment", Mobbin).
 */
export function LogoPlacementControl({ workspaceId, hasLogo, canEdit = true }: { workspaceId: string; hasLogo: boolean; canEdit?: boolean }) {
  const [placement, setPlacement] = useState<LogoPlacement | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const response = await fetch(`/api/w/${workspaceId}/brand-kit`)
        const payload = await response.json().catch(() => ({}))
        if (!cancelled && response.ok) setPlacement(safeLogoPlacement(payload.brandKit?.logo_placement))
      } finally {
        if (!cancelled) setLoaded(true)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [workspaceId])

  async function save(next: LogoPlacement | null) {
    if (saving) return
    const previous = placement
    setPlacement(next)
    setSaving(true)
    try {
      const response = await fetch(`/api/w/${workspaceId}/brand-kit`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ logo_placement: next }),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(payload.error ?? 'Could not save the logo position')
      const stored = safeLogoPlacement(payload.brandKit?.logo_placement)
      setPlacement(stored)
      toast.success(
        stored
          ? `New carousels and Graphics put the logo in the ${describeLogoPlacement(stored)}, ${stored.size}.`
          : 'The logo follows the chosen style again.',
      )
    } catch (error) {
      setPlacement(previous)
      toast.error(error instanceof Error ? error.message : 'Could not save the logo position')
    } finally {
      setSaving(false)
    }
  }

  const choosePosition = (position: LogoPosition) => save({ position, size: placement?.size ?? 'medium' })
  const chooseSize = (size: LogoSize) => {
    if (placement) void save({ ...placement, size })
  }

  const segment = (active: boolean) =>
    `rounded-md border px-2.5 py-1.5 font-sans text-xs transition-colors disabled:opacity-50 ${
      active
        ? 'border-foreground bg-foreground text-background'
        : 'border-border bg-background text-foreground hover:bg-muted'
    }`

  return (
    <div className="space-y-2.5 border-t border-border pt-3" data-testid="logo-placement">
      <div className="flex items-center gap-2">
        <p className="font-sans text-sm font-medium text-foreground">Where the logo goes</p>
        {(saving || !loaded) && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" aria-hidden="true" />}
      </div>
      <p className="font-sans text-xs text-muted-foreground">
        {placement
          ? `Every new carousel slide and Graphic puts the logo in the ${describeLogoPlacement(placement)}, ${placement.size}.`
          : 'Now: the logo goes wherever the chosen style had its own logo. Pick a spot to fix it on every slide.'}
        {!hasLogo && ' Upload a logo above first; with no logo there is nothing to place.'}
      </p>
      <div className="flex flex-wrap items-start gap-4">
        <div className="space-y-1.5">
          <button
            type="button"
            disabled={!loaded || saving || !canEdit}
            aria-pressed={placement === null}
            onClick={() => void save(null)}
            className={segment(placement === null)}
          >
            Follow the style
          </button>
          <div role="group" aria-label="Logo position" className="grid grid-cols-3 gap-1.5">
            {LOGO_POSITIONS.map((position) => (
              <button
                key={position}
                type="button"
                disabled={!loaded || saving || !canEdit}
                aria-pressed={placement?.position === position}
                onClick={() => void choosePosition(position)}
                className={segment(placement?.position === position)}
              >
                {LOGO_POSITION_LABELS[position]}
              </button>
            ))}
          </div>
        </div>
        <div className="space-y-1.5">
          <p className="font-sans text-xs text-muted-foreground">Size</p>
          <div role="group" aria-label="Logo size" className="flex gap-1.5">
            {LOGO_SIZES.map((size) => (
              <button
                key={size}
                type="button"
                disabled={!loaded || saving || placement === null || !canEdit}
                aria-pressed={placement?.size === size}
                onClick={() => chooseSize(size)}
                className={segment(placement?.size === size)}
              >
                {LOGO_SIZE_LABELS[size]}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
