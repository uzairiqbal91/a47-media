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
 * Brand Setup · Sound — the operator sets the agent's native-video defaults: narration voice,
 * visual style, aspect ratio. Persisted to `brand_kits.video_config` via the workspace brand-kit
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

interface VoiceOption {
  slug: string
  name: string
}

const NONE = '__none__'

export function VideoConfigSection({ workspaceId }: { workspaceId: string }) {
  const [config, setConfig] = useState<VideoConfig>(defaultVideoConfig())
  const [voices, setVoices] = useState<VoiceOption[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const [kitRes, voicesRes] = await Promise.all([
          fetch(`/api/w/${workspaceId}/brand-kit`),
          fetch(`/api/video-voices`),
        ])
        if (!cancelled && kitRes.ok) {
          const data = await kitRes.json()
          setConfig(resolveVideoConfig(data?.brandKit?.video_config))
        }
        if (!cancelled && voicesRes.ok) {
          const data = await voicesRes.json()
          setVoices(Array.isArray(data?.voices) ? data.voices : [])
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
        <h3 className="font-display text-base font-semibold text-foreground">Video</h3>
      </div>
      <p className="font-sans text-sm text-muted-foreground">
        Defaults the agent uses when it makes a video in this workspace. Anything left on
        &ldquo;Native default&rdquo; falls back to the tooling default.
      </p>
      <p className="font-sans text-xs text-muted-foreground">
        Voice and aspect ratio apply to every video. Visual style steers the multi-scene
        pipeline; quick single-scene clips use the default engine for now.
      </p>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {/* Voice */}
        <div className="space-y-1.5">
          <Label htmlFor="vc-voice">Narration voice</Label>
          <Select
            value={config.voiceSlug ?? NONE}
            onValueChange={(v) => update('voiceSlug', v === NONE ? null : v)}
          >
            <SelectTrigger id="vc-voice">
              <SelectValue placeholder="Native default" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>Native default</SelectItem>
              {voices.map((v) => (
                <SelectItem key={v.slug} value={v.slug}>
                  {v.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Visual style */}
        <div className="space-y-1.5">
          <Label htmlFor="vc-style">Visual style</Label>
          <Select
            value={config.visualStyle ?? NONE}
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

      <div className="flex items-center gap-3">
        <Button onClick={save} disabled={saving || !dirty} size="sm">
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save video defaults'}
        </Button>
        {dirty && !saving && (
          <span className="font-sans text-xs text-muted-foreground">Unsaved changes</span>
        )}
      </div>
    </section>
  )
}
