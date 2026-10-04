'use client'

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Loader2, Stamp } from 'lucide-react'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { DEFAULT_WATERMARK } from '@/lib/brand/watermark-defaults'

/**
 * Brand tab · Story-image watermark — the A47 port of NewsroomOS's "Show watermark on source
 * images" client setting. Paints a branded bar (colour · opacity · text colour) with the masthead
 * name/URL along the bottom of EVERY story hero — both real source photos and AI-generated images.
 * Persisted to `brand_kits.watermark` via the workspace brand-kit route and applied centrally in the
 * content pipeline (`applyHeroWatermark`).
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

/** A colour swatch + hex text field, kept in sync. */
function ColorField({
  id,
  label,
  value,
  onChange,
  disabled = false,
}: {
  id: string
  label: string
  value: string
  onChange: (hex: string) => void
  disabled?: boolean
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex items-center gap-2">
        <input
          type="color"
          aria-label={`${label} swatch`}
          value={HEX.test(value) ? value : '#000000'}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          className="h-9 w-12 shrink-0 cursor-pointer rounded border border-border bg-transparent p-0.5 disabled:cursor-not-allowed disabled:opacity-60"
        />
        <Input
          id={id}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          placeholder="#ffffff"
          className="font-mono"
        />
      </div>
    </div>
  )
}

export function WatermarkSection({ workspaceId, canEdit = true }: { workspaceId: string; canEdit?: boolean }) {
  const [form, setForm] = useState<WatermarkForm>(DEFAULTS)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const res = await fetch(`/api/w/${workspaceId}/brand-kit`)
        if (!cancelled && res.ok) {
          const data = await res.json()
          setForm(toForm(data?.brandKit?.watermark))
        }
      } catch (err) {
        console.error('[WatermarkSection] load error:', err)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    load()
    return () => {
      cancelled = true
    }
  }, [workspaceId])

  function update<K extends keyof WatermarkForm>(key: K, value: WatermarkForm[K]) {
    setForm((prev) => ({ ...prev, [key]: value }))
    setDirty(true)
  }

  const barColorValid = HEX.test(form.barColor)
  const textColorValid = HEX.test(form.textColor)
  const canSave = dirty && !saving && barColorValid && textColorValid

  async function save() {
    setSaving(true)
    try {
      const res = await fetch(`/api/w/${workspaceId}/brand-kit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ watermark: form }),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err?.error || 'Failed to save watermark settings')
      }
      const data = await res.json()
      // Reflect exactly what the server stored (dropped/normalized fields included).
      setForm(toForm(data?.brandKit?.watermark))
      setDirty(false)
      toast.success('Watermark settings saved')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save watermark settings')
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Loading" />
  }

  return (
    <section className="space-y-4" aria-label="Source-image watermark">
      <div className="flex items-center gap-2">
        <Stamp className="h-4 w-4 text-muted-foreground" />
        <h3 className="font-display text-base font-semibold text-foreground">Story-image watermark</h3>
      </div>

      {/* Enable toggle */}
      <div className="flex items-start gap-3">
        <Switch
          id="wm-enabled"
          checked={form.enabled}
          disabled={!canEdit}
          onCheckedChange={(v) => update('enabled', v)}
        />
        <div className="space-y-0.5">
          <Label htmlFor="wm-enabled" className="cursor-pointer">
            Show watermark on story images
          </Label>
          <p className="font-sans text-sm text-muted-foreground">
            Adds a branded bar with your name/URL to the bottom of every story hero — both real source
            photos and AI-generated images.
          </p>
        </div>
      </div>

      {form.enabled && (
        <>
          <div className="space-y-1.5">
            <Label htmlFor="wm-text">Watermark text</Label>
            <Input
              id="wm-text"
              value={form.text}
              maxLength={64}
              disabled={!canEdit}
              onChange={(e) => update('text', e.target.value)}
              placeholder="Leave blank to use the masthead name"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <ColorField id="wm-bar-color" label="Bar color" value={form.barColor} onChange={(v) => update('barColor', v)} disabled={!canEdit} />
            <ColorField id="wm-text-color" label="Text color" value={form.textColor} onChange={(v) => update('textColor', v)} disabled={!canEdit} />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="wm-opacity">Bar opacity ({form.barOpacity.toFixed(2)})</Label>
            <Input
              id="wm-opacity"
              type="number"
              min={0}
              max={1}
              step={0.05}
              value={form.barOpacity}
              disabled={!canEdit}
              onChange={(e) => {
                const n = Number(e.target.value)
                if (!Number.isNaN(n)) update('barOpacity', Math.min(1, Math.max(0, n)))
              }}
              className="max-w-[8rem]"
            />
          </div>
        </>
      )}

      {canEdit && (
      <div className="flex items-center gap-3">
        <Button onClick={save} disabled={!canSave} size="sm">
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save watermark settings'}
        </Button>
        {dirty && !saving && (
          <span className="font-sans text-xs text-muted-foreground">Unsaved changes</span>
        )}
        {(!barColorValid || !textColorValid) && (
          <span className="font-sans text-xs text-destructive">Colors must be #rrggbb</span>
        )}
      </div>
      )}
    </section>
  )
}
