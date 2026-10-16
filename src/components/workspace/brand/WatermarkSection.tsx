'use client'

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Loader2 } from 'lucide-react'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { DEFAULT_WATERMARK } from '@/lib/brand/watermark-defaults'
import { BrandTile } from './BrandTile'

/**
 * Brand tab · Story-image watermark — the A47 port of NewsroomOS's "Show watermark on source
 * images" client setting. Paints a branded bar (colour · opacity · text colour) with the masthead
 * name/URL along the bottom of EVERY story hero — both real source photos and AI-generated images.
 * Persisted to `brand_kits.watermark` via the workspace brand-kit route and applied centrally in the
 * content pipeline (`applyHeroWatermark`).
 *
 * ENG-1332 — one switch. The text, bar colours and opacity left the page (4 of the 5 brands that ever
 * saved one switched the bar off). A brand's saved text and colours still apply: a toggle sends the
 * whole stored setting back with only `enabled` changed, so nothing saved before is dropped.
 */

interface WatermarkForm {
  enabled: boolean
  text: string
  barColor: string
  barOpacity: number
  textColor: string
}

// Form defaults derive from the single source of truth (server-side DEFAULT_WATERMARK) so the tab's
// initial state can't drift from what the hero pipeline actually applies; `text` starts blank so the
// hero falls back to the masthead name until the operator types a custom label.
const DEFAULTS: WatermarkForm = { ...DEFAULT_WATERMARK, text: '' }

const HEX = /^#[0-9a-fA-F]{6}$/

/** Coerce whatever the API returns (or null) into a complete form state. */
function toForm(raw: unknown): WatermarkForm {
  if (!raw || typeof raw !== 'object') return { ...DEFAULTS }
  const v = raw as Record<string, unknown>
  return {
    enabled: typeof v.enabled === 'boolean' ? v.enabled : true,
    text: typeof v.text === 'string' ? v.text : '',
    barColor: typeof v.barColor === 'string' && HEX.test(v.barColor) ? v.barColor : DEFAULTS.barColor,
    textColor: typeof v.textColor === 'string' && HEX.test(v.textColor) ? v.textColor : DEFAULTS.textColor,
    barOpacity:
      typeof v.barOpacity === 'number' && v.barOpacity >= 0 && v.barOpacity <= 1
        ? v.barOpacity
        : DEFAULTS.barOpacity,
  }
}

export function WatermarkSection({ workspaceId, canEdit = true }: { workspaceId: string; canEdit?: boolean }) {
  const [form, setForm] = useState<WatermarkForm>(DEFAULTS)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  // A failed read must not let a toggle write the defaults over the brand's saved text and colours.
  const [loadFailed, setLoadFailed] = useState(false)

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const res = await fetch(`/api/w/${workspaceId}/brand-kit`)
        if (!cancelled && res.ok) {
          const data = await res.json()
          setForm(toForm(data?.brandKit?.watermark))
        } else if (!cancelled) {
          setLoadFailed(true)
        }
      } catch (err) {
        console.error('[WatermarkSection] load error:', err)
        if (!cancelled) setLoadFailed(true)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    load()
    return () => {
      cancelled = true
    }
  }, [workspaceId])

  async function setEnabled(enabled: boolean) {
    const before = form
    setForm({ ...form, enabled })
    setSaving(true)
    try {
      const res = await fetch(`/api/w/${workspaceId}/brand-kit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ watermark: { ...before, enabled } }),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err?.error || 'Failed to save the watermark')
      }
      const data = await res.json()
      // Reflect exactly what the server stored.
      setForm(toForm(data?.brandKit?.watermark))
      toast.success(enabled ? 'Watermark on' : 'Watermark off')
    } catch (err) {
      setForm(before)
      toast.error(err instanceof Error ? err.message : 'Failed to save the watermark')
    } finally {
      setSaving(false)
    }
  }

  return (
    <BrandTile title="Watermark" note="A brand bar along the bottom of article pictures." testId="watermark-tile">
      {loading ? (
        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Loading" />
      ) : (
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor="wm-enabled" className="font-sans text-sm text-foreground">
            Show the bar on story pictures
          </Label>
          <div className="flex items-center gap-2">
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" aria-hidden="true" />}
            {canEdit ? (
              <Switch id="wm-enabled" checked={form.enabled} disabled={saving || loadFailed} onCheckedChange={(v) => void setEnabled(v)} />
            ) : (
              <span id="wm-enabled" className="font-sans text-sm font-medium text-foreground">{form.enabled ? 'On' : 'Off'}</span>
            )}
          </div>
        </div>
      )}
      {loadFailed && <p className="font-sans text-xs text-destructive">The watermark setting could not be read. Refresh to try again.</p>}
      <p className="font-sans text-xs text-muted-foreground">
        {form.text ? `Reads "${form.text}".` : 'Reads the brand name.'} Real photos and AI pictures both get it.
      </p>
    </BrandTile>
  )
}
