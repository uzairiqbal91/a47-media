'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Loader2, Palette, RotateCcw, Save } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  BRAND_COLOR_ROLES,
  colorContrastRatio,
  detectedBrandColorRoles,
  isBrandHex,
  parseBrandColorOverrides,
  type BrandColorOverrides,
  type BrandColorRole,
} from '@/lib/brand/brand-color-overrides'

const ROLE_LABELS: Record<BrandColorRole, string> = {
  primary: 'Primary',
  secondary: 'Secondary',
  accent: 'Accent',
  background: 'Background',
  text: 'Text',
}
export function BrandColors({
  workspaceId,
  detectedPalette = [],
  canEdit = true,
}: {
  workspaceId: string
  detectedPalette?: string[]
  canEdit?: boolean
}) {
  const [draft, setDraft] = useState<BrandColorOverrides>({})
  const [saved, setSaved] = useState<BrandColorOverrides>({})
  const [busy, setBusy] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const detected = useMemo(() => detectedBrandColorRoles(detectedPalette), [detectedPalette])
  const effective = useMemo(() => ({ ...detected, ...draft }), [detected, draft])
  const contrast = colorContrastRatio(effective.text, effective.background)
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved)

  const refresh = useCallback(async () => {
    try {
      const response = await fetch(`/api/w/${workspaceId}/brand-kit`)
      if (!response.ok) return
      const payload = await response.json()
      const overrides = parseBrandColorOverrides(payload.brandKit?.color_overrides) ?? {}
      setDraft(overrides)
      setSaved(overrides)
    } catch {
      // A missing kit is a valid empty state; POST creates it when the operator first saves.
    } finally {
      setLoaded(true)
    }
  }, [workspaceId])

  useEffect(() => { void refresh() }, [refresh])

  function updateRole(role: BrandColorRole, value: string) {
    setDraft((current) => ({ ...current, [role]: value }))
  }

  function useDetected(role: BrandColorRole) {
    setDraft((current) => {
      const next = { ...current }
      delete next[role]
      return next
    })
  }

  async function persist(next: BrandColorOverrides | null, successMessage: string) {
    setBusy(true)
    try {
      const response = await fetch(`/api/w/${workspaceId}/brand-kit`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ color_overrides: next }),
      })
      const payload = await response.json()
      if (!response.ok) throw new Error(payload.error ?? 'Failed to save brand colours')
      const normalized = parseBrandColorOverrides(payload.brandKit?.color_overrides) ?? {}
      setDraft(normalized)
      setSaved(normalized)
      toast.success(successMessage)
    } catch (error) {
      toast.error((error as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function save() {
    let normalized: BrandColorOverrides | null
    try {
      normalized = parseBrandColorOverrides(draft)
    } catch (error) {
      toast.error((error as Error).message)
      return
    }
    await persist(normalized, 'Brand colour overrides saved')
  }

  async function reset() {
    await persist(null, 'Using detected brand colours again')
  }

  return (
    <div className="space-y-4 rounded-lg border border-border p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <Palette className="mt-0.5 h-4 w-4 text-muted-foreground" />
          <div>
            <h4 className="font-sans text-sm font-medium">Brand colours</h4>
            <p className="font-sans text-xs text-muted-foreground">
              Correct semantic roles without replacing the palette detected from the selected style.
            </p>
          </div>
        </div>
        {canEdit && (
        <div className="flex gap-2">
          <Button type="button" variant="outline" size="sm" disabled={busy || Object.keys(draft).length === 0} onClick={() => void reset()}>
            <RotateCcw className="mr-1.5 h-3.5 w-3.5" />Reset to detected
          </Button>
          <Button type="button" size="sm" disabled={busy || !loaded || !dirty} onClick={() => void save()}>
            {busy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Save className="mr-1.5 h-3.5 w-3.5" />}
            Save colours
          </Button>
        </div>
        )}
      </div>

      {detectedPalette.some(isBrandHex) && (
        <div className="flex flex-wrap items-center gap-2 rounded-md bg-muted/35 px-3 py-2">
          <span className="text-xs text-muted-foreground">Detected evidence</span>
          {detectedPalette.filter(isBrandHex).slice(0, 8).map((color) => (
            <span key={color} className="h-5 w-5 rounded border border-black/10" style={{ backgroundColor: color }} title={color} />
          ))}
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {BRAND_COLOR_ROLES.map((role) => {
          const value = draft[role] ?? detected[role]
          const manual = Boolean(draft[role])
          const valid = isBrandHex(value)
          return (
            <div key={role} className="space-y-1.5 rounded-md border border-border/70 p-3">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor={`brand-colour-${role}`} className="text-xs">{ROLE_LABELS[role]}</Label>
                <span className={`rounded px-1.5 py-0.5 text-[10px] ${manual ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground'}`}>
                  {manual ? 'Manual' : detectedPalette.some(isBrandHex) ? 'Detected' : 'Default'}
                </span>
              </div>
              <div className="flex gap-1.5">
                <input
                  aria-label={`${ROLE_LABELS[role]} colour picker`}
                  type="color"
                  value={valid ? value : '#000000'}
                  disabled={!canEdit}
                  onChange={(event) => updateRole(role, event.target.value)}
                  className="h-9 w-10 cursor-pointer rounded border border-input bg-background p-1 disabled:cursor-not-allowed disabled:opacity-60"
                />
                <Input
                  id={`brand-colour-${role}`}
                  value={value}
                  aria-invalid={!valid}
                  disabled={!canEdit}
                  onChange={(event) => updateRole(role, event.target.value)}
                  className="h-9 font-mono text-xs"
                />
              </div>
              {canEdit && manual && (
                <button type="button" onClick={() => useDetected(role)} className="text-[11px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
                  Use {detectedPalette.some(isBrandHex) ? 'detected' : 'default'} {detected[role]}
                </button>
              )}
            </div>
          )
        })}
      </div>

      {contrast != null && contrast < 4.5 && (
        <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          {/* ENG-367 — this used to end "before approving this brand setup". There is no approval
              step here: these colours are written straight to `brand_kits` and take effect on the
              next render. The clause invented a gate the section does not have, on the very page
              whose guideline section is the only thing that DOES wait for approval. */}
          Text/background contrast is {contrast.toFixed(2)}:1. Use at least 4.5:1 for normal text.
        </p>
      )}
    </div>
  )
}
