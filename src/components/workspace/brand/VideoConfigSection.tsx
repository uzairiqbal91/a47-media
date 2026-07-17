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
import { PRESET_AVATARS } from '@/lib/ai/ai-avatar-models'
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
  VIDEO_QUALITY_TIERS,
  type VideoConfig,
} from '@/lib/brand/video-config'
import type { StoryRenderModel } from '@/lib/story-studio/model-routing'

/**
 * Brand tab · Video config — the operator sets the agent's native-video defaults (presenter, voice,
 * visual style, aspect ratio, preferred model + quality tier). Persisted to `brand_kits.video_config`
 * via the workspace brand-kit route; read by the agent through `loadBrandIdentity().video`. Any field
 * left "native default" resolves to the tooling default at read time (U1).
 *
 * Voice picker holds slug + display name only — the raw voice id stays server-side (voice-id security
 * rule). Presenter picker uses the closed PRESET_AVATARS allowlist (agent can only front presets).
 */

interface VoiceOption {
  slug: string
  name: string
}

// Preferred-model choices (a picker, not the render truth — "Auto" passes no override and lets the
// agent route per shot). `value` is typed to StoryRenderModel so this hand-curated subset can't
// drift to a non-existent model id without a compile error.
const MODEL_OPTIONS: Array<{ value: StoryRenderModel; label: string }> = [
  { value: 'seedance-2-0', label: 'Seedance 2.0 (scene video)' },
  { value: 'happyhorse-1.1-r2v', label: 'HappyHorse (photoreal + character)' },
]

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
        Presenter, voice and aspect ratio apply now. Preferred model, quality tier and visual style
        steer the presenter and multi-scene pipeline as it rolls out — quick single-scene clips use
        the default engine for now.
      </p>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {/* Presenter / avatar */}
        <div className="space-y-1.5">
          <Label htmlFor="vc-presenter">Presenter avatar</Label>
          <Select
            value={config.presenterAvatarId ?? NONE}
            onValueChange={(v) => update('presenterAvatarId', v === NONE ? null : v)}
          >
            <SelectTrigger id="vc-presenter">
              <SelectValue placeholder="No presenter" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>No presenter (scene-based)</SelectItem>
              {PRESET_AVATARS.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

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

        {/* Preferred model */}
        <div className="space-y-1.5">
          <Label htmlFor="vc-model">Preferred model</Label>
          <Select
            value={config.preferredModel ?? NONE}
            onValueChange={(v) => update('preferredModel', v === NONE ? null : v)}
          >
            <SelectTrigger id="vc-model">
              <SelectValue placeholder="Auto" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>Auto (recommended)</SelectItem>
              {MODEL_OPTIONS.map((m) => (
                <SelectItem key={m.value} value={m.value}>
                  {m.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Quality tier */}
        <div className="space-y-1.5">
          <Label htmlFor="vc-quality">Quality tier</Label>
          <Select
            value={config.qualityTier ?? NONE}
            onValueChange={(v) =>
              update('qualityTier', v === NONE ? null : (v as VideoConfig['qualityTier']))
            }
          >
            <SelectTrigger id="vc-quality">
              <SelectValue placeholder="Native default" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>Native default</SelectItem>
              {VIDEO_QUALITY_TIERS.map((q) => (
                <SelectItem key={q} value={q}>
                  {q}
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
