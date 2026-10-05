'use client'

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Loader2, Clapperboard } from 'lucide-react'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  STORY_VISUAL_STYLES,
  VISUAL_STYLE_LABELS,
  STORY_ASPECT_RATIOS,
  ASPECT_RATIO_LABELS,
} from '@/types/story-studio'
import {
  resolveVideoConfig,
  serializeVideoConfig,
  defaultVideoConfig,
  type VideoConfig,
} from '@/lib/brand/video-config'

/**
 * Brand Setup · Sound — how video LOOKS: visual style and aspect ratio.
 *
 * The narration voice picker that used to live here is gone (ENG-481 PR 2). It wrote the same
 * `video_config.voiceSlug` the brand voice now owns, so leaving it would have been two controls
 * for one setting, on one screen, disagreeing. Persisted to `brand_kits.video_config` via the workspace brand-kit
 * route; read by the agent through `loadBrandIdentity().video`. Any field left "native default"
 * resolves to the tooling default at read time (U1).
 *
 * ─── Two fields are stored but no longer offered (ENG-481) ───
 *
 * `preferredModel` and `qualityTier` are read by NOTHING when a video is made
 * (`submit-single-scene.ts` says so in a comment; the multi-scene path never picked them up). A
 * control that saves a value no path reads is a promise the page cannot keep, so the two pickers
 * are gone. The fields stay in `VideoConfig` and in the state this component holds, because the
 * brand-kit route REPLACES `video_config` wholesale on save — dropping them from state would wipe
 * a stored value on the next Save. Stored values round-trip untouched.
 *
 * Voice picker holds slug + display name only — the raw voice id stays server-side (voice-id security
 * rule).
 */

const NONE = '__none__'

export function VideoConfigSection({ workspaceId, canEdit = true }: { workspaceId: string; canEdit?: boolean }) {
  const [config, setConfig] = useState<VideoConfig>(defaultVideoConfig())
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const kitRes = await fetch(`/api/w/${workspaceId}/brand-kit`)
        if (!cancelled && kitRes.ok) {
          const data = await kitRes.json()
          // The voice is NOT this panel's to hold. It lives on the brand voice picker, which can
          // change it after this component mounted, leaving the copy here stale. The write
          // DISCARDS any voice riding in `video_config` and keeps the stored one, whether or not
          // this happens to name one, so nothing sent from here can move the voice — see the
          // `narration_voice` note in `brand-kit/route.ts`.
          setConfig(resolveVideoConfig(data?.brandKit?.video_config))
        }
      } catch (err) {
        console.error('[VideoConfigSection] load error:', err)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    load()
    return () => {
      cancelled = true
    }
  }, [workspaceId])

  function update<K extends keyof VideoConfig>(key: K, value: VideoConfig[K]) {
    setConfig((prev) => ({ ...prev, [key]: value }))
    setDirty(true)
  }

  async function save() {
    setSaving(true)
    try {
      const res = await fetch(`/api/w/${workspaceId}/brand-kit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ video_config: serializeVideoConfig(config) }),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err?.error || 'Failed to save video config')
      }
      // Re-resolve from what the server actually stored so the UI reflects any dropped fields.
      const data = await res.json()
      setConfig(resolveVideoConfig(data?.brandKit?.video_config))
      setDirty(false)
      toast.success('Video defaults saved')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save video config')
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Loading" />
  }

  return (
    <section className="space-y-4" aria-label="Video config">
      <div className="flex items-center gap-2">
        <Clapperboard className="h-4 w-4 text-muted-foreground" />
        <h3 className="font-display text-base font-semibold text-foreground">How video looks</h3>
      </div>
      <p className="font-sans text-sm text-muted-foreground">
        How video looks. The voice that narrates it is the brand voice above.
      </p>
      <p className="font-sans text-xs text-muted-foreground">
        Aspect ratio applies to every video. Visual style steers the multi-scene pipeline; quick
        single-scene clips use the default engine for now.
      </p>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {/* Visual style */}
        <div className="space-y-1.5">
          <Label htmlFor="vc-style">Visual style</Label>
          <Select
            value={config.visualStyle ?? NONE}
            disabled={!canEdit}
            onValueChange={(v) =>
              update('visualStyle', v === NONE ? null : (v as VideoConfig['visualStyle']))
            }
          >
            <SelectTrigger id="vc-style">
              <SelectValue placeholder="Native default" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>Native default</SelectItem>
              {STORY_VISUAL_STYLES.map((s) => (
                <SelectItem key={s} value={s}>
                  {VISUAL_STYLE_LABELS[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Aspect ratio — always set (default 9:16) */}
        <div className="space-y-1.5">
          <Label htmlFor="vc-aspect">Aspect ratio</Label>
          <Select
            value={config.aspectRatio}
            disabled={!canEdit}
            onValueChange={(v) => update('aspectRatio', v as VideoConfig['aspectRatio'])}
          >
            <SelectTrigger id="vc-aspect">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {STORY_ASPECT_RATIOS.map((r) => (
                <SelectItem key={r} value={r}>
                  {ASPECT_RATIO_LABELS[r]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

      </div>

      {canEdit && (
      <div className="flex items-center gap-3">
        <Button onClick={save} disabled={saving || !dirty} size="sm">
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save video defaults'}
        </Button>
        {dirty && !saving && (
          <span className="font-sans text-xs text-muted-foreground">Unsaved changes</span>
        )}
      </div>
      )}
    </section>
  )
}
